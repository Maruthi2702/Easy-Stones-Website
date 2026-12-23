import { NO_FILTERS, facetCounts, visibleExpenses, waitingCounts as waitCounts, type QueryRow } from '../utils/receiptListQuery.ts';
import type { Loose } from '../types/records.ts';
// Credit Card Receipts (src/routes/cardReceipts.ts) against a throwaway
// in-memory MongoDB: categories seeded once and managed, one card per person,
// saving a receipt (draft → waiting, a repeat, the same receipt twice),
// who sees what, approval by role (never your own, lost receipt needs a
// comment), send back and fix, and void.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { switchesFor } from '../testing/receiptSwitches.ts';

// Which expenses answer an Amex charge (the check itself is Postgres only; the rule is the route's).
const matched = new Set<string>();
const encoreCharge = new Set<string>(); // the matched ones whose charge is on an Encore statement
const claims: { id: string; date: string; cents: number }[] = [];
vi.mock('../db/cardStatements/hooks.ts', async (orig) => ({
  ...(await orig<typeof import('../db/cardStatements/hooks.ts')>()),
  afterReceiptSaved: async (e: { _id?: unknown; date: string; cents: number }) => { claims.push({ id: String(e._id), date: e.date, cents: e.cents }); return null; },
  amexChargeOf: async (id: string) => (matched.has(id) ? { reference: 'R1' } : null),
  statementBankOf: async (id: string) => (encoreCharge.has(id) ? 'Encore' : 'Amex')
}));

// The "No receipt needed" reasons are a Postgres list; here an in-memory one with the same functions.
const reasonStore = vi.hoisted(() => ({ rows: [] as { id: string; name: string; label: string; order: number; active: boolean; needsDetail: boolean }[], n: 0 }));
vi.mock('../db/noReceiptReasons/index.ts', async () => {
  const { STARTING_NO_RECEIPT_REASONS, reasonKey } = await import('../utils/noReceipt.ts');
  const copy = () => reasonStore.rows.map((r) => ({ ...r })).sort((a, b) => a.order - b.order);
  const listReasons = async () => {
    if (!reasonStore.rows.length) STARTING_NO_RECEIPT_REASONS.forEach((r, i) => reasonStore.rows.push({ id: `0000000000000000000000${String(10 + i)}`, name: reasonKey(r.label), label: r.label, order: i, active: true, needsDetail: r.needsDetail }));
    return copy();
  };
  return {
    listReasons,
    addReason: async (input: { label: string; needsDetail: boolean }) => { const list = await listReasons(); const row = { id: `00000000000000000000009${list.length}`, name: reasonKey(input.label), label: input.label, order: list.length, active: true, needsDetail: input.needsDetail }; reasonStore.rows.push(row); return { ...row }; },
    changeReason: async (id: string, p: { label: string; needsDetail: boolean; active?: boolean }) => { const r = reasonStore.rows.find((x) => x.id === id); if (!r) return null; Object.assign(r, { label: p.label, needsDetail: p.needsDetail, ...(typeof p.active === 'boolean' ? { active: p.active } : {}) }); return { ...r }; },
    reorderReasons: async (ids: string[]) => { ids.forEach((id, i) => { const r = reasonStore.rows.find((x) => x.id === id); if (r) r.order = i; }); },
    reasonsByIds: async () => []
  };
});

// A customer a receipt names must exist (cardReceipts route): this one does.
const CUSTOMER = '0123456789abcdef01234567';
vi.mock('../db/customers/index.ts', async (orig) => ({
  ...(await orig<typeof import('../db/customers/index.ts')>()),
  customerById: async (id: string) => (id === '0123456789abcdef01234567' ? { _id: id, company: 'Cascade Countertops' } : null)
}));

// A private file store: what was put under private/CardReceipts/ and who uploaded it.
const PRIV = 'img_1700000000000_0123456789abcdef01234567.webp';
const files = new Map<string, { body: Buffer; contentType: string; metadata: Record<string, string> }>();
// `put` keeps what is written (as S3 does); `puts.fail` makes every write throw, to prove a thumbnail never costs a receipt.
const puts = { fail: false, count: 0 };
const fakeStore = {
  backend: 's3',
  get: async (key: string) => files.get(key) ?? null,
  put: async (body: Buffer, o: { key: string; metadata?: Record<string, string> }) => {
    if (puts.fail) throw new Error('S3 refused the write');
    puts.count += 1;
    files.set(o.key, { body, contentType: 'image/jpeg', metadata: o.metadata ?? {} });
    return { url: `https://cdn.test/${o.key}`, id: `s3:${o.key}` };
  }
} as unknown as import('../services/fileStore.ts').FileStore;

const { default: createCardReceiptsRouter } = await import('./cardReceipts.ts');
const { CompanyCard, ReceiptCategory, CardExpense } = await import('../models/CardReceipts.ts');
const { default: Role } = await import('../models/Role.ts');
const { default: User } = await import('../models/User.ts');

let mongo!: MongoMemoryServer;
let app!: import('express').Express;
const seenFormats: (string | undefined)[] = [];

const USE = 'use_card_receipts';
const oid = () => new mongoose.Types.ObjectId().toString();
const ids = { rep: oid(), manager: oid(), director: oid(), acct: oid(), admin1: oid(), admin2: oid() };
const REP = { id: ids.rep, displayName: 'Maruthi Ponugupati', role: 'sales_rep', location: 'Seattle', permissions: [USE] };
const MANAGER = { id: ids.manager, displayName: 'Dana Whitfield', role: 'manager', location: 'Kent', permissions: [...switchesFor('manager'), USE, 'approve_card_receipts'] };
const DIRECTOR = { id: ids.director, displayName: 'Dee Rector', role: 'director', location: 'Seattle', permissions: [...switchesFor('director'), USE, 'approve_card_receipts'] };
const ACCOUNTING = { id: ids.acct, displayName: 'Ann Count', role: 'accounting', permissions: [...switchesFor('accounting'), USE, 'approve_card_receipts', 'view_all_card_receipts', 'manage_company_cards', 'add_receipt_categories', 'edit_receipt_categories', 'reorder_receipt_categories', 'delete_receipt_categories'] };
const ADMIN1 = { id: ids.admin1, displayName: 'Ada Min', role: 'admin', permissions: [...switchesFor('admin'), USE, 'approve_card_receipts'] };
const ADMIN2 = { id: ids.admin2, displayName: 'Abe Root', role: 'admin', permissions: [...switchesFor('admin'), USE, 'approve_card_receipts'] };
const NOBODY = { id: new mongoose.Types.ObjectId().toString(), role: 'sales_rep', permissions: [] };

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([CompanyCard.init(), CardExpense.init(), ReceiptCategory.init()]);
  app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api/card-receipts', createCardReceiptsRouter({
    authenticate: (req: Loose, _res: Loose, next: () => void) => { req.user = JSON.parse(req.headers['x-test-user'] || '{}'); next(); },
    processBase64Image: async (_d: string, _f?: string, _m?: number, opts?: { private?: boolean; format?: string }) =>
      (seenFormats.push(opts?.format), opts?.private ? `https://cdn.test/private/CardReceipts/${PRIV}` : 'https://res.cloudinary.com/test/CardReceipts/img_1.webp'),
    fileStore: () => fakeStore
  }));
}, 180000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

beforeEach(async () => {
  await Promise.all([CompanyCard, ReceiptCategory, CardExpense, Role, User].map((M) => (M as Loose).collection.deleteMany({})));
  await User.collection.insertMany([
    { _id: new mongoose.Types.ObjectId(ids.rep), username: 'maruthi', displayName: 'Maruthi Ponugupati', password: 'x'.repeat(10), role: 'sales_rep' },
    { _id: new mongoose.Types.ObjectId(ids.manager), username: 'dana', displayName: 'Dana Whitfield', password: 'x'.repeat(10), role: 'manager', location: 'Kent' },
    { _id: new mongoose.Types.ObjectId(ids.director), username: 'dee', displayName: 'Dee Rector', password: 'x'.repeat(10), role: 'director', location: 'Seattle' },
    { _id: new mongoose.Types.ObjectId(ids.acct), username: 'ann', displayName: 'Ann Count', password: 'x'.repeat(10), role: 'accounting' },
    { _id: new mongoose.Types.ObjectId(ids.admin1), username: 'ada', displayName: 'Ada Min', password: 'x'.repeat(10), role: 'admin', location: 'Kent' },
    { _id: new mongoose.Types.ObjectId(ids.admin2), username: 'abe', displayName: 'Abe Root', password: 'x'.repeat(10), role: 'admin' }
  ]);
  await Role.collection.insertMany([
    { name: 'sales_rep', displayName: 'Sales rep', permissions: [USE] },
    { name: 'manager', displayName: 'Manager', permissions: [USE, 'approve_card_receipts', ...switchesFor('manager')] },
    { name: 'director', displayName: 'Director', permissions: [USE, 'approve_card_receipts', ...switchesFor('director')] },
    { name: 'accounting', displayName: 'Accounting', permissions: ['approve_card_receipts', ...switchesFor('accounting')] },
    { name: 'admin', displayName: 'Admin', permissions: [USE, 'approve_card_receipts', ...switchesFor('admin')] }
  ]);
  await CompanyCard.create({ userId: ids.rep, label: 'MARU92069', lastDigits: '92069' });
  await CompanyCard.create({ userId: ids.manager, label: 'DANA41008', lastDigits: '41008' });
});

const as = (user: Loose) => {
  const h = (r: request.Test) => r.set('x-test-user', JSON.stringify(user));
  return {
    get: (url: string) => h(request(app).get(`/api/card-receipts${url}`)),
    post: (url: string, body: Loose = {}) => h(request(app).post(`/api/card-receipts${url}`)).send(body),
    put: (url: string, body: Loose) => h(request(app).put(`/api/card-receipts${url}`)).send(body),
    patch: (url: string, body: Loose) => h(request(app).patch(`/api/card-receipts${url}`)).send(body),
    del: (url: string, body: Loose = {}) => h(request(app).delete(`/api/card-receipts${url}`)).send(body)
  };
};
const newId = () => new mongoose.Types.ObjectId().toString();
// Each receipt its own file (a public link already on someone else's expense is refused: review S3).
let fileNo = 0;
const receipt = (over: Loose = {}) => ({
  id: newId(), date: '2026-10-03', merchant: "McDonald's, Kent", total: '14.32', tax: '1.35', category: 'travel_lunch',
  receiptUrl: `https://res.cloudinary.com/test/CardReceipts/img_${++fileNo}.webp`, ...over
});

describe('categories', () => {
  it('seeds the starting list once and lists it to anyone who can open the page', async () => {
    const res = await as(REP).get('/categories').expect(200);
    expect(res.body.categories.map((c: Loose) => c.label)).toEqual(['Travel Lunch', 'Customer Lunch', 'Office Supplies', 'Fuel', 'Parking', 'Software & Subscriptions']);
    expect(res.body.categories[1].fields).toEqual({ customer: true, note: false, recurring: false });
    await as(REP).get('/categories').expect(200);
    expect(await ReceiptCategory.countDocuments()).toBe(6);
    await as(NOBODY).get('/categories').expect(403);
  });

  it('adds, renames, hides and reorders with the Admin switches only', async () => {
    await as(REP).post('/categories', { label: 'Travel' }).expect(403);
    const added = await as(ACCOUNTING).post('/categories', { label: 'Travel', fields: { note: true } }).expect(201);
    expect(added.body.category).toMatchObject({ name: 'travel', order: 6, fields: { customer: false, note: true, recurring: false } });
    await as(ACCOUNTING).post('/categories', { label: 'fuel' }).expect(400);
    const renamed = await as(ACCOUNTING).put(`/categories/${added.body.category._id}`, { label: 'Travel & Hotels', active: false }).expect(200);
    expect(renamed.body.category).toMatchObject({ name: 'travel', label: 'Travel & Hotels', active: false });
    const list = (await as(ACCOUNTING).get('/categories')).body.categories.map((c: Loose) => c._id).reverse();
    const reordered = await as(ACCOUNTING).patch('/categories/reorder', { ids: list }).expect(200);
    expect(reordered.body.categories[0].label).toBe('Travel & Hotels');
    await as(ACCOUNTING).patch('/categories/reorder', { ids: list.slice(1) }).expect(400);
  });

  it('deletes one in use only by moving its expenses to a shown category', async () => {
    await as(REP).post('/expenses', receipt()).expect(201);
    const cats = (await as(ACCOUNTING).get('/categories')).body.categories;
    const travel = cats.find((c: Loose) => c.name === 'travel_lunch');
    const fuel = cats.find((c: Loose) => c.name === 'fuel');
    expect((await as(ACCOUNTING).get(`/categories/${travel._id}/uses`)).body.uses).toBe(1);
    await as(ACCOUNTING).del(`/categories/${travel._id}`).expect(409);
    await as(ACCOUNTING).del(`/categories/${travel._id}`, { replaceWith: fuel._id }).expect(200);
    const [moved] = await CardExpense.find().lean();
    expect(moved!.category).toBe('fuel');
    expect(moved!.history.at(-1)!.changes).toMatch(/Travel Lunch → Fuel/);
  });
});

describe('cards', () => {
  it('keeps one active card per person and per card ID', async () => {
    await as(REP).post('/cards', { userId: ids.director, label: 'DEER11111', lastDigits: '11111' }).expect(403);
    await as(ACCOUNTING).post('/cards', { userId: ids.rep, label: 'MARU55555', lastDigits: '55555' }).expect(409);
    await as(ACCOUNTING).post('/cards', { userId: ids.director, label: 'MARU92069', lastDigits: '92069' }).expect(409);
    const added = await as(ACCOUNTING).post('/cards', { userId: ids.director, label: 'deer11111', lastDigits: '11111' }).expect(201);
    expect(added.body.card.label).toBe('DEER11111');
    const old = await CompanyCard.findOne({ userId: ids.rep }).lean();
    await as(ACCOUNTING).put(`/cards/${old!._id}`, { active: false }).expect(200);
    // A deactivated card still owns its ID: a new card with it is refused (reactivate the old one instead).
    const again = await as(ACCOUNTING).post('/cards', { userId: ids.rep, label: old!.label, lastDigits: old!.lastDigits }).expect(409);
    expect(again.body.problems.label).toMatch(/deactivated/);
    await as(ACCOUNTING).post('/cards', { userId: ids.rep, label: 'MARU55555', lastDigits: '55555' }).expect(201);
    const list = await as(ACCOUNTING).get('/cards').expect(200);
    expect(list.body.cards).toHaveLength(4);
    expect(list.body.people.map((p: Loose) => p.name)).toContain('Maruthi Ponugupati');
  });

  it('deletes a card with nothing logged on it, and refuses one with expenses', async () => {
    const spare = (await as(ACCOUNTING).post('/cards', { userId: ids.director, label: 'DEER22222', lastDigits: '22222' }).expect(201)).body.card;
    await as(REP).del(`/cards/${spare._id}`).expect(403);
    await as(ACCOUNTING).del(`/cards/${spare._id}`).expect(200);
    await as(ACCOUNTING).del(`/cards/${spare._id}`).expect(404);
    expect(await CompanyCard.findById(spare._id)).toBeNull();
    // The rep's card holds an expense once a receipt is saved: it can only be deactivated.
    await as(REP).post('/expenses', receipt()).expect(201);
    const used = await CompanyCard.findOne({ userId: ids.rep }).lean();
    const refused = await as(ACCOUNTING).del(`/cards/${used!._id}`).expect(409);
    expect(refused.body.message).toMatch(/1 expense/);
    expect(await CompanyCard.findById(used!._id)).not.toBeNull();
  });
});

describe('saving a receipt', () => {
  it('saves under the uploader and their card, at their home location, and sends a complete one for approval', async () => {
    const res = await as(REP).post('/expenses', receipt()).expect(201);
    expect(res.body.expense).toMatchObject({ cents: 1432, taxCents: 135, cardLabel: 'MARU92069', location: 'Seattle', holderName: 'Maruthi Ponugupati', status: 'waiting', mine: true });
    const me = await as(REP).get('/me').expect(200);
    expect(me.body.card.label).toBe('MARU92069');
  });

  describe('added on someone\u2019s behalf', () => {
    const ADDER = { ...ACCOUNTING, permissions: [...ACCOUNTING.permissions, 'add_receipts_for_others'] };

    it('is saved to the cardholder\u2019s card and owned by them, and the history says who added it', async () => {
      await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(ids.rep) }, { $set: { location: 'Seattle' } });
      const res = await as(ADDER).post('/expenses', receipt({ onBehalfOf: ids.rep })).expect(201);
      expect(res.body.expense).toMatchObject({ userId: ids.rep, holderName: 'Maruthi Ponugupati', cardLabel: 'MARU92069', location: 'Seattle', status: 'waiting', mine: false });
      const saved = (await CardExpense.findById(res.body.expense.id).lean()) as Loose;
      expect(saved.createdBy).toBe('Ann Count');
      expect(saved.history[0]).toMatchObject({ by: 'Ann Count', action: 'added', changes: 'on behalf of Maruthi Ponugupati · sent for approval' });
      // It is theirs to edit; someone who manages cards may only fix it once it is sent back (below).
      await as(REP).put(`/expenses/${res.body.expense.id}`, receipt({ id: res.body.expense.id, total: '15.00' })).expect(200);
      await as(ADDER).put(`/expenses/${res.body.expense.id}`, receipt({ id: res.body.expense.id, total: '16.00' })).expect(409);
    });

    it('takes several at once only with Add several too: each its own receipt, its place in the batch in the history', async () => {
      await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(ids.rep) }, { $set: { location: 'Seattle' } });
      const SEVERAL = { ...ADDER, permissions: [...ADDER.permissions, 'add_several_card_receipts'] };
      // Adding for others isn't enough, and the marker must make sense.
      await as(ADDER).post('/expenses', receipt({ onBehalfOf: ids.rep, batch: { n: 1, of: 2 } })).expect(403);
      await as(SEVERAL).post('/expenses', receipt({ onBehalfOf: ids.rep, batch: { n: 3, of: 2 } })).expect(400);
      await as(SEVERAL).post('/expenses', receipt({ onBehalfOf: ids.rep, batch: { n: 1, of: 26 } })).expect(400);
      const a = await as(SEVERAL).post('/expenses', receipt({ onBehalfOf: ids.rep, merchant: 'Shell', total: '40.00', category: 'travel_lunch', batch: { n: 1, of: 2 } })).expect(201);
      const b = await as(SEVERAL).post('/expenses', receipt({ onBehalfOf: ids.rep, merchant: 'Staples', total: '86.42', category: 'office_supplies', batch: { n: 2, of: 2 } })).expect(201);
      expect(a.body.expense.id).not.toBe(b.body.expense.id);
      expect([a.body.expense.category, b.body.expense.category]).toEqual(['travel_lunch', 'office_supplies']);
      expect(a.body.expense.userId).toBe(ids.rep);
      const saved = (await CardExpense.findById(b.body.expense.id).lean()) as Loose;
      expect(saved.history[0].changes).toBe('on behalf of Maruthi Ponugupati · added in a batch (2 of 2) · sent for approval');
      // The same receipt id sent again (a retry) is answered, not doubled.
      const again = await as(SEVERAL).post('/expenses', receipt({ id: a.body.expense.id, onBehalfOf: ids.rep, merchant: 'Shell', total: '40.00', batch: { n: 1, of: 2 } })).expect(200);
      expect(again.body.alreadySaved).toBe(true);
    });

    it('can be fixed by someone who manages cards once it is sent back, and the history keeps who did', async () => {
      await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(ids.rep) }, { $set: { location: 'Seattle' } });
      const res = await as(ADDER).post('/expenses', receipt({ onBehalfOf: ids.rep })).expect(201);
      const id = res.body.expense.id;
      await as(ADMIN2).post(`/expenses/${id}/send-back`, { comment: 'Wrong total' }).expect(200);
      // Someone without the switch still can't touch another person's receipt.
      await as(DIRECTOR).put(`/expenses/${id}`, receipt({ id, total: '16.00' })).expect(404);
      const fixed = await as(ADDER).put(`/expenses/${id}`, receipt({ id, total: '16.00' })).expect(200);
      expect(fixed.body.expense).toMatchObject({ userId: ids.rep, cents: 1600, mine: false });
      const saved = (await CardExpense.findById(id).lean()) as Loose;
      const last = saved.history[saved.history.length - 1];
      expect(last).toMatchObject({ by: 'Ann Count', action: 'edited' });
      expect(last.changes).toContain('on behalf of Maruthi');
      expect(saved.history.length).toBeGreaterThanOrEqual(3);
    });

    // Owner, 2026-11-23: Accounting or an Admin who added a receipt for someone may still approve it (receiptApproval.ts's
    // `addedItAndMayNotJudge`); anyone else who added it may not \u2014 that case is in receiptApproval.test.ts.
    it('is still approvable by Accounting who added it, and by someone else', async () => {
      const res = await as(ADDER).post('/expenses', receipt({ onBehalfOf: ids.rep })).expect(201);
      const id = res.body.expense.id;
      expect(res.body.expense).toMatchObject({ addedByName: 'Ann Count', addedById: ids.acct });
      expect(res.body.expense.actions.approve).toBe('accounting');
      const other = { ...ADMIN1, permissions: [...ADMIN1.permissions] };
      const ok = await as(other).post(`/expenses/${id}/approve`, {});
      expect(ok.status).toBeLessThan(400);
    });

    it('needs the switch, an active cardholder, and a card', async () => {
      await as(ACCOUNTING).post('/expenses', receipt({ onBehalfOf: ids.rep })).expect(403);
      await as(ADDER).post('/expenses', receipt({ onBehalfOf: 'nope' })).expect(400);
      await as(ADDER).post('/expenses', receipt({ onBehalfOf: ids.director })).expect(409); // no card
      await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(ids.rep) }, { $set: { isActive: false } });
      const off = await as(ADDER).post('/expenses', receipt({ onBehalfOf: ids.rep })).expect(400);
      expect(off.body.problems.holder).toMatch(/active/);
    });

    it('lists only active people with an active card, for those who hold the switch', async () => {
      await as(ACCOUNTING).get('/add-for-holders').expect(403);
      const res = await as(ADDER).get('/add-for-holders').expect(200);
      expect(res.body.holders.map((h: Loose) => h.name)).toEqual(['Dana Whitfield', 'Maruthi Ponugupati']);
      expect(res.body.holders[1].cards.map((c: Loose) => c.label)).toEqual(['MARU92069']);
    });
  });

  it('puts the receipt on the card the person chose, only among their own', async () => {
    const encore = await CompanyCard.create({ userId: ids.rep, label: 'PATH3992', lastDigits: '3992', issuer: 'encore' });
    const me = await as(REP).get('/me').expect(200);
    expect(me.body.cards.map((c: Loose) => c.label)).toEqual(['MARU92069', 'PATH3992']);
    // No choice → the first card, as before.
    const plain = await as(REP).post('/expenses', receipt()).expect(201);
    expect(plain.body.expense.cardLabel).toBe('MARU92069');
    // A chosen card sticks, and a card that isn't theirs is refused.
    const chosen = await as(REP).post('/expenses', receipt({ total: '15.00', cardId: String(encore._id) })).expect(201);
    expect(chosen.body.expense.cardLabel).toBe('PATH3992');
    const other = await CompanyCard.create({ userId: ids.manager, label: 'DANA9999', lastDigits: '9999', issuer: 'encore' });
    const refused = await as(REP).post('/expenses', receipt({ total: '16.00', cardId: String(other._id) })).expect(400);
    expect(refused.body.problems.card).toMatch(/one of your cards/);
  });

  it('lets the cardholder move a receipt to their other card until it is approved, and says so in its history', async () => {
    const encore = await CompanyCard.create({ userId: ids.rep, label: 'PATH3992', lastDigits: '3992', issuer: 'encore' });
    const body = receipt();
    await as(REP).post('/expenses', body).expect(201);
    const moved = await as(REP).put(`/expenses/${body.id}`, { ...body, cardId: String(encore._id) }).expect(200);
    expect(moved.body.expense.cardLabel).toBe('PATH3992');
    expect(moved.body.expense.history.at(-1).changes).toMatch(/card MARU92069 → PATH3992/);
    await as(REP).put(`/expenses/${body.id}`, { ...body, cardId: 'nope' }).expect(400);
  });

  it('refuses an unfinished one (no drafts) and says what is missing; a complete one is sent for approval', async () => {
    const body = receipt({ category: 'customer_lunch', merchant: 'Kashish Cuisine of India', total: '57.29' });
    const refused = await as(REP).post('/expenses', body).expect(400);
    expect(refused.body).toMatchObject({ incomplete: true, problems: { customer: expect.any(String) } });
    expect(await CardExpense.countDocuments()).toBe(0);
    const done = await as(REP).post('/expenses', { ...body, customerId: CUSTOMER, customerName: 'Cascade Countertops', attendees: ['Maruthi Ponugupati', 'J. Alvarez'] }).expect(201);
    expect(done.body.expense.status).toBe('waiting');
    // An edit that would leave it incomplete is refused too, and nothing changes.
    const edit = await as(REP).put(`/expenses/${body.id}`, { ...body, customerId: '', customerName: '' }).expect(400);
    expect(edit.body.incomplete).toBe(true);
    expect((await CardExpense.findById(body.id).lean())).toMatchObject({ status: 'waiting', customerId: CUSTOMER });
    // Neither a receipt nor a reason, and no category.
    const none = await as(REP).post('/expenses', receipt({ category: '', receiptUrl: '' })).expect(400);
    expect(Object.keys(none.body.problems).sort()).toEqual(['category', 'receipt']);
  });

  it('answers a repeated save with the one it has', async () => {
    const body = receipt();
    await as(REP).post('/expenses', body).expect(201);
    expect((await as(REP).post('/expenses', body).expect(200)).body.alreadySaved).toBe(true);
    expect(await CardExpense.countDocuments()).toBe(1);
  });

  it('stops the same receipt twice unless the person says it’s a second purchase', async () => {
    await as(REP).post('/expenses', receipt()).expect(201);
    const again = await as(REP).post('/expenses', receipt({ merchant: 'McDonalds' })).expect(409);
    expect(again.body.repeat).toMatchObject({ date: '2026-10-03', cents: 1432 });
    await as(REP).post('/expenses', receipt({ confirmRepeat: true })).expect(201);
  });

  describe('“Update the saved one” on a repeat (2026-11-25)', () => {
    it('says which receipt it is and whether it can be updated', async () => {
      const first = receipt();
      await as(REP).post('/expenses', first).expect(201);
      const again = await as(REP).post('/expenses', receipt({ merchant: 'McDonalds' })).expect(409);
      expect(again.body.repeat).toMatchObject({ id: first.id, merchant: "McDonald's, Kent", status: 'waiting', canMerge: true, clearsApprovals: false });
      await as(ACCOUNTING).post(`/expenses/${first.id}/approve`, { comment: '' }).expect(200);
      const approved = await as(REP).post('/expenses', receipt({ merchant: 'McDonalds' })).expect(409);
      expect(approved.body.repeat).toMatchObject({ status: 'approved', canMerge: false });
    });

    it('gives the saved receipt the new photo, total and category and keeps its merchant, day and note', async () => {
      const first = receipt({ merchant: 'SHELL OIL 5741', category: 'travel_lunch', note: 'Truck fill-up' });
      await as(REP).post('/expenses', first).expect(201);
      const second = receipt({ merchant: 'Shell', category: 'fuel', note: 'second note', tax: '' });
      const again = await as(REP).post('/expenses', second).expect(409);
      const merged = await as(REP).post(`/expenses/${again.body.repeat.id}/merge`, second).expect(200);
      expect(merged.body.expense).toMatchObject({ id: first.id, merchant: 'SHELL OIL 5741', category: 'fuel', receiptUrl: second.receiptUrl, note: 'Truck fill-up', date: '2026-10-03', cents: 1432, status: 'waiting' });
      expect(await CardExpense.countDocuments()).toBe(1);
      expect(merged.body.expense.history.at(-1)).toMatchObject({ action: 'edited' });
      expect(merged.body.expense.history.at(-1).changes).toBe('category, receipt · updated from a new upload');
    });

    it('keeps its own category when the new receipt has none, and takes a note only when the saved one has none', async () => {
      const first = receipt({ category: 'fuel', note: '' });
      await as(REP).post('/expenses', first).expect(201);
      const merged = await as(REP).post(`/expenses/${first.id}/merge`, receipt({ category: '', note: 'From the second photo' })).expect(200);
      expect(merged.body.expense).toMatchObject({ category: 'fuel', note: 'From the second photo' });
    });

    it('refuses an approved or voided receipt for everyone, Accounting with Edit any included', async () => {
      const EDITOR = { ...ACCOUNTING, permissions: [...ACCOUNTING.permissions, 'edit_any_card_receipt'] };
      const first = receipt();
      await as(REP).post('/expenses', first).expect(201);
      await as(ACCOUNTING).post(`/expenses/${first.id}/approve`, { comment: '' }).expect(200);
      const before = (await CardExpense.findById(first.id).lean()) as Loose;
      await as(REP).post(`/expenses/${first.id}/merge`, receipt({ category: 'fuel' })).expect(409);
      const refused = await as(EDITOR).post(`/expenses/${first.id}/merge`, receipt({ category: 'fuel' })).expect(409);
      expect(refused.body.message).toMatch(/approved/);
      const after = (await CardExpense.findById(first.id).lean()) as Loose;
      expect([after.category, after.receiptUrl]).toEqual([before.category, before.receiptUrl]);
      const other = receipt({ total: '31.00' });
      await as(REP).post('/expenses', other).expect(201);
      await as(REP).post(`/expenses/${other.id}/void`, { reason: 'Uploaded twice' }).expect(200);
      await as(REP).post(`/expenses/${other.id}/merge`, receipt({ total: '31.00' })).expect(409);
    });

    it('is not offered to the holder once anyone has approved it', async () => {
      const big = receipt({ total: '200.00' });
      await as(REP).post('/expenses', big).expect(201);
      await as(ACCOUNTING).post(`/expenses/${big.id}/approve`, { comment: '' }).expect(200);
      const again = await as(REP).post('/expenses', receipt({ total: '200.00', category: 'fuel' })).expect(409);
      expect(again.body.repeat).toMatchObject({ status: 'waiting', canMerge: false });
      await as(REP).post(`/expenses/${big.id}/merge`, receipt({ total: '200.00', category: 'fuel' })).expect(409);
      expect(((await CardExpense.findById(big.id).lean()) as Loose).approval).toBeTruthy();
    });

    it('is offered only to someone who may edit that receipt', async () => {
      const first = receipt();
      await as(REP).post('/expenses', first).expect(201);
      await as(MANAGER).post(`/expenses/${first.id}/merge`, receipt({ category: 'fuel' })).expect(404);
      // Someone adding it for the cardholder (Manage cards, no Edit any) can't update a waiting one, so it isn't offered.
      const ADDER = { ...ACCOUNTING, permissions: [...ACCOUNTING.permissions, 'add_receipts_for_others'] };
      const again = await as(ADDER).post('/expenses', receipt({ onBehalfOf: ids.rep })).expect(409);
      expect(again.body.repeat).toMatchObject({ id: first.id, status: 'waiting', canMerge: false });
    });
  });

  it('needs a card, a valid body, and a shown category', async () => {
    await as(DIRECTOR).post('/expenses', receipt()).expect(409);
    const bad = await as(REP).post('/expenses', receipt({ total: 'abc', date: '2027-01-01' })).expect(400);
    expect(Object.keys(bad.body.problems).sort()).toEqual(['date', 'total']);
    await ReceiptCategory.updateOne({ name: 'parking' }, { $set: { active: false } });
    await as(REP).get('/categories');
    await as(REP).post('/expenses', receipt({ category: 'parking' })).expect(400);
  });

  it('takes a lost-receipt reason in place of a photo', async () => {
    const res = await as(REP).post('/expenses', receipt({ receiptUrl: '', lostReason: 'The pump didn’t print one', category: 'fuel', total: '125.00' })).expect(201);
    expect(res.body.expense).toMatchObject({ status: 'waiting', lostReason: 'The pump didn’t print one', receiptUrl: '' });
  });

  it('stores a photo and hands back its address', async () => {
    const res = await as(REP).post('/attachments', { data: 'data:image/jpeg;base64,AAAA' }).expect(200);
    // Kept privately: the saved address is the app's own, never the CDN's.
    expect(res.body.url).toBe(`/api/card-receipts/files/${PRIV}`);
    // Review of 2026-11-24: receipt photos are stored as JPEG (not the WebP visits use).
    expect(seenFormats.at(-1)).toBe('jpeg');
    await as(REP).post('/attachments', { data: 'hello' }).expect(400);
    await as(NOBODY).post('/attachments', { data: 'data:image/jpeg;base64,AAAA' }).expect(403);
  });

  it('review S5: a PDF must start like one', async () => {
    const pdf = (bytes: string) => `data:application/pdf;base64,${Buffer.from(bytes, 'latin1').toString('base64')}`;
    await as(REP).post('/attachments', { data: pdf('%PDF-1.7\n1 0 obj') }).expect(200);
    const res = await as(REP).post('/attachments', { data: pdf('<html>not a pdf</html>') }).expect(400);
    expect(res.body.message).toMatch(/isn’t a PDF/);
  });
});

describe('who sees what', () => {
  it('never shows an Admin’s own receipts to a director with View all or View branch — only Accounting and Admins', async () => {
    await CompanyCard.create({ userId: ids.admin1, label: 'ADAM11111', lastDigits: '11111' });
    await as(REP).post('/expenses', receipt()).expect(201);
    await as(ADMIN1).post('/expenses', receipt({ merchant: 'Costco', total: '412.00', category: 'office_supplies' })).expect(201);
    const merchantsFor = async (u: Loose, url = '/expenses?scope=all&month=2026-10') => (await as(u).get(url).expect(200)).body.expenses.map((e: Loose) => e.merchant).sort();
    const viewAllDir = { ...DIRECTOR, permissions: [...DIRECTOR.permissions, 'view_all_card_receipts', 'export_card_receipts'] };
    const branchDir = { ...DIRECTOR, assignedLocations: ['*'], permissions: [...DIRECTOR.permissions, 'view_branch_card_receipts'] };
    expect(await merchantsFor(viewAllDir)).toEqual(["McDonald's, Kent"]);
    expect(await merchantsFor(branchDir)).toEqual(["McDonald's, Kent"]);
    expect(await merchantsFor(viewAllDir, '/expenses/export?month=2026-10')).toEqual(["McDonald's, Kent"]);
    const holders = (await as(viewAllDir).get('/cardholders').expect(200)).body.holders.map((h: Loose) => h.name);
    expect(holders).not.toContain('Ada Min');
    // Cards tab: its own switch (owner, 2026-12-12) — View all doesn't open it; a director given View cards sees no Admin's card.
    await as(viewAllDir).get('/cards').expect(403);
    expect((await as({ ...viewAllDir, permissions: [...viewAllDir.permissions, 'view_company_cards'] }).get('/cards').expect(200)).body.cards.map((c: Loose) => c.label)).not.toContain('ADAM11111');
    expect((await as(ACCOUNTING).get('/cards').expect(200)).body.cards.map((c: Loose) => c.label)).toContain('ADAM11111');
    expect(await merchantsFor(ACCOUNTING)).toEqual(['Costco', "McDonald's, Kent"]);
    expect(await merchantsFor({ ...ADMIN2, permissions: [...ADMIN2.permissions, 'view_all_card_receipts'] })).toEqual(['Costco', "McDonald's, Kent"]);
    expect(await merchantsFor(ADMIN1, '/expenses?month=2026-10')).toEqual(['Costco']);
  });

  it('leaves the activity history out of list rows and keeps it on the one receipt (audit R-07)', async () => {
    const id = (await as(REP).post('/expenses', receipt()).expect(201)).body.expense.id;
    const row = (await as(REP).get('/expenses?month=2026-10').expect(200)).body.expenses[0];
    expect(row.history).toEqual([]);
    expect(row.historyOmitted).toBe(true);
    const one = (await as(REP).get(`/expenses/${id}`).expect(200)).body.expense;
    expect(one.history.length).toBeGreaterThan(0);
    expect(one.historyOmitted).toBeUndefined();
    const waiting = (await as(ACCOUNTING).get('/expenses?scope=waiting').expect(200)).body.expenses;
    expect(waiting.every((e: Loose) => e.historyOmitted === true && e.history.length === 0)).toBe(true);
  });

  it('shows people their own, view-all everyone’s, and approvers what waits for them', async () => {
    await as(REP).post('/expenses', receipt()).expect(201);
    await as(MANAGER).post('/expenses', receipt({ merchant: 'Staples', total: '86.42', category: 'office_supplies' })).expect(201);
    const mine = (await as(REP).get('/expenses?month=2026-10').expect(200)).body.expenses;
    expect(mine.map((e: Loose) => e.merchant)).toEqual(["McDonald's, Kent"]);
    await as(REP).get('/expenses?scope=all&month=2026-10').expect(403);
    expect((await as(ACCOUNTING).get('/expenses?scope=all&month=2026-10').expect(200)).body.expenses).toHaveLength(2);
    // Waiting for me: an Accounting approval is Accounting's (or an Admin's); a branch manager has none of these to give.
    expect((await as(ACCOUNTING).get('/expenses?scope=waiting').expect(200)).body.expenses.map((e: Loose) => [e.merchant, e.canDecide]).sort()).toEqual([["McDonald's, Kent", true], ['Staples', true]]);
    expect((await as(MANAGER).get('/expenses?scope=waiting').expect(200)).body.expenses).toEqual([]);
    expect((await as(DIRECTOR).get('/expenses?scope=waiting').expect(200)).body.expenses).toEqual([]);
    await as(REP).get('/expenses').expect(400);
  });

  it('lists a custom From–To by day, both ends included, with the same people rules as a month', async () => {
    await as(REP).post('/expenses', receipt({ date: '2026-10-03' })).expect(201);
    await as(MANAGER).post('/expenses', receipt({ date: '2026-10-20', merchant: 'Staples', total: '86.42', category: 'office_supplies' })).expect(201);
    await as(REP).post('/expenses', receipt({ date: '2026-11-02', merchant: 'Shell' })).expect(201);
    const merchants = (body: Loose) => body.expenses.map((e: Loose) => e.merchant).sort();
    // Crosses a month; the 3rd and the 2nd are both on the ends.
    expect(merchants((await as(ACCOUNTING).get('/expenses?scope=all&from=2026-10-03&to=2026-11-02').expect(200)).body)).toEqual(["McDonald's, Kent", 'Shell', 'Staples']);
    expect(merchants((await as(ACCOUNTING).get('/expenses?scope=all&from=2026-10-04&to=2026-11-01').expect(200)).body)).toEqual(['Staples']);
    // A cardholder sees only their own in it, and can't ask for everyone's.
    expect(merchants((await as(REP).get('/expenses?from=2026-10-01&to=2026-11-30').expect(200)).body)).toEqual(["McDonald's, Kent", 'Shell']);
    await as(REP).get('/expenses?scope=all&from=2026-10-01&to=2026-11-30').expect(403);
    // Both days, in order, at most a year.
    await as(REP).get('/expenses?from=2026-10-01').expect(400);
    await as(REP).get('/expenses?from=2026-11-01&to=2026-10-01').expect(400);
    await as(REP).get('/expenses?from=2025-01-01&to=2026-11-30').expect(400);
    await as(REP).get('/expenses?from=nope&to=2026-11-30').expect(400);
  });
});

describe('export all', () => {
  const EXPORTER = { id: ids.acct, role: 'accounting', permissions: [...switchesFor('accounting'), 'view_all_card_receipts', 'export_all_card_receipts'] };
  it('says which bank each expense is on, and lets the list be read by bank', async () => {
    const encore = await CompanyCard.create({ userId: ids.director, label: 'DEER3992', lastDigits: '3992', issuer: 'encore' });
    await as(REP).post('/expenses', receipt()).expect(201);
    await as(DIRECTOR).post('/expenses', receipt({ merchant: 'Shell' })).expect(201);
    const list = (await as(ACCOUNTING).get('/expenses?scope=all&month=2026-10').expect(200)).body.expenses;
    expect(Object.fromEntries(list.map((e: Loose) => [e.merchant, e.issuer]))).toEqual({ "McDonald's, Kent": 'amex', Shell: 'encore' });
    expect(String(encore._id)).toBe(list.find((e: Loose) => e.merchant === 'Shell').cardId);
  });

  it('needs its own switch, not Export or View all', async () => {
    await as(ACCOUNTING).get('/expenses/export').expect(403);
    await as({ ...ACCOUNTING, permissions: ['view_all_card_receipts', 'export_card_receipts'] }).get('/expenses/export').expect(403);
    await as(EXPORTER).get('/expenses/export').expect(200);
  });

  it('gives every month, or one bank, and refuses a bank it does not know', async () => {
    await CompanyCard.create({ userId: ids.director, label: 'DEER3992', lastDigits: '3992', issuer: 'encore' });
    await as(REP).post('/expenses', receipt()).expect(201);
    await as(REP).post('/expenses', receipt({ merchant: 'Chevron', date: '2026-09-14' })).expect(201);
    await as(DIRECTOR).post('/expenses', receipt({ merchant: 'Shell', date: '2026-08-02' })).expect(201);
    const all = (await as(EXPORTER).get('/expenses/export').expect(200)).body.expenses;
    expect(all.map((e: Loose) => e.merchant)).toEqual(["McDonald's, Kent", 'Chevron', 'Shell']);
    const encoreOnly = (await as(EXPORTER).get('/expenses/export?bank=encore').expect(200)).body.expenses;
    expect(encoreOnly.map((e: Loose) => e.merchant)).toEqual(['Shell']);
    const amexOnly = (await as(EXPORTER).get('/expenses/export?bank=amex').expect(200)).body.expenses;
    expect(amexOnly.map((e: Loose) => e.merchant)).toEqual(["McDonald's, Kent", 'Chevron']);
    await as(EXPORTER).get('/expenses/export?bank=visa').expect(400);
  });

  it('only holds what the caller may see: View all everyone, else their own', async () => {
    await as(REP).post('/expenses', receipt()).expect(201);
    await as(MANAGER).post('/expenses', receipt({ merchant: 'Staples' })).expect(201);
    expect((await as(EXPORTER).get('/expenses/export').expect(200)).body.expenses).toHaveLength(2);
    const ownOnly = { ...REP, permissions: [USE, 'export_all_card_receipts'] };
    expect((await as(ownOnly).get('/expenses/export').expect(200)).body.expenses.map((e: Loose) => e.merchant)).toEqual(["McDonald's, Kent"]);
  });
});

describe('export of one month (review S2) and reusing a public receipt link (review S3)', () => {
  const MONTH_EXPORTER = { id: ids.acct, role: 'accounting', permissions: [...switchesFor('accounting'), 'view_all_card_receipts', 'export_card_receipts'] };
  it('Export gives one month to the Export switch, never every month, and logs it', async () => {
    await as(REP).post('/expenses', receipt()).expect(201);
    await as(REP).post('/expenses', receipt({ merchant: 'Chevron', date: '2026-09-14' })).expect(201);
    await as(ACCOUNTING).get('/expenses/export?month=2026-10').expect(403);
    await as(MONTH_EXPORTER).get('/expenses/export').expect(403);
    await as(MONTH_EXPORTER).get('/expenses/export?month=October').expect(400);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await as(MONTH_EXPORTER).get('/expenses/export?month=2026-10').expect(200);
    expect(res.body.expenses.map((e: Loose) => e.merchant)).toEqual(["McDonald's, Kent"]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('export by'));
    log.mockRestore();
  });

  it('a person with only their own view exports only their own month', async () => {
    await as(REP).post('/expenses', receipt()).expect(201);
    await as(MANAGER).post('/expenses', receipt({ merchant: 'Staples' })).expect(201);
    const mine = { ...REP, permissions: [USE, 'export_card_receipts'] };
    expect((await as(mine).get('/expenses/export?month=2026-10').expect(200)).body.expenses.map((e: Loose) => e.merchant)).toEqual(["McDonald's, Kent"]);
  });

  it('Export follows a custom range (both ends included, across months) and needs the same switch and rules', async () => {
    await as(REP).post('/expenses', receipt({ merchant: 'Early', date: '2026-09-10' })).expect(201);
    await as(REP).post('/expenses', receipt({ merchant: 'Edge', date: '2026-09-14' })).expect(201);
    await as(REP).post('/expenses', receipt({ merchant: 'Late', date: '2026-10-05' })).expect(201);
    await as(REP).post('/expenses', receipt({ merchant: 'After', date: '2026-10-06' })).expect(201);
    const range = '/expenses/export?from=2026-09-14&to=2026-10-05';
    await as(ACCOUNTING).get(range).expect(403);
    expect((await as(MONTH_EXPORTER).get(range).expect(200)).body.expenses.map((e: Loose) => e.merchant).sort()).toEqual(['Edge', 'Late']);
    await as(MONTH_EXPORTER).get('/expenses/export?from=2026-09-14').expect(400);
    await as(MONTH_EXPORTER).get('/expenses/export?from=2026-10-05&to=2026-09-14').expect(400);
    await as(MONTH_EXPORTER).get('/expenses/export?from=2025-01-01&to=2026-10-05').expect(400);
    // Without a month or a range it is still "every month", which needs Export all.
    await as(MONTH_EXPORTER).get('/expenses/export').expect(403);
    // A person with only their own view exports only their own receipts in the range.
    await as(MANAGER).post('/expenses', receipt({ merchant: 'Staples', date: '2026-09-20' })).expect(201);
    const mine = { ...REP, permissions: [USE, 'export_card_receipts'] };
    expect((await as(mine).get(range).expect(200)).body.expenses.map((e: Loose) => e.merchant).sort()).toEqual(['Edge', 'Late']);
  });

  it('a public receipt link already on someone else’s expense is refused; their own is fine', async () => {
    const url = 'https://res.cloudinary.com/test/CardReceipts/shared.webp';
    await as(REP).post('/expenses', receipt({ receiptUrl: url, merchant: 'Mine', total: '20.00' })).expect(201);
    const theirs = await as(MANAGER).post('/expenses', receipt({ merchant: 'Staples', receiptUrl: url })).expect(400);
    expect(theirs.body.problems.receipt).toBe('Upload the receipt again');
    await as(REP).post('/expenses', receipt({ merchant: 'Second look', total: '9.99', receiptUrl: url })).expect(201);
  });
});

describe('a lost-receipt reason has to say something (review B11)', () => {
  it('refuses a one-letter reason and takes a real one', async () => {
    const body = (reason: string) => receipt({ receiptUrl: '', lostReason: reason, category: 'fuel', total: '125.00' });
    const bad = await as(REP).post('/expenses', body('x')).expect(400);
    expect(bad.body.problems.lostReason).toMatch(/at least 10/);
    await as(REP).post('/expenses', body('The pump didn’t print one')).expect(201);
  });
});

describe('cardholders for the filter', () => {
  it('lists everyone with a card to View all, none to a plain cardholder, and no one twice', async () => {
    await as(REP).get('/cardholders').expect(403);
    const all = (await as(ACCOUNTING).get('/cardholders').expect(200)).body.holders;
    const rows = await CompanyCard.find({}).lean();
    const withHolder = new Set(rows.map((c: Loose) => String(c.userId || '')).filter(Boolean));
    expect(all).toHaveLength(withHolder.size);
    expect(new Set(all.map((h: Loose) => h.id)).size).toBe(all.length);
    expect(all.map((h: Loose) => h.name)).toContain('Maruthi Ponugupati');
  });
});

describe('approval', () => {
  // Cards for every kind of cardholder: staff (REP, Seattle), manager (Kent), accounting, admin.
  beforeEach(async () => {
    await CompanyCard.create({ userId: ids.acct, label: 'ANNC10001', lastDigits: '10001' });
    await CompanyCard.create({ userId: ids.admin1, label: 'ADAM10002', lastDigits: '10002' });
  });
  const big = (over: Loose = {}) => receipt({ total: '240.00', merchant: 'Shell', category: 'fuel', ...over });
  const approve = (who: Loose, id: string, comment = '') => as(who).post(`/expenses/${id}/approve`, { comment });

  it('a staff receipt under $150 needs only the Accounting approval, never the cardholder’s own', async () => {
    const body = receipt();
    await as(REP).post('/expenses', body).expect(201);
    await approve(REP, body.id).expect(403);
    await approve(DIRECTOR, body.id).expect(403); // a branch manager gives only the second approval
    const ok = await approve(ACCOUNTING, body.id).expect(200);
    expect(ok.body.expense).toMatchObject({ status: 'approved', needsSecond: false, approval: { byName: 'Ann Count', as: 'accounting' }, secondApproval: null });
    expect(ok.body.expense.chips).toEqual([{ key: 'accounting', label: 'Accounting', by: 'Ann Count', done: true }]);
    expect(ok.body.expense.history.at(-1)).toMatchObject({ action: 'approved', changes: 'Accounting approval · approved' });
    await approve(ADMIN1, body.id).expect(409);
    await as(REP).put(`/expenses/${body.id}`, { ...body, total: '1.00' }).expect(409);
  });

  it('a staff receipt of $150+ needs Accounting and the branch manager (or an Admin), in either order', async () => {
    const body = big();
    await as(REP).post('/expenses', body).expect(201);
    const first = await approve(ACCOUNTING, body.id).expect(200);
    expect(first.body.expense).toMatchObject({ status: 'waiting', needsSecond: true });
    expect(first.body.expense.history.at(-1).changes).toBe('Accounting approval · waiting for the second approval');
    await approve(MANAGER, body.id).expect(403); // Kent: not the cardholder's branch
    await approve(ACCOUNTING, body.id).expect(403);
    const done = await approve(DIRECTOR, body.id).expect(200);
    expect(done.body.expense).toMatchObject({ status: 'approved', secondApproval: { byName: 'Dee Rector', as: 'manager' } });
    expect(done.body.expense.history.at(-1).changes).toBe('Second approval (manager) · approved');
    // The other order: the manager first, then Accounting.
    const other = big({ total: '151.00' });
    await as(REP).post('/expenses', other).expect(201);
    expect((await approve(DIRECTOR, other.id).expect(200)).body.expense.history.at(-1).changes).toBe('Second approval (manager) · waiting for Accounting');
    expect((await approve(ACCOUNTING, other.id).expect(200)).body.expense.status).toBe('approved');
  });

  it('$150.00 exactly needs the second approval', async () => {
    const body = big({ total: '150.00' });
    await as(REP).post('/expenses', body).expect(201);
    expect((await approve(ACCOUNTING, body.id).expect(200)).body.expense.status).toBe('waiting');
  });

  it('a manager’s receipt of $150+ needs Accounting and an Admin; under $150 Accounting alone', async () => {
    const body = big();
    await as(MANAGER).post('/expenses', body).expect(201);
    await approve(DIRECTOR, body.id).expect(403);
    await approve(ACCOUNTING, body.id).expect(200);
    const done = await approve(ADMIN1, body.id).expect(200);
    expect(done.body.expense).toMatchObject({ status: 'approved', secondApproval: { as: 'admin' } });
    expect(done.body.expense.chips.map((c: Loose) => c.label)).toEqual(['Accounting', 'Admin']);
    const small = receipt({ merchant: 'Staples', total: '86.42' });
    await as(MANAGER).post('/expenses', small).expect(201);
    expect((await approve(ACCOUNTING, small.id).expect(200)).body.expense.status).toBe('approved');
  });

  it('an accounting member’s receipt goes to Admins: two Admins cover a $150+ one, never the same one twice', async () => {
    const body = big();
    await as(ACCOUNTING).post('/expenses', body).expect(201);
    await approve(ACCOUNTING, body.id).expect(403);
    const one = await approve(ADMIN1, body.id).expect(200);
    expect(one.body.expense).toMatchObject({ status: 'waiting', secondApproval: { by: ids.admin1, as: 'admin' }, approval: null });
    const again = await approve(ADMIN1, body.id).expect(403);
    expect(again.body.message).toMatch(/already gave one approval/);
    const two = await approve(ADMIN2, body.id).expect(200);
    expect(two.body.expense).toMatchObject({ status: 'approved', approval: { by: ids.admin2, as: 'admin' } });
    expect(two.body.expense.history.at(-1).changes).toBe('Accounting approval (Admin) · approved');
  });

  it('an Admin’s own receipt needs only Accounting (or another Admin), whatever its total', async () => {
    const body = big({ total: '900.00' });
    await as(ADMIN1).post('/expenses', body).expect(201);
    await approve(ADMIN1, body.id).expect(403);
    const ok = await approve(ADMIN2, body.id).expect(200);
    expect(ok.body.expense).toMatchObject({ status: 'approved', needsSecond: false, holderKind: 'admin', approval: { as: 'admin' } });
  });

  it('needs the approver’s comment for a lost receipt', async () => {
    const body = receipt({ receiptUrl: '', lostReason: 'Pump didn’t print one', category: 'fuel' });
    await as(REP).post('/expenses', body).expect(201);
    const refused = await approve(ACCOUNTING, body.id, ' ').expect(400);
    expect(refused.body.problems.comment).toMatch(/comment/);
    const ok = await approve(ACCOUNTING, body.id, 'Burlington delivery run. OK.').expect(200);
    expect(ok.body.expense.approval.comment).toBe('Burlington delivery run. OK.');
  });

  it('lists in Waiting for me only what is the viewer’s to give', async () => {
    await as(REP).post('/expenses', receipt()).expect(201);
    await as(REP).post('/expenses', big()).expect(201);
    await as(MANAGER).post('/expenses', big({ merchant: 'Staples' })).expect(201);
    const waiting = async (who: Loose) => (await as(who).get('/expenses?scope=waiting').expect(200)).body.expenses
      .map((e: Loose) => [e.holderName, e.cents, e.waitingReason]).sort();
    expect(await waiting(ACCOUNTING)).toEqual([['Dana Whitfield', 24000, 'accounting'], ['Maruthi Ponugupati', 1432, 'accounting'], ['Maruthi Ponugupati', 24000, 'accounting']]);
    expect(await waiting(DIRECTOR)).toEqual([['Maruthi Ponugupati', 24000, 'second']]);
    expect(await waiting(MANAGER)).toEqual([]); // Kent: no receipt of theirs to give
    expect(await waiting(ADMIN1)).toEqual([['Dana Whitfield', 24000, 'second'], ['Maruthi Ponugupati', 1432, 'accounting'], ['Maruthi Ponugupati', 24000, 'second']]);
    expect(await waiting(REP)).toEqual([]);
    const row = (await as(ACCOUNTING).get('/expenses?scope=waiting')).body.expenses.find((e: Loose) => e.cents === 1432);
    expect(row).toMatchObject({ canDecide: true, actions: { approve: 'accounting', sendBack: true, ask: true, withdrawAsk: false, answer: false, reopen: false, fillDetails: false } });
    expect(row.step).toBeUndefined();
  });

  it('sends back only from Accounting or an Admin, with a reason, clearing both approvals and the question', async () => {
    const body = big({ merchant: 'SP PARK', category: 'parking' });
    await as(REP).post('/expenses', body).expect(201);
    await approve(DIRECTOR, body.id).expect(200);
    await as(DIRECTOR).post(`/expenses/${body.id}/send-back`, { comment: 'No' }).expect(403);
    await as(ACCOUNTING).post(`/expenses/${body.id}/send-back`, { comment: '' }).expect(400);
    await as(ACCOUNTING).post(`/expenses/${body.id}/send-back`, { reason: 'other', comment: '' }).expect(400);
    await as(ACCOUNTING).post(`/expenses/${body.id}/send-back`, { reason: 'nonsense' }).expect(400);
    await as(ACCOUNTING).post(`/expenses/${body.id}/ask`, { to: ids.admin1, question: 'Which customer was this for?' }).expect(200);
    const back = await as(ADMIN2).post(`/expenses/${body.id}/send-back`, { comment: 'Was this the customer visit?' }).expect(200);
    expect(back.body.expense).toMatchObject({ status: 'sent_back', approval: null, secondApproval: null, ask: null, sentBack: { comment: 'Was this the customer visit?' } });
    const fixed = await as(REP).put(`/expenses/${body.id}`, { ...body, note: 'Parking for the Bellevue showroom visit' }).expect(200);
    expect(fixed.body.expense.status).toBe('waiting');
  });

  it('sends back with a quick reason alone, or a reason and a comment', async () => {
    const one = big({ merchant: 'REASON ONE', category: 'parking' });
    await as(REP).post('/expenses', one).expect(201);
    const alone = await as(ACCOUNTING).post(`/expenses/${one.id}/send-back`, { reason: 'category' }).expect(200);
    expect(alone.body.expense).toMatchObject({ status: 'sent_back', sentBack: { comment: 'Wrong category' } });
    const two = big({ merchant: 'REASON TWO', category: 'parking', total: '241.00' });
    await as(REP).post('/expenses', two).expect(201);
    const both = await as(ACCOUNTING).post(`/expenses/${two.id}/send-back`, { reason: 'photo', comment: 'Cut off at the bottom' }).expect(200);
    expect(both.body.expense).toMatchObject({ status: 'sent_back', sentBack: { comment: 'Unreadable photo: Cut off at the bottom' } });
    expect(both.body.expense.history.at(-1)).toMatchObject({ action: 'sent back', changes: 'Unreadable photo: Cut off at the bottom' });
  });

  it('the first approval by anyone locks the holder out; Edit any still changes it and keeps the approvals', async () => {
    const body = big();
    await as(REP).post('/expenses', body).expect(201);
    await as(REP).put(`/expenses/${body.id}`, { ...body, note: 'Before anyone approved' }).expect(200);
    await approve(DIRECTOR, body.id).expect(200);
    await as(ACCOUNTING).post(`/expenses/${body.id}/ask`, { to: ids.admin1, question: 'Which job site was this?' }).expect(200);
    const refused = await as(REP).put(`/expenses/${body.id}`, { ...body, note: 'Fuel for the Kent run' }).expect(409);
    expect(refused.body.message).toMatch(/approved/);
    const EDITOR = { ...ACCOUNTING, permissions: [...ACCOUNTING.permissions, 'edit_any_card_receipt'] };
    const fixed = await as(EDITOR).put(`/expenses/${body.id}`, { ...body, note: 'Fixed by Accounting' }).expect(200);
    expect(fixed.body.expense).toMatchObject({ status: 'waiting', ask: { to: ids.admin1, answeredAt: null } });
    expect(fixed.body.expense.approval || fixed.body.expense.secondApproval).toBeTruthy();
  });

  it('reopens an approved receipt with a reason, clearing its approvals', async () => {
    const body = receipt();
    await as(REP).post('/expenses', body).expect(201);
    await as(ACCOUNTING).post(`/expenses/${body.id}/reopen`, { reason: 'Wrong category' }).expect(409);
    await approve(ACCOUNTING, body.id).expect(200);
    await as(DIRECTOR).post(`/expenses/${body.id}/reopen`, { reason: 'Wrong category' }).expect(403);
    await as(ACCOUNTING).post(`/expenses/${body.id}/reopen`, { reason: 'no' }).expect(400);
    const open = await as(ADMIN1).post(`/expenses/${body.id}/reopen`, { reason: 'Wrong category' }).expect(200);
    expect(open.body.expense).toMatchObject({ status: 'waiting', approval: null, secondApproval: null });
    expect(open.body.expense.history.at(-1)).toMatchObject({ action: 'reopened', changes: 'Wrong category' });
  });

  it('refuses a decision on a receipt that changed after it was opened', async () => {
    const saved = (await as(REP).post('/expenses', receipt()).expect(201)).body.expense;
    const stale = new Date(new Date(saved.updatedAt).getTime() - 5000).toISOString();
    for (const [path, body] of [['send-back', { comment: 'why?' }], ['ask', { to: ids.director, question: 'Which job?' }], ['reopen', { reason: 'Wrong one' }]] as const) {
      expect((await as(ACCOUNTING).post(`/expenses/${saved.id}/${path}`, { ...body, expectedUpdatedAt: stale }).expect(409)).body.changed).toBe(true);
    }
  });
});

describe('asking about a receipt', () => {
  const big = (over: Loose = {}) => receipt({ total: '240.00', merchant: 'Shell', category: 'fuel', ...over });
  const notices: { kind: string; to: string }[] = [];
  let quiet!: import('express').Express;
  beforeAll(() => {
    quiet = express();
    quiet.use(express.json());
    quiet.use('/api/card-receipts', createCardReceiptsRouter({
      authenticate: (req: Loose, _res: Loose, next: () => void) => { req.user = JSON.parse(req.headers['x-test-user'] || '{}'); next(); },
      processBase64Image: async () => 'https://res.cloudinary.com/test/CardReceipts/img_1.webp',
      fileStore: () => fakeStore,
      notify: { asked: (_e, a) => { notices.push({ kind: 'asked', to: String(a.to) }); }, answered: (_e, a) => { notices.push({ kind: 'answered', to: String(a.by) }); } }
    }));
  });
  beforeEach(() => { notices.length = 0; });
  const q = (user: Loose) => ({
    get: (url: string) => request(quiet).get(`/api/card-receipts${url}`).set('x-test-user', JSON.stringify(user)),
    post: (url: string, body: Loose = {}) => request(quiet).post(`/api/card-receipts${url}`).set('x-test-user', JSON.stringify(user)).send(body)
  });

  it('asks the branch manager: an Accounting approval is taken back, nobody else approves until the answer, which fills the second', async () => {
    const body = big();
    await as(REP).post('/expenses', body).expect(201);
    await q(ACCOUNTING).post(`/expenses/${body.id}/approve`).expect(200);
    const targets = (await q(ACCOUNTING).get(`/expenses/${body.id}/ask-targets`).expect(200)).body.people;
    // Branch managers first (Seattle's, never Kent's), then Admins; never the cardholder or the asker.
    expect(targets.map((p: Loose) => p.name)).toEqual(['Dee Rector', 'Abe Root', 'Ada Min']);
    await q(DIRECTOR).get(`/expenses/${body.id}/ask-targets`).expect(403);
    await q(ACCOUNTING).post(`/expenses/${body.id}/ask`, { to: ids.manager, question: 'Which job was this?' }).expect(400);
    await q(ACCOUNTING).post(`/expenses/${body.id}/ask`, { to: ids.director, question: 'Hm' }).expect(400);
    const asked = await q(ACCOUNTING).post(`/expenses/${body.id}/ask`, { to: ids.director, question: 'Which job was this?' }).expect(200);
    expect(asked.body.expense).toMatchObject({ approval: null, ask: { to: ids.director, toName: 'Dee Rector', byName: 'Ann Count', question: 'Which job was this?', answer: '', answeredAt: null } });
    expect(asked.body.expense.history.at(-1)).toMatchObject({ action: 'asked', changes: 'to Dee Rector: Which job was this? · Accounting approval taken back' });
    expect(notices).toEqual([{ kind: 'asked', to: ids.director }]);
    await q(ACCOUNTING).post(`/expenses/${body.id}/ask`, { to: ids.admin1, question: 'And another?' }).expect(409);
    // While it's open nobody else approves, and the person asked answers rather than approves.
    await q(ADMIN1).post(`/expenses/${body.id}/approve`).expect(403);
    await q(DIRECTOR).post(`/expenses/${body.id}/approve`).expect(403);
    // An answer approves, so it needs the Approve switch: without it the question is not theirs to answer.
    const withoutApprove = { ...DIRECTOR, permissions: [USE] };
    expect((await q(withoutApprove).get('/expenses?scope=waiting').expect(200)).body.expenses).toEqual([]);
    await q(withoutApprove).post(`/expenses/${body.id}/answer`, { answer: 'The Bellevue showroom job' }).expect(403);
    // With it, the receipt is in their Waiting for me, and they answer.
    const askedOnly = { ...DIRECTOR, permissions: ['approve_card_receipts', ...switchesFor('director')] };
    const theirs = (await q(askedOnly).get('/expenses?scope=waiting').expect(200)).body.expenses;
    expect(theirs.map((e: Loose) => [e.id, e.waitingReason, e.actions.answer])).toEqual([[body.id, 'asked', true]]);
    expect((await q(ACCOUNTING).get('/expenses?scope=waiting')).body.expenses.find((e: Loose) => e.id === body.id)).toBeUndefined();
    await q(ADMIN1).post(`/expenses/${body.id}/answer`, { answer: 'The Kent job' }).expect(403);
    await q(askedOnly).post(`/expenses/${body.id}/answer`, { answer: 'x' }).expect(400);
    const answered = await q(askedOnly).post(`/expenses/${body.id}/answer`, { answer: 'The Bellevue showroom job' }).expect(200);
    expect(answered.body.expense).toMatchObject({ status: 'waiting', secondApproval: { by: ids.director, as: 'manager', comment: 'The Bellevue showroom job' }, ask: { answer: 'The Bellevue showroom job' } });
    expect(answered.body.expense.ask.answeredAt).toBeTruthy();
    expect(notices.at(-1)).toEqual({ kind: 'answered', to: ids.acct });
    // Accounting gives the final approval after the answer.
    expect((await q(ACCOUNTING).post(`/expenses/${body.id}/approve`).expect(200)).body.expense.status).toBe('approved');
  });

  it('lets the person asked return it to Accounting without approving, and Accounting decides next', async () => {
    const body = big();
    await as(REP).post('/expenses', body).expect(201);
    await q(ACCOUNTING).post(`/expenses/${body.id}/approve`).expect(200);
    await q(ACCOUNTING).post(`/expenses/${body.id}/ask`, { to: ids.director, question: 'Which job was this?' }).expect(200);
    const askedOnly = { ...DIRECTOR, permissions: ['approve_card_receipts', ...switchesFor('director')] };
    // Someone else can't return it, and a return needs the comment like an answer does.
    await q(ADMIN1).post(`/expenses/${body.id}/answer`, { answer: 'Not for this', decision: 'return' }).expect(403);
    await q(askedOnly).post(`/expenses/${body.id}/answer`, { answer: '', decision: 'return' }).expect(400);
    const returned = await q(askedOnly).post(`/expenses/${body.id}/answer`, { answer: 'This was personal, not a job', decision: 'return' }).expect(200);
    // No approval is given; the question is answered and marked returned; it is still waiting.
    expect(returned.body.expense).toMatchObject({ status: 'waiting', approval: null, secondApproval: null, ask: { answer: 'This was personal, not a job', declined: true } });
    expect(returned.body.expense.ask.answeredAt).toBeTruthy();
    expect(returned.body.expense.history.at(-1)).toMatchObject({ action: 'answered', changes: 'Returned to Accounting, not approved · This was personal, not a job' });
    expect(notices.at(-1)).toEqual({ kind: 'answered', to: ids.acct });
    // It is Accounting's again (nobody holds a question open), and the person asked has nothing left to answer.
    const mine = (await q(ACCOUNTING).get('/expenses?scope=waiting').expect(200)).body.expenses.find((e: Loose) => e.id === body.id);
    expect(mine).toMatchObject({ waitingReason: 'accounting', actions: { approve: 'accounting', ask: true, sendBack: true, answer: false } });
    await q(askedOnly).post(`/expenses/${body.id}/answer`, { answer: 'Again', decision: 'return' }).expect(409);
    // Accounting may send it back or ask again.
    const again = await q(ACCOUNTING).post(`/expenses/${body.id}/ask`, { to: ids.admin1, question: 'Can you check this one?' }).expect(200);
    expect(again.body.expense.ask).toMatchObject({ to: ids.admin1, answeredAt: null });
    expect(again.body.expense.ask.declined).toBeFalsy();
  });

  it('lets the person asked open the receipt file, and Accounting with Approve too', async () => {
    const ref = `/api/card-receipts/files/${PRIV}`;
    files.set(`private/CardReceipts/${PRIV}`, { body: Buffer.from('IMG'), contentType: 'image/webp', metadata: { uploader: ids.manager } });
    const body = big({ receiptUrl: ref });
    await as(MANAGER).post('/expenses', body).expect(201);
    const acctOnly = { id: ids.acct, role: 'accounting', permissions: [...switchesFor('accounting'), 'approve_card_receipts'] };
    await q(acctOnly).get(`/files/${PRIV}`).expect(200);
    await q(ADMIN1).get(`/files/${PRIV}`).expect(200);
    const outsider = { ...ADMIN2, role: 'sales_rep', permissions: [USE] };
    await q(outsider).get(`/files/${PRIV}`).expect(404);
    files.clear();
  });

  it('asks an Admin about a manager’s receipt, and the question can be withdrawn', async () => {
    const body = big();
    await as(MANAGER).post('/expenses', body).expect(201);
    const targets = (await q(ACCOUNTING).get(`/expenses/${body.id}/ask-targets`).expect(200)).body.people;
    expect(targets.map((p: Loose) => p.role)).toEqual(['admin', 'admin']);
    await q(ACCOUNTING).post(`/expenses/${body.id}/ask`, { to: ids.director, question: 'Which store?' }).expect(400);
    await q(ACCOUNTING).post(`/expenses/${body.id}/ask`, { to: ids.admin1, question: 'Which store?' }).expect(200);
    await q(DIRECTOR).post(`/expenses/${body.id}/ask/withdraw`).expect(403);
    const back = await q(ADMIN2).post(`/expenses/${body.id}/ask/withdraw`).expect(200);
    expect(back.body.expense.ask).toBeNull();
    expect(back.body.expense.history.at(-1)).toMatchObject({ action: 'question withdrawn', changes: 'Ada Min: Which store?' });
    await q(ADMIN2).post(`/expenses/${body.id}/ask/withdraw`).expect(409);
    await q(ACCOUNTING).post(`/expenses/${body.id}/approve`).expect(200);
  });

  it('an Admin’s own statement charge waits for Accounting, who fills in the category and approves it', async () => {
    const card = await CompanyCard.findOne({ userId: ids.manager }).lean();
    const charge = await CardExpense.create({ userId: ids.admin1, holderName: 'Ada Min', cardId: String(card!._id), cardLabel: 'ADAM', location: 'Kent', date: '2026-11-03', month: '2026-11',
      merchant: 'UNITED AIRLINES', cents: 48000, status: 'waiting', history: [{ at: new Date(), by: 'Ann Count', action: 'added', changes: 'An Admin’s charge: waiting for Accounting' }] });
    const id = String(charge._id);
    const waiting = (await q(ACCOUNTING).get('/expenses?scope=waiting').expect(200)).body.expenses.find((e: Loose) => e.id === id);
    expect(waiting).toMatchObject({ holderKind: 'admin', needsSecond: false, waitingReason: 'accounting', actions: { fillDetails: true, approve: 'accounting' } });
    const noCategory = await q(ACCOUNTING).post(`/expenses/${id}/approve`).expect(400);
    expect(noCategory.body.problems.category).toMatch(/category/);
    await q(REP).post(`/expenses/${id}/approve`).expect(403);
    await request(quiet).put(`/api/card-receipts/expenses/${id}/details`).set('x-test-user', JSON.stringify(ADMIN1)).send({ category: 'fuel' }).expect(403);
    await request(quiet).put(`/api/card-receipts/expenses/${id}/details`).set('x-test-user', JSON.stringify(ACCOUNTING)).send({ category: 'nope' }).expect(400);
    const filled = await request(quiet).put(`/api/card-receipts/expenses/${id}/details`).set('x-test-user', JSON.stringify(ACCOUNTING)).send({ category: 'customer_lunch', customerId: CUSTOMER, note: 'Flight to the Denver show' }).expect(200);
    expect(filled.body.expense).toMatchObject({ category: 'customer_lunch', customerId: CUSTOMER, customerName: 'Cascade Countertops', note: 'Flight to the Denver show', merchant: 'UNITED AIRLINES', cents: 48000, receiptUrl: '' });
    expect(filled.body.expense.history.at(-1).changes).toMatch(/filled in by Ann Count/);
    expect((await q(ACCOUNTING).post(`/expenses/${id}/approve`).expect(200)).body.expense.status).toBe('approved');
    // Someone else's receipt isn't filled in this way.
    const rep = receipt();
    await as(REP).post('/expenses', rep).expect(201);
    await request(quiet).put(`/api/card-receipts/expenses/${rep.id}/details`).set('x-test-user', JSON.stringify(ACCOUNTING)).send({ category: 'fuel' }).expect(403);
  });

  it('an Admin’s refund row (a negative total) can be filled in and approved', async () => {
    const card = await CompanyCard.findOne({ userId: ids.manager }).lean();
    const refund = await CardExpense.create({ userId: ids.admin1, holderName: 'Ada Min', cardId: String(card!._id), cardLabel: 'ADAM', location: 'Kent', date: '2026-11-24', month: '2026-11',
      merchant: 'SOUTHWEST AIRLINES', cents: -26720, status: 'waiting', history: [{ at: new Date(), by: 'Ann Count', action: 'added', changes: 'A refund from the statement' }] });
    const id = String(refund._id);
    const filled = await request(quiet).put(`/api/card-receipts/expenses/${id}/details`).set('x-test-user', JSON.stringify(ACCOUNTING)).send({ category: 'fuel', note: 'Amount return' }).expect(200);
    expect(filled.body.expense).toMatchObject({ category: 'fuel', note: 'Amount return', cents: -26720 });
    expect((await q(ACCOUNTING).post(`/expenses/${id}/approve`).expect(200)).body.expense.status).toBe('approved');
  });

  it('Edit receipt keeps a refund row negative, typed with or without the minus', async () => {
    const EDITOR = { ...ACCOUNTING, permissions: [...ACCOUNTING.permissions, 'edit_any_card_receipt'] };
    const card = await CompanyCard.findOne({ userId: ids.manager }).lean();
    const refund = await CardExpense.create({ userId: ids.admin1, holderName: 'Ada Min', cardId: String(card!._id), cardLabel: 'ADAM', location: 'Kent', date: '2026-11-21', month: '2026-11',
      merchant: 'THE HOME DEPOT #6588', cents: -11171, status: 'waiting', history: [{ at: new Date(), by: 'Ann Count', action: 'added', changes: 'A refund from the statement' }] });
    const id = String(refund._id);
    const body = { date: '2026-11-21', merchant: 'THE HOME DEPOT #6588', category: 'fuel', note: 'Return amount' };
    const minus = await request(quiet).put(`/api/card-receipts/expenses/${id}`).set('x-test-user', JSON.stringify(EDITOR)).send({ ...body, total: '-111.71' }).expect(200);
    expect(minus.body.expense).toMatchObject({ cents: -11171, category: 'fuel', note: 'Return amount' });
    const plain = await request(quiet).put(`/api/card-receipts/expenses/${id}`).set('x-test-user', JSON.stringify(EDITOR)).send({ ...body, total: '111.71', note: 'Return amount 2' }).expect(200);
    expect(plain.body.expense).toMatchObject({ cents: -11171, note: 'Return amount 2' });
    // Zero is still not an amount, and an ordinary receipt can't go negative.
    await request(quiet).put(`/api/card-receipts/expenses/${id}`).set('x-test-user', JSON.stringify(EDITOR)).send({ ...body, total: '0' }).expect(400);
    const rep = receipt();
    await as(REP).post('/expenses', rep).expect(201);
    await request(quiet).put(`/api/card-receipts/expenses/${rep.id}`).set('x-test-user', JSON.stringify(REP)).send({ ...rep, total: '-5.00' }).expect(400);
  });
});

describe('what a receipt link, a decision and a matched charge may do', () => {
  it('takes only a file this app stored for a receipt', async () => {
    for (const receiptUrl of ['https://evil.example/receipt.png', 'https://res.cloudinary.com/test/Visits/img_1.webp', 'javascript:alert(1)']) {
      const res = await as(REP).post('/expenses', receipt({ receiptUrl })).expect(400);
      expect(res.body.problems.receipt).toBeTruthy();
    }
    await as(REP).post('/expenses', receipt()).expect(201);
  });

  it('refuses an approval of a receipt that changed after the approver opened it', async () => {
    const saved = (await as(REP).post('/expenses', receipt()).expect(201)).body.expense;
    const stale = new Date(new Date(saved.updatedAt).getTime() - 5000).toISOString();
    const res = await as(ACCOUNTING).post(`/expenses/${saved.id}/approve`, { comment: '', expectedUpdatedAt: stale }).expect(409);
    expect(res.body.changed).toBe(true);
    await as(ACCOUNTING).post(`/expenses/${saved.id}/approve`, { comment: '', expectedUpdatedAt: saved.updatedAt }).expect(200);
  });

  it('keeps Amex’s day and amount on an expense that answers a charge, and lets the rest change', async () => {
    const saved = (await as(REP).post('/expenses', receipt()).expect(201)).body.expense;
    matched.add(saved.id);
    try {
      const body = (over: Loose) => ({ date: saved.date, merchant: saved.merchant, total: '14.32', category: 'travel_lunch', receiptUrl: saved.receiptUrl, ...over });
      await as(REP).put(`/expenses/${saved.id}`, body({ total: '20.00' })).expect(409);
      await as(REP).put(`/expenses/${saved.id}`, body({ date: '2026-10-04' })).expect(409);
      await as(REP).put(`/expenses/${saved.id}`, body({ note: 'client visit' })).expect(200);
    } finally { matched.delete(saved.id); }
  });

  it('names the bank whose charge the expense answers: Encore’s says Encore, never Amex', async () => {
    const saved = (await as(REP).post('/expenses', receipt()).expect(201)).body.expense;
    matched.add(saved.id);
    try {
      const body = (over: Loose) => ({ date: saved.date, merchant: saved.merchant, total: '14.32', category: 'travel_lunch', receiptUrl: saved.receiptUrl, ...over });
      const amex = await as(REP).put(`/expenses/${saved.id}`, body({ total: '20.00' })).expect(409);
      expect(amex.body.message).toBe('This is matched to a charge on the Amex statement, so its date and total can’t be changed.');
      expect(amex.body.problems).toEqual({ total: 'Matched to Amex' });
      encoreCharge.add(saved.id);
      const encore = await as(REP).put(`/expenses/${saved.id}`, body({ date: '2026-10-04' })).expect(409);
      expect(encore.body.message).toBe('This is matched to a charge on the Encore statement, so its date and total can’t be changed.');
      expect(encore.body.problems).toEqual({ total: 'Matched to Encore' });
    } finally { matched.delete(saved.id); encoreCharge.delete(saved.id); }
  });

  it('looks for a matching charge again when a fix changes the day or total, and not for other edits', async () => {
    const saved = (await as(REP).post('/expenses', receipt()).expect(201)).body.expense;
    claims.length = 0;
    const body = (over: Loose) => ({ date: saved.date, merchant: saved.merchant, total: '14.32', category: 'travel_lunch', receiptUrl: saved.receiptUrl, ...over });
    await as(REP).put(`/expenses/${saved.id}`, body({ note: 'client visit' })).expect(200);
    expect(claims).toEqual([]);
    await as(REP).put(`/expenses/${saved.id}`, body({ total: '20.00' })).expect(200);
    expect(claims).toEqual([{ id: saved.id, date: saved.date, cents: 2000 }]);
  });
});

describe('the same photo twice (2026-11-24)', () => {
  // A store that keeps each upload under its own name with its metadata, as S3 does.
  let up!: import('express').Express;
  let n = 0;
  beforeAll(() => {
    up = express();
    up.use(express.json({ limit: '2mb' }));
    up.use('/api/card-receipts', createCardReceiptsRouter({
      authenticate: (req: Loose, _res: Loose, next: () => void) => { req.user = JSON.parse(req.headers['x-test-user'] || '{}'); next(); },
      processBase64Image: async (_d: string, _f?: string, _m?: number, opts?: { metadata?: Record<string, string> }) => {
        const name = `img_1700000000${String(++n).padStart(3, '0')}_0123456789abcdef01234567.webp`;
        files.set(`private/CardReceipts/${name}`, { body: Buffer.from('IMG'), contentType: 'image/jpeg', metadata: opts?.metadata ?? {} });
        return `https://cdn.test/private/CardReceipts/${name}`;
      },
      fileStore: () => fakeStore
    }));
  });
  beforeEach(() => files.clear());
  const u = (user: Loose) => ({
    post: (url: string, body: Loose = {}) => request(up).post(`/api/card-receipts${url}`).set('x-test-user', JSON.stringify(user)).send(body),
    put: (url: string, body: Loose) => request(up).put(`/api/card-receipts${url}`).set('x-test-user', JSON.stringify(user)).send(body)
  });
  const HASH = 'ab'.repeat(32);
  const photo = 'data:image/jpeg;base64,AAAA';

  it('warns with the receipt the photo is already on, never blocks, and skips voided and the one being edited', async () => {
    const first = await u(REP).post('/attachments', { data: photo, hash: HASH }).expect(200);
    expect(first.body.duplicate).toBeNull();
    const body = receipt({ receiptUrl: first.body.url, merchant: 'Chevron', total: '45.18', tax: '' });
    await u(REP).post('/expenses', body).expect(201);
    expect((await CardExpense.findById(body.id).lean() as Loose).receiptHash).toBe(HASH);

    const again = await u(REP).post('/attachments', { data: photo, hash: HASH }).expect(200);
    expect(again.body.duplicate).toEqual({ seen: true, own: true, holderName: 'Maruthi Ponugupati', merchant: 'Chevron', date: '2026-10-03', cents: 4518, status: 'waiting' });
    // Re-picking the same photo while editing that receipt isn't a duplicate of itself.
    expect((await u(REP).post('/attachments', { data: photo, hash: HASH, except: body.id }).expect(200)).body.duplicate).toBeNull();
    // Another person may only learn that the photo is on someone's receipt.
    expect((await u(MANAGER).post('/attachments', { data: photo, hash: HASH }).expect(200)).body.duplicate).toEqual({ seen: false });
    // A voided receipt doesn't count.
    await u(REP).post(`/expenses/${body.id}/void`, { reason: 'Saved twice' }).expect(200);
    expect((await u(REP).post('/attachments', { data: photo, hash: HASH }).expect(200)).body.duplicate).toBeNull();
  });

  it('also finds a photo by the bytes that arrived, so a receipt saved without a browser fingerprint still warns', async () => {
    // The first one came from a browser that couldn't hash: the server kept the fingerprint of what it received.
    const first = await u(REP).post('/attachments', { data: photo }).expect(200);
    const body = receipt({ receiptUrl: first.body.url, merchant: 'Chevron', total: '45.18', tax: '' });
    await u(REP).post('/expenses', body).expect(201);
    // The same file again, this time with the browser's fingerprint of the photo as picked: a different value, the same file.
    const again = await u(REP).post('/attachments', { data: photo, hash: HASH }).expect(200);
    expect(again.body.duplicate).toMatchObject({ seen: true, own: true, merchant: 'Chevron' });
    // A browser's made-up fingerprint hides nothing, and a different file stays quiet.
    expect((await u(REP).post('/attachments', { data: photo, hash: 'cd'.repeat(32) }).expect(200)).body.duplicate).toMatchObject({ seen: true });
    expect((await u(REP).post('/attachments', { data: 'data:image/jpeg;base64,BBBB', hash: 'ef'.repeat(32) }).expect(200)).body.duplicate).toBeNull();
    // Found by both fingerprints, it is still one receipt, not two.
    const second = receipt({ receiptUrl: again.body.url, merchant: 'Chevron', total: '12.00', tax: '' });
    await u(REP).post('/expenses', second).expect(201);
    expect((await u(REP).post('/attachments', { data: photo, hash: HASH }).expect(200)).body.duplicate).toMatchObject({ seen: true });
  });

  it('fingerprints the bytes when the browser sends none, and clears it when the receipt becomes lost', async () => {
    const first = await u(REP).post('/attachments', { data: photo }).expect(200);
    const body = receipt({ receiptUrl: first.body.url });
    await u(REP).post('/expenses', body).expect(201);
    const saved = await CardExpense.findById(body.id).lean() as Loose;
    expect(saved.receiptHash).toMatch(/^[0-9a-f]{64}$/);
    expect((await u(REP).post('/attachments', { data: photo, hash: 'not-a-hash' }).expect(200)).body.duplicate).toMatchObject({ seen: true, own: true });
    await u(REP).put(`/expenses/${body.id}`, { ...body, receiptUrl: '', lostReason: 'The printer jammed at the pump' }).expect(200);
    expect((await CardExpense.findById(body.id).lean() as Loose).receiptHash).toBe('');
  });
});

describe('an uploaded photo gets its small picture at once (speed plan, phase 4)', () => {
  let up!: import('express').Express;
  let n = 0;
  beforeAll(() => {
    up = express();
    up.use(express.json({ limit: '2mb' }));
    up.use('/api/card-receipts', createCardReceiptsRouter({
      authenticate: (req: Loose, _res: Loose, next: () => void) => { req.user = JSON.parse(req.headers['x-test-user'] || '{}'); next(); },
      processBase64Image: async (_d: string, _f?: string, _m?: number, opts?: { metadata?: Record<string, string> }) => {
        const name = `img_1700000000${String(++n).padStart(3, '0')}_0123456789abcdef01234567.jpg`;
        const png = await (await import('sharp')).default({ create: { width: 1000, height: 700, channels: 3, background: '#bbbbbb' } }).jpeg().toBuffer();
        files.set(`private/CardReceipts/${name}`, { body: png, contentType: 'image/jpeg', metadata: opts?.metadata ?? {} });
        return `https://cdn.test/private/CardReceipts/${name}`;
      },
      fileStore: () => fakeStore
    }));
  });
  beforeEach(() => { files.clear(); puts.fail = false; puts.count = 0; });
  const upload = (user: Loose) => request(up).post('/api/card-receipts/attachments').set('x-test-user', JSON.stringify(user)).send({ data: 'data:image/jpeg;base64,AAAA' });

  it('makes the 240px picture with the uploader, without holding up the answer', async () => {
    const { settlePending } = await import('../services/pendingWork.ts');
    const res = await upload(REP).expect(200);
    const name = String(res.body.url).split('/').pop()!;
    await settlePending();
    const thumb = files.get(`private/CardReceiptThumbs/240/${name}`);
    expect(thumb?.metadata.uploader).toBe(ids.rep);
    expect((await (await import('sharp')).default(thumb!.body).metadata()).width).toBe(240);
    // The original is untouched, and no derived file sits inside the receipt folder.
    expect([...files.keys()].filter((k) => k.startsWith('private/CardReceipts/'))).toEqual([`private/CardReceipts/${name}`]);
  });

  it('a store that refuses the write still saves the receipt', async () => {
    const { settlePending } = await import('../services/pendingWork.ts');
    puts.fail = true;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await upload(REP).expect(200);
    expect(res.body.url).toMatch(/^\/api\/card-receipts\/files\/img_/);
    await settlePending();
    expect([...files.keys()].some((k) => k.startsWith('private/CardReceiptThumbs/'))).toBe(false);
  });
});

describe('private receipt files', () => {
  const ref = `/api/card-receipts/files/${PRIV}`;
  const put = (uploader: string) => files.set(`private/CardReceipts/${PRIV}`, { body: Buffer.from('IMG'), contentType: 'image/webp', metadata: { uploader } });
  beforeEach(() => files.clear());

  it('opens for the uploader before it is saved, and for nobody else', async () => {
    put(ids.rep);
    const res = await as(REP).get(`/files/${PRIV}`).expect(200);
    expect(res.headers['content-type']).toMatch(/image\/webp/);
    expect(res.headers['cache-control']).toBe('private, max-age=3600');
    expect(res.headers.vary).toMatch(/Cookie/i);
    await as(MANAGER).get(`/files/${PRIV}`).expect(404);
    await as(NOBODY).get(`/files/${PRIV}`).expect(403);
    await as(REP).get('/files/../secret.webp').expect(404);
    await as(REP).get('/files/img_1_zz.webp').expect(404);
  });

  it('sends a small copy with ?w=, the whole file when it can’t be shrunk or the width is not sane (audit R-06)', async () => {
    const sharp = (await import('sharp')).default;
    const big = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#cccccc' } }).png().toBuffer();
    files.set(`private/CardReceipts/${PRIV}`, { body: big, contentType: 'image/png', metadata: { uploader: ids.rep } });
    const small = await as(REP).get(`/files/${PRIV}?w=240`).expect(200);
    expect(small.headers['content-type']).toMatch(/image\/jpeg/);
    expect((await sharp(small.body).metadata()).width).toBe(240);
    expect(small.body.length).toBeLessThan(big.length);
    expect(small.headers['cache-control']).toBe('private, max-age=3600');
    // A width that isn't sane, or a file that isn't a picture, goes out whole.
    expect((await as(REP).get(`/files/${PRIV}?w=99999`).expect(200)).body.length).toBe(big.length);
    put(ids.rep);
    const same = await as(REP).get(`/files/${PRIV}?w=240`).expect(200);
    expect(same.headers['content-type']).toMatch(/image\/webp/);
    expect(same.body.toString()).toBe('IMG');
    // Someone who may not see it still gets nothing, thumbnail or not.
    await as(MANAGER).get(`/files/${PRIV}?w=240`).expect(404);
  });

  describe('the small picture is made once and kept (speed plan, phase 4)', () => {
    const THUMB_KEY = `private/CardReceiptThumbs/240/${PRIV}`;
    const photo = async () => (await import('sharp')).default({ create: { width: 1200, height: 900, channels: 3, background: '#cccccc' } }).png().toBuffer();
    beforeEach(() => { puts.fail = false; puts.count = 0; });

    it('sends the stored small file without reading the whole photo, for who may see it and nobody else', async () => {
      // The original is deliberately absent: if the route went to it, this would be a 404.
      const small = Buffer.from('SMALL-JPEG');
      files.set(THUMB_KEY, { body: small, contentType: 'image/jpeg', metadata: { uploader: ids.rep } });
      const res = await as(REP).get(`/files/${PRIV}?w=240`).expect(200);
      expect(res.headers['content-type']).toMatch(/image\/jpeg/);
      expect(res.headers['cache-control']).toBe('private, max-age=3600');
      expect(res.body.toString()).toBe('SMALL-JPEG');
      await as(MANAGER).get(`/files/${PRIV}?w=240`).expect(404);   // not the uploader, not on an expense
      await as(NOBODY).get(`/files/${PRIV}?w=240`).expect(403);
      // Saved on the uploader's receipt, the same people may open it as the original: the picture follows the expense's rules.
      put(ids.rep);
      await as(REP).post('/expenses', receipt({ receiptUrl: `/api/card-receipts/files/${PRIV}` })).expect(201);
      await as(DIRECTOR).get(`/files/${PRIV}?w=240`).expect(200);
      await as({ ...DIRECTOR, permissions: [USE] }).get(`/files/${PRIV}?w=240`).expect(404);
      await as(MANAGER).get(`/files/${PRIV}?w=240`).expect(404);
      // The whole photo (no ?w=) is never replaced by the small one.
      expect((await as(REP).get(`/files/${PRIV}`).expect(200)).body.toString()).toBe('IMG');
    });

    it('a receipt with no small file yet gets it the first time it is shown, and then reads it', async () => {
      const { settlePending } = await import('../services/pendingWork.ts');
      const sharp = (await import('sharp')).default;
      const big = await photo();
      files.set(`private/CardReceipts/${PRIV}`, { body: big, contentType: 'image/png', metadata: { uploader: ids.rep } });
      const first = await as(REP).get(`/files/${PRIV}?w=240`).expect(200);
      expect((await sharp(first.body).metadata()).width).toBe(240);
      await settlePending();
      const kept = files.get(THUMB_KEY);
      expect(kept && (await sharp(kept.body).metadata()).width).toBe(240);
      expect(kept?.metadata.uploader).toBe(ids.rep);   // so an unsaved receipt still opens for its uploader only
      // The next request is the stored file: take the original away and it still answers.
      files.delete(`private/CardReceipts/${PRIV}`);
      const second = await as(REP).get(`/files/${PRIV}?w=240`).expect(200);
      expect(second.body.equals(kept!.body)).toBe(true);
      await as(MANAGER).get(`/files/${PRIV}?w=240`).expect(404);
      expect(puts.count).toBe(1);
    });

    it('a write that fails changes nothing the person sees', async () => {
      const { settlePending } = await import('../services/pendingWork.ts');
      files.set(`private/CardReceipts/${PRIV}`, { body: await photo(), contentType: 'image/png', metadata: { uploader: ids.rep } });
      puts.fail = true;
      const res = await as(REP).get(`/files/${PRIV}?w=240`).expect(200);
      expect(res.headers['content-type']).toMatch(/image\/jpeg/);
      await settlePending();
      expect(files.has(THUMB_KEY)).toBe(false);
      // Other widths are still made live and never kept.
      await as(REP).get(`/files/${PRIV}?w=120`).expect(200);
      expect(files.has(`private/CardReceiptThumbs/120/${PRIV}`)).toBe(false);
    });

    it('a PDF is never given one', async () => {
      const PDF = 'pdf_1700000000000_0123456789abcdef01234567.pdf';
      files.set(`private/CardReceipts/${PDF}`, { body: Buffer.from('%PDF-1.7'), contentType: 'application/pdf', metadata: { uploader: ids.rep } });
      const res = await as(REP).get(`/files/${PDF}?w=240`).expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect([...files.keys()].some((k) => k.startsWith('private/CardReceiptThumbs/'))).toBe(false);
    });
  });

  it('saves only a file the person uploaded, and then opens it for who may see the expense', async () => {
    put(ids.manager); // someone else's upload
    await as(REP).post('/expenses', receipt({ receiptUrl: ref })).expect(400);
    put(ids.rep);
    const saved = (await as(REP).post('/expenses', receipt({ receiptUrl: ref })).expect(201)).body.expense;
    expect(saved.receiptUrl).toBe(ref);
    await as(REP).get(`/files/${PRIV}`).expect(200);
    await as(MANAGER).get(`/files/${PRIV}`).expect(404);       // a manager of another branch
    await as(DIRECTOR).get(`/files/${PRIV}`).expect(200);      // the cardholder's branch manager, with Approve
    await as({ ...DIRECTOR, permissions: [USE] }).get(`/files/${PRIV}`).expect(404);
    await as(ACCOUNTING).get(`/files/${PRIV}`).expect(200);    // view all
    await as({ id: new mongoose.Types.ObjectId().toString(), role: 'sales_rep', permissions: [USE] }).get(`/files/${PRIV}`).expect(404);
  });
});

describe('more than one file for one payment (2026-11-30)', () => {
  // Private files, as S3 keeps them: the app's own address, the uploader in the metadata.
  const name = (n: number) => `img_17000000000${String(n).padStart(2, '0')}_0123456789abcdef01234567.webp`;
  const ref = (n: number) => `/api/card-receipts/files/${name(n)}`;
  const put = (n: number, uploader: string, sha256?: string) => files.set(`private/CardReceipts/${name(n)}`, { body: Buffer.from('IMG'), contentType: 'image/webp', metadata: { uploader, ...(sha256 ? { sha256 } : {}) } });
  beforeEach(() => files.clear());

  it('saves the other files with the first, shows them to who may see the receipt, and opens each one like the first', async () => {
    put(1, ids.rep, 'aa'.repeat(32)); put(2, ids.rep, 'bb'.repeat(32)); put(3, ids.rep);
    const body = receipt({ receiptUrl: ref(1), moreReceipts: [ref(2), ref(3)] });
    const res = await as(REP).post('/expenses', body).expect(201);
    expect(res.body.expense).toMatchObject({ receiptUrl: ref(1), moreReceipts: [ref(2), ref(3)], status: 'waiting' });
    const stored = await CardExpense.findById(body.id).lean() as Loose;
    expect(stored.receiptHash).toBe('aa'.repeat(32));
    expect(stored.moreReceipts).toEqual([{ url: ref(2), hash: 'bb'.repeat(32) }, { url: ref(3), hash: '' }]);
    // The same people open every file: the cardholder, the branch's approver, Accounting; nobody else.
    for (const n of [1, 2, 3]) {
      await as(REP).get(`/files/${name(n)}`).expect(200);
      await as(DIRECTOR).get(`/files/${name(n)}`).expect(200);
      await as(ACCOUNTING).get(`/files/${name(n)}`).expect(200);
      await as(MANAGER).get(`/files/${name(n)}`).expect(404);
    }
    // They come back in the list too.
    const list = await as(REP).get('/expenses?month=2026-10').expect(200);
    expect((list.body.expenses as Loose[]).find((e) => e.id === body.id)?.moreReceipts).toEqual([ref(2), ref(3)]);
  });

  it('refuses another person’s upload as an extra, and more than five files in all', async () => {
    put(1, ids.rep); put(2, ids.manager);
    await as(REP).post('/expenses', receipt({ receiptUrl: ref(1), moreReceipts: [ref(2)] })).expect(400);
    for (const n of [3, 4, 5, 6, 7]) put(n, ids.rep);
    const tooMany = await as(REP).post('/expenses', receipt({ receiptUrl: ref(1), moreReceipts: [ref(3), ref(4), ref(5), ref(6), ref(7)] })).expect(400);
    expect(tooMany.body.problems.receipt).toMatch(/up to 5/);
    await as(REP).post('/expenses', receipt({ receiptUrl: ref(1), moreReceipts: [ref(3), ref(4), ref(5), ref(6)] })).expect(201);
  });

  it('an edit adds, keeps and takes off files, and says so in the history; a lost receipt clears them', async () => {
    put(1, ids.rep); put(2, ids.rep); put(3, ids.rep);
    const body = receipt({ receiptUrl: ref(1) });
    await as(REP).post('/expenses', body).expect(201);
    const added = await as(REP).put(`/expenses/${body.id}`, { ...body, moreReceipts: [ref(2), ref(3)] }).expect(200);
    expect(added.body.expense.moreReceipts).toEqual([ref(2), ref(3)]);
    expect(added.body.expense.history.at(-1).changes).toMatch(/more receipt files/);
    // The list a save sends is the whole list: leaving one out takes it off.
    const removed = await as(REP).put(`/expenses/${body.id}`, { ...body, moreReceipts: [ref(3)] }).expect(200);
    expect(removed.body.expense.moreReceipts).toEqual([ref(3)]);
    const lost = await as(REP).put(`/expenses/${body.id}`, { ...body, receiptUrl: '', moreReceipts: [ref(3)], lostReason: 'The printer jammed at the pump' }).expect(200);
    expect(lost.body.expense).toMatchObject({ receiptUrl: '', moreReceipts: [] });
  });

  it('Accounting editing someone’s receipt keeps the files they did not upload', async () => {
    put(1, ids.rep); put(2, ids.rep);
    const body = receipt({ receiptUrl: ref(1), moreReceipts: [ref(2)] });
    await as(REP).post('/expenses', body).expect(201);
    const editor = { ...ACCOUNTING, permissions: [...ACCOUNTING.permissions, 'edit_any_card_receipt'] };
    const res = await as(editor).put(`/expenses/${body.id}`, { ...body, note: 'Checked against the invoice' }).expect(200);
    expect(res.body.expense).toMatchObject({ receiptUrl: ref(1), moreReceipts: [ref(2)], note: 'Checked against the invoice' });
  });
});

describe('view branch', () => {
  it('shows the people who work at the caller’s branches, not everyone', async () => {
    await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(ids.rep) }, { $set: { location: 'Seattle', assignedLocations: ['Seattle'] } });
    await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(ids.director) }, { $set: { location: 'Seattle', assignedLocations: ['Seattle'] } });
    await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(ids.manager) }, { $set: { location: 'Kent', assignedLocations: ['Kent'] } });
    await as(REP).post('/expenses', receipt()).expect(201);
    await as(MANAGER).post('/expenses', receipt({ merchant: 'Shell' })).expect(201);
    const branch = { id: ids.director, role: 'director', permissions: [...switchesFor('director'), 'view_branch_card_receipts'], assignedLocations: ['Seattle'] };
    const res = await as(branch).get('/expenses?scope=all&month=2026-10').expect(200);
    expect(res.body.expenses.map((e: Loose) => e.holderName)).toEqual(['Maruthi Ponugupati']);
    await as({ ...branch, permissions: [] }).get('/expenses?scope=all&month=2026-10').expect(403);
    const all = await as({ ...branch, permissions: ['view_all_card_receipts'] }).get('/expenses?scope=all&month=2026-10').expect(200);
    expect(all.body.expenses).toHaveLength(2);
  });
});

describe('voiding', () => {
  it('is the cardholder’s, with a reason, until it’s approved', async () => {
    const body = receipt();
    await as(REP).post('/expenses', body).expect(201);
    await as(REP).post(`/expenses/${body.id}/void`, { reason: '' }).expect(400);
    await as(MANAGER).post(`/expenses/${body.id}/void`, { reason: 'x' }).expect(404);
    const voided = await as(REP).post(`/expenses/${body.id}/void`, { reason: 'Uploaded to the wrong card' }).expect(200);
    expect(voided.body.expense.voided.reason).toBe('Uploaded to the wrong card');
    await as(REP).post('/expenses', receipt()).expect(201);
  });
});


describe('sub-categories', () => {
  const types = (c: Loose) => (c.subcategories as Loose[]).map((s) => [s.name, s.label, s.active, s.isDefault]);
  const makeGas = () => as(ACCOUNTING).post('/categories', { label: 'Gas', subcategories: [{ label: 'Car' }, { label: 'Truck' }, { label: 'Van' }, { label: 'Forklift' }] }).expect(201);

  it('adds a category with types, and leaves them when it is only hidden or shown', async () => {
    const added = await makeGas();
    expect(types(added.body.category)).toEqual([['car', 'Car', true, true], ['truck', 'Truck', true, false], ['van', 'Van', true, false], ['forklift', 'Forklift', true, false]]);
    await as(REP).put(`/categories/${added.body.category._id}`, { label: 'Gas' }).expect(403);
    // Hiding the whole category sends no types: they stay.
    const hidden = await as(ACCOUNTING).put(`/categories/${added.body.category._id}`, { label: 'Gas', active: false }).expect(200);
    expect(types(hidden.body.category)).toHaveLength(4);
    await as(ACCOUNTING).put(`/categories/${added.body.category._id}`, { label: 'Gas', active: true }).expect(200);
    // Rename one, hide one, add one: the stored names stay, the new one gets its own.
    const edited = await as(ACCOUNTING).put(`/categories/${added.body.category._id}`, {
      label: 'Gas', subcategories: [{ name: 'car', label: 'Car', isDefault: true }, { name: 'truck', label: 'Box truck' }, { name: 'van', label: 'Van', active: false }, { name: 'forklift', label: 'Forklift' }, { label: 'Rental truck' }]
    }).expect(200);
    expect(types(edited.body.category)).toEqual([['car', 'Car', true, true], ['truck', 'Box truck', true, false], ['van', 'Van', false, false], ['forklift', 'Forklift', true, false], ['rental_truck', 'Rental truck', true, false]]);
    await as(ACCOUNTING).put(`/categories/${added.body.category._id}`, { label: 'Gas', subcategories: [{ label: 'Car' }, { label: 'car' }] }).expect(400);
  });

  it('saves the type with the receipt, asks for it before approval, and refuses one the category does not have', async () => {
    const gas = await makeGas();
    await as(ACCOUNTING).put(`/categories/${gas.body.category._id}`, {
      label: 'Gas', subcategories: [{ name: 'car', label: 'Car', isDefault: true }, { name: 'truck', label: 'Truck' }, { name: 'van', label: 'Van', active: false }]
    }).expect(200);
    const noType = await as(REP).post('/expenses', receipt({ category: 'gas', total: '40.00' })).expect(400);
    expect(noType.body.problems.subcategory).toBeTruthy();
    const sent = await as(REP).post('/expenses', receipt({ category: 'gas', subcategory: 'truck', total: '41.00' })).expect(201);
    expect(sent.body.expense).toMatchObject({ status: 'waiting', category: 'gas', subcategory: 'truck' });
    await as(REP).post('/expenses', receipt({ category: 'gas', subcategory: 'boat', total: '42.00' })).expect(400);
    // Changing the type later is an ordinary edit.
    const done = await as(REP).put(`/expenses/${sent.body.expense.id}`, receipt({ category: 'gas', subcategory: 'car', total: '41.00' })).expect(200);
    expect(done.body.expense).toMatchObject({ status: 'waiting', subcategory: 'car' });
    expect(done.body.expense.history.at(-1).changes).toMatch(/type/);
    // A hidden type can't start a new receipt.
    await as(REP).post('/expenses', receipt({ category: 'gas', subcategory: 'van', total: '43.00' })).expect(400);
  });

  it('Customer Lunch asks for the customer only, and a moved category clears the type', async () => {
    const gas = await makeGas();
    const food = await as(ACCOUNTING).post('/categories', { label: 'Food', subcategories: [{ label: 'Travel Lunch' }, { label: 'Customer Lunch', fields: { customer: true } }, { label: 'Office Team Lunch' }] }).expect(201);
    const lunch = await as(REP).post('/expenses', receipt({ category: 'food', subcategory: 'customer_lunch', total: '44.00' })).expect(400);
    expect(lunch.body.problems.customer).toBeTruthy();
    const team = await as(REP).post('/expenses', receipt({ category: 'food', subcategory: 'office_team_lunch', total: '45.00' })).expect(201);
    expect(team.body.expense.status).toBe('waiting');
    await as(ACCOUNTING).del(`/categories/${food.body.category._id}`, { replaceWith: gas.body.category._id }).expect(200);
    const moved = await CardExpense.findById(team.body.expense.id).lean();
    expect(moved).toMatchObject({ category: 'gas', subcategory: '' });
  });
});

// Edit any receipt, void any receipt and Delete receipts (2026-11-24).
describe('Accounting edits and voids any receipt; admins delete', () => {
  const EDITOR = { ...ACCOUNTING, permissions: [...ACCOUNTING.permissions, 'edit_any_card_receipt', 'void_any_card_receipt'] };
  const DELETER = { ...ADMIN1, permissions: [USE, 'delete_card_receipts'] };
  const approve = (who: Loose, id: string) => as(who).post(`/expenses/${id}/approve`, { comment: '' });

  it('lets Edit any receipt change someone else’s approved receipt without taking its approvals back', async () => {
    const body = receipt();
    await as(REP).post('/expenses', body).expect(201);
    await approve(ACCOUNTING, body.id).expect(200);
    // Managing cards reaches only a draft or sent-back receipt of someone else; a plain cardholder has nothing there.
    await as(ACCOUNTING).put(`/expenses/${body.id}`, { ...body, note: 'x' }).expect(409);
    await as(MANAGER).put(`/expenses/${body.id}`, { ...body, note: 'x' }).expect(404);
    await as(REP).put(`/expenses/${body.id}`, { ...body, note: 'x' }).expect(409);
    const saved = await as(EDITOR).put(`/expenses/${body.id}`, { ...body, note: 'Kent lunch with the crew' }).expect(200);
    expect(saved.body.expense).toMatchObject({ status: 'approved', note: 'Kent lunch with the crew' });
    expect(saved.body.expense.approval).not.toBeNull();
    expect(saved.body.expense.history.at(-1)).toMatchObject({ action: 'edited', by: 'Ann Count' });
    expect(saved.body.expense.history.at(-1).changes).toMatch(/on behalf of Maruthi/);
  });

  it('puts an approved receipt back to waiting when Edit any raises its total to $150 or more, and leaves a small change alone', async () => {
    const body = receipt({ total: '40.00' });
    await as(REP).post('/expenses', body).expect(201);
    await approve(ACCOUNTING, body.id).expect(200);
    // Still under $150: approved stays approved.
    const small = await as(EDITOR).put(`/expenses/${body.id}`, { ...body, total: '120.00' }).expect(200);
    expect(small.body.expense.status).toBe('approved');
    // $150 or more with no second approval ever given: it waits for it, and Accounting's approval is kept.
    const raised = await as(EDITOR).put(`/expenses/${body.id}`, { ...body, total: '800.00' }).expect(200);
    expect(raised.body.expense).toMatchObject({ status: 'waiting', cents: 80000 });
    expect(raised.body.expense.approval).not.toBeNull();
    expect(raised.body.expense.secondApproval).toBeNull();
    expect(raised.body.expense.history.at(-1).changes).toMatch(/waiting for the second approval at the new total/);
    // Changing the total again while it waits leaves it waiting, and no approval is taken back.
    const again = await as(EDITOR).put(`/expenses/${body.id}`, { ...body, total: '900.00' }).expect(200);
    expect(again.body.expense.status).toBe('waiting');
  });

  it('approves a waiting receipt that has Accounting’s approval once Edit any lowers its total under $150 (nobody is left to approve it)', async () => {
    const body = receipt({ total: '200.00', tax: '' });
    await as(REP).post('/expenses', body).expect(201);
    const first = await approve(ACCOUNTING, body.id).expect(200);
    expect(first.body.expense).toMatchObject({ status: 'waiting', needsSecond: true });
    const lowered = await as(EDITOR).put(`/expenses/${body.id}`, { ...body, total: '100.00', tax: '' }).expect(200);
    expect(lowered.body.expense).toMatchObject({ status: 'approved', cents: 10000 });
    expect(lowered.body.expense.history.at(-1).changes).toMatch(/approved at the new total/);
    // Still $150 or more: the second approval is still wanted, so it keeps waiting.
    const other = receipt({ total: '300.00', tax: '' });
    await as(REP).post('/expenses', other).expect(201);
    await approve(ACCOUNTING, other.id).expect(200);
    const still = await as(EDITOR).put(`/expenses/${other.id}`, { ...other, total: '250.00', tax: '' }).expect(200);
    expect(still.body.expense.status).toBe('waiting');
    // Nothing has been approved yet: a lower total doesn't approve anything.
    const fresh = receipt({ total: '200.00', tax: '' });
    await as(REP).post('/expenses', fresh).expect(201);
    const none = await as(EDITOR).put(`/expenses/${fresh.id}`, { ...fresh, total: '90.00', tax: '' }).expect(200);
    expect(none.body.expense.status).toBe('waiting');
  });

  it('keeps a waiting receipt waiting, finishes someone’s old draft the usual way, and never touches a voided one', async () => {
    // A draft left from before drafts were removed (nothing can make a new one now).
    const draft = receipt({ category: '', receiptUrl: '', total: '20.00' });
    const holderCard = await CompanyCard.findOne({ userId: ids.rep }).lean();
    await CardExpense.create({ _id: draft.id, userId: ids.rep, holderName: 'Maruthi Ponugupati', cardId: String(holderCard!._id), cardLabel: holderCard!.label, location: 'Kent',
      date: '2026-10-03', month: '2026-10', merchant: "McDonald's, Kent", cents: 2000, status: 'draft', history: [{ at: new Date(), by: 'Maruthi Ponugupati', action: 'added', changes: '' }] });
    const finished = await as(EDITOR).put(`/expenses/${draft.id}`, { ...receipt({ id: draft.id, total: '20.00' }), note: 'fixed' }).expect(200);
    expect(finished.body.expense.status).toBe('waiting');
    const body = receipt({ total: '31.00' });
    await as(REP).post('/expenses', body).expect(201);
    await as(EDITOR).post(`/expenses/${body.id}/void`, { reason: 'Uploaded twice' }).expect(200);
    await as(EDITOR).put(`/expenses/${body.id}`, { ...body, note: 'late' }).expect(409);
  });

  it('lets Void any receipt void an approved receipt of someone else, with a reason, but not a bank charge', async () => {
    const body = receipt();
    await as(REP).post('/expenses', body).expect(201);
    await approve(ACCOUNTING, body.id).expect(200);
    await as(REP).post(`/expenses/${body.id}/void`, { reason: 'mine' }).expect(409);
    await as(ACCOUNTING).post(`/expenses/${body.id}/void`, { reason: 'x' }).expect(404);
    await as(EDITOR).post(`/expenses/${body.id}/void`, { reason: '' }).expect(400);
    matched.add(body.id);
    await as(EDITOR).post(`/expenses/${body.id}/void`, { reason: 'Duplicate' }).expect(409);
    matched.delete(body.id);
    const voided = await as(EDITOR).post(`/expenses/${body.id}/void`, { reason: 'Duplicate of the Home Depot one' }).expect(200);
    expect(voided.body.expense.voided).toMatchObject({ reason: 'Duplicate of the Home Depot one', by: 'Ann Count' });
  });

  it('deletes only with the switch and a reason, keeps a copy, and refuses a bank charge', async () => {
    const body = receipt();
    await as(REP).post('/expenses', body).expect(201);
    await as(EDITOR).del(`/expenses/${body.id}`, { reason: 'Test receipt' }).expect(403);
    await as(DELETER).del(`/expenses/${body.id}`, { reason: 'no' }).expect(400);
    matched.add(body.id);
    await as(DELETER).del(`/expenses/${body.id}`, { reason: 'Test receipt, uploaded by mistake' }).expect(409);
    matched.delete(body.id);
    await as(DELETER).del(`/expenses/${body.id}`, { reason: 'Test receipt, uploaded by mistake' }).expect(200);
    expect(await CardExpense.findById(body.id)).toBeNull();
    const kept = await mongoose.connection.collection('cardexpensedeletions').findOne({ expenseId: body.id });
    expect(kept).toMatchObject({ deletedBy: 'Ada Min', reason: 'Test receipt, uploaded by mistake' });
    expect((kept as Loose).expense.merchant).toBe("McDonald's, Kent");
    await as(DELETER).del(`/expenses/${body.id}`, { reason: 'Test receipt, uploaded by mistake' }).expect(404);
  });
});

// Review of 2026-11-30: nine findings, each pinned here (the statement-matching one is in cardStatements' own test).
describe('review fixes, 2026-11-30', () => {
  it('the holder can’t void a receipt Accounting approved while it waits for the second approval; Void any can', async () => {
    const big = receipt({ total: '200.00' });
    await as(REP).post('/expenses', big).expect(201);
    await as(ACCOUNTING).post(`/expenses/${big.id}/approve`, { comment: '' }).expect(200);
    expect(((await CardExpense.findById(big.id).lean()) as Loose).status).toBe('waiting');
    const refused = await as(REP).post(`/expenses/${big.id}/void`, { reason: 'Changed my mind' }).expect(409);
    expect(refused.body.message).toMatch(/approved/i);
    expect(((await CardExpense.findById(big.id).lean()) as Loose).voidedAt).toBeFalsy();
    const VOIDER = { ...ACCOUNTING, permissions: [...ACCOUNTING.permissions, 'void_any_card_receipt'] };
    await as(VOIDER).post(`/expenses/${big.id}/void`, { reason: 'Duplicate' }).expect(200);
  });

  it('a void or an edit made on an older copy is refused, and the newer change stays', async () => {
    const first = receipt({ total: '10.00' });
    await as(REP).post('/expenses', first).expect(201);
    const opened = ((await CardExpense.findById(first.id).lean()) as Loose).updatedAt.toISOString();
    // Another tab saves $20 first.
    await as(REP).put(`/expenses/${first.id}`, { ...first, total: '20.00', expectedUpdatedAt: opened }).expect(200);
    // The form that was opened before still says $10 and sends the version it opened.
    const stale = await as(REP).put(`/expenses/${first.id}`, { ...first, total: '10.00', expectedUpdatedAt: opened }).expect(409);
    expect(stale.body.changed).toBe(true);
    expect(((await CardExpense.findById(first.id).lean()) as Loose).cents).toBe(2000);
    await as(REP).post(`/expenses/${first.id}/void`, { reason: 'Old screen', expectedUpdatedAt: opened }).expect(409);
    expect(((await CardExpense.findById(first.id).lean()) as Loose).voidedAt).toBeFalsy();
    // An older app sends no version: the server's own read stands, as before.
    await as(REP).put(`/expenses/${first.id}`, { ...first, total: '21.00' }).expect(200);
  });

  describe('a category that asks for more than a waiting receipt has', () => {
    it('can’t be deleted into, and approval checks again when the category was edited', async () => {
      const fuelReceipt = receipt({ category: 'fuel', total: '40.00' });
      await as(REP).post('/expenses', fuelReceipt).expect(201);
      const cats = (await as(ACCOUNTING).get('/categories')).body.categories;
      const fuel = cats.find((c: Loose) => c.name === 'fuel');
      const lunch = cats.find((c: Loose) => c.name === 'customer_lunch');
      // Deleting Fuel into Customer Lunch (asks for a customer): the waiting receipt would fail it, so Fuel is hidden, not deleted.
      const out = await as(ACCOUNTING).del(`/categories/${fuel._id}`, { replaceWith: lunch._id }).expect(200);
      expect(out.body).toMatchObject({ deleted: false, hidden: true, kept: 1 });
      expect(((await CardExpense.findById(fuelReceipt.id).lean()) as Loose).category).toBe('fuel');
      // A category edited to ask for a customer after the receipt was sent: approving it says what is missing.
      await as(ACCOUNTING).put(`/categories/${fuel._id}`, { label: 'Fuel', active: true, fields: { customer: true } }).expect(200);
      const blocked = await as(ACCOUNTING).post(`/expenses/${fuelReceipt.id}/approve`, { comment: '' }).expect(400);
      expect(blocked.body).toMatchObject({ incomplete: true, problems: { customer: expect.any(String) } });
      expect(((await CardExpense.findById(fuelReceipt.id).lean()) as Loose).status).toBe('waiting');
    });
  });

  describe('a private receipt file', () => {
    const ref = `/api/card-receipts/files/${PRIV}`;
    const ADDER = { ...ACCOUNTING, permissions: [USE, 'add_receipts_for_others'] };
    beforeEach(async () => {
      files.clear();
      files.set(`private/CardReceipts/${PRIV}`, { body: Buffer.from('IMG'), contentType: 'image/webp', metadata: { uploader: ids.acct } });
      await CompanyCard.create({ userId: ids.director, label: 'DEER11111', lastDigits: '11111' });
    });

    it('can’t be put on a second cardholder’s receipt, so the first holder keeps opening it', async () => {
      await as(ADDER).post('/expenses', receipt({ receiptUrl: ref, onBehalfOf: ids.rep })).expect(201);
      await as(REP).get(`/files/${PRIV}`).expect(200);
      const second = await as(ADDER).post('/expenses', receipt({ receiptUrl: ref, total: '31.00', onBehalfOf: ids.director })).expect(400);
      expect(second.body.problems.receipt).toMatch(/again/i);
      await as(REP).get(`/files/${PRIV}`).expect(200);
    });

    it('opens for any holder of it, not only the newest (data saved before the rule)', async () => {
      await as(ADDER).post('/expenses', receipt({ receiptUrl: ref, onBehalfOf: ids.rep })).expect(201);
      // Written straight in, as an older save could have left it: the same file on a newer receipt of someone else.
      await CardExpense.create({ userId: ids.director, cardId: ((await CompanyCard.findOne({ userId: ids.director }).lean()) as Loose)._id, cardLabel: 'DEER11111', date: '2026-10-04', month: '2026-10', cents: 3100, merchant: 'Other', category: 'fuel', receiptUrl: ref, status: 'waiting' });
      await as(REP).get(`/files/${PRIV}`).expect(200);
      await as(DIRECTOR).get(`/files/${PRIV}`).expect(200);
      await as(MANAGER).get(`/files/${PRIV}`).expect(404);
    });
  });

  it('someone who may only add for others can upload a receipt photo', async () => {
    const ONLY_OTHERS = { ...ACCOUNTING, permissions: ['add_receipts_for_others'] };
    await as(ONLY_OTHERS).post('/attachments', { data: 'data:image/jpeg;base64,AAAA' }).expect(200);
    await as(NOBODY).post('/attachments', { data: 'data:image/jpeg;base64,AAAA' }).expect(403);
  });

  it('a month’s export says when it was cut short, and reads far past the screen’s list size', async () => {
    const { EXPENSE_EXPORT_CAP, EXPENSE_LIST_CAP } = await import('../db/cardReceipts/types.ts');
    expect(EXPENSE_EXPORT_CAP).toBeGreaterThan(EXPENSE_LIST_CAP * 5);
    const EXPORTER = { ...ACCOUNTING, permissions: [...ACCOUNTING.permissions, 'export_card_receipts'] };
    await as(REP).post('/expenses', receipt()).expect(201);
    const res = await as(EXPORTER).get('/expenses/export?month=2026-10').expect(200);
    expect(res.body.expenses).toHaveLength(1);
    expect(res.body.truncated).toBeUndefined();
  });
});


describe('No receipt needed (Accounting\'s decision, the mark_no_receipt switch)', () => {
  const MARKER = { ...ACCOUNTING, permissions: [...ACCOUNTING.permissions, 'mark_no_receipt'] };
  const q = (u: Loose) => as(u);
  const charge = async (over: Loose = {}) => {
    const card = await CompanyCard.findOne({ userId: ids.rep }).lean();
    const row = await CardExpense.create({ userId: ids.rep, holderName: 'Maruthi Ponugupati', cardId: String(card!._id), cardLabel: 'MARU92069', location: 'Seattle', date: '2026-11-03', month: '2026-11',
      merchant: 'ADOBE SYSTEMS', cents: 5999, status: 'missing', history: [{ at: new Date(), by: 'Amex check', action: 'added', changes: 'Missing receipt: Amex charge R1 (statement day 11-03-2026)' }], ...over });
    return String(row._id);
  };
  const body = (over: Loose = {}) => ({ reason: 'recurring_subscription', detail: '', category: 'fuel', ...over });
  beforeEach(() => { reasonStore.rows.length = 0; });

  it('is for people holding the switch only, and never for the cardholder', async () => {
    const id = await charge();
    await q(ACCOUNTING).post(`/expenses/${id}/no-receipt`, body()).expect(403);
    await q(REP).post(`/expenses/${id}/no-receipt`, body()).expect(403);
    // Someone with the switch who is the cardholder doesn't decide their own.
    await q({ ...REP, permissions: [USE, 'mark_no_receipt'] }).post(`/expenses/${id}/no-receipt`, body()).expect(403);
    // The list tells each viewer whether they may.
    const seen = (u: Loose) => q(u).get('/expenses?scope=all&month=2026-11').then((r) => r.body.expenses?.find((e: Loose) => e.id === id)?.actions);
    expect((await seen(MARKER))?.markNoReceipt).toBe(true);
    expect((await seen(ACCOUNTING))?.markNoReceipt).toBe(false);
  });

  it('marks a Missing receipt row: waiting, with the reason, the category and a history line', async () => {
    const id = await charge();
    const res = await q(MARKER).post(`/expenses/${id}/no-receipt`, body()).expect(200);
    expect(res.body.expense).toMatchObject({ status: 'waiting', category: 'fuel', receiptUrl: '', noReceipt: { reason: 'recurring_subscription', label: 'Recurring subscription', byName: 'Ann Count' } });
    expect(res.body.expense.history.at(-1).changes).toMatch(/Marked no receipt needed · Recurring subscription/);
    // Nothing asks for a file any more, and a second mark is refused.
    await q(MARKER).post(`/expenses/${id}/no-receipt`, body()).expect(409);
  });

  it('asks for a reason from the list, details when the reason asks, and the category', async () => {
    const id = await charge();
    expect((await q(MARKER).post(`/expenses/${id}/no-receipt`, body({ reason: 'nope' })).expect(400)).body.problems.reason).toBeTruthy();
    expect((await q(MARKER).post(`/expenses/${id}/no-receipt`, body({ reason: 'other' })).expect(400)).body.problems.detail).toMatch(/at least 5/);
    expect((await q(MARKER).post(`/expenses/${id}/no-receipt`, body({ category: '' })).expect(400)).body.problems.category).toBeTruthy();
    // A category that asks for a customer asks for it here too.
    expect((await q(MARKER).post(`/expenses/${id}/no-receipt`, body({ category: 'customer_lunch' })).expect(400)).body.problems.customer).toBeTruthy();
    const ok = await q(MARKER).post(`/expenses/${id}/no-receipt`, body({ reason: 'other', detail: 'Gate opener rent' })).expect(200);
    expect(ok.body.expense.noReceipt).toMatchObject({ reason: 'other', detail: 'Gate opener rent' });
  });

  it('is approved like any receipt, by the person who marked it too; $150 and up still needs the second', async () => {
    const id = await charge();
    await q(MARKER).post(`/expenses/${id}/no-receipt`, body()).expect(200);
    expect((await q(MARKER).post(`/expenses/${id}/approve`).expect(200)).body.expense.status).toBe('approved');
    const big = await charge({ cents: 40000 });
    await q(MARKER).post(`/expenses/${big}/no-receipt`, body()).expect(200);
    const first = await q(MARKER).post(`/expenses/${big}/approve`).expect(200);
    expect(first.body.expense.status).toBe('waiting');
    expect((await q(DIRECTOR).post(`/expenses/${big}/approve`).expect(200)).body.expense.status).toBe('approved');
  });

  it('cannot be marked once it has a file; a waiting row with an earlier approval is marked and its approvals start again', async () => {
    const withFile = receipt();
    await as(REP).post('/expenses', withFile).expect(201);
    await q(MARKER).post(`/expenses/${withFile.id}/no-receipt`, body()).expect(409);
    const id = await charge({ status: 'waiting', approval: { by: ids.acct, byName: 'Ann Count', at: new Date(), comment: '' } });
    await q(MARKER).post(`/expenses/${id}/no-receipt`, body()).expect(200);
  });

  it('takes the mark back while nobody has approved it; a charge from the statement is Missing again', async () => {
    const id = await charge();
    await q(MARKER).post(`/expenses/${id}/no-receipt`, body()).expect(200);
    const back = await q(MARKER).post(`/expenses/${id}/no-receipt/undo`).expect(200);
    expect(back.body.expense).toMatchObject({ status: 'missing', noReceipt: null });
    await q(MARKER).post(`/expenses/${id}/no-receipt/undo`).expect(409);
    await q(MARKER).post(`/expenses/${id}/no-receipt`, body()).expect(200);
    await q(MARKER).post(`/expenses/${id}/approve`).expect(200);
    await q(MARKER).post(`/expenses/${id}/no-receipt/undo`).expect(409);
  });

  it('keeps the reasons list editable: add, rename, hide (hidden ones are refused), reorder', async () => {
    const list = (await q(MARKER).get('/no-receipt-reasons').expect(200)).body.reasons;
    expect(list.map((r: Loose) => r.label)).toEqual(['Recurring subscription', 'Auto-pay / bank draft', 'Bank or card fee', 'Other']);
    await q(REP).get('/no-receipt-reasons').expect(403);
    await q(MARKER).post('/no-receipt-reasons', { label: 'Gate opener rent' }).expect(201);
    await q(MARKER).post('/no-receipt-reasons', { label: 'gate opener rent' }).expect(400);
    const renamed = await q(MARKER).put(`/no-receipt-reasons/${list[0].id}`, { label: 'Monthly subscription' }).expect(200);
    expect(renamed.body.reason).toMatchObject({ name: 'recurring_subscription', label: 'Monthly subscription' });
    await q(MARKER).put(`/no-receipt-reasons/${list[1].id}`, { active: false }).expect(200);
    const id = await charge();
    expect((await q(MARKER).post(`/expenses/${id}/no-receipt`, body({ reason: 'auto_pay_bank_draft' })).expect(400)).body.problems.reason).toBeTruthy();
    const now = (await q(MARKER).get('/no-receipt-reasons').expect(200)).body.reasons;
    const reordered = await q(MARKER).patch('/no-receipt-reasons/reorder', { ids: [...now].reverse().map((r: Loose) => r.id) }).expect(200);
    expect(reordered.body.reasons[0].label).toBe('Gate opener rent');
    await q(MARKER).patch('/no-receipt-reasons/reorder', { ids: [now[0].id] }).expect(400);
  });
});

// A day typed or picked is at most a year back; a receipt's own old day is never refused (2026-12-18).
describe('how far back a receipt’s day may go', () => {
  it('refuses a new receipt dated over a year back, and says which field', async () => {
    const res = await as(REP).post('/expenses', receipt({ date: '2016-10-03' })).expect(400);
    expect(res.body.problems).toEqual({ date: 'That day is over a year ago. Check the year' });
    await as(REP).post('/expenses', receipt({ date: '0026-10-03' })).expect(400);
    await as(REP).post('/expenses', receipt({ date: '2026-10-03' })).expect(201);
  });

  it('lets an old saved receipt be edited with its day untouched, but not moved to another old day', async () => {
    const body = receipt();
    await as(REP).post('/expenses', body).expect(201);
    await CardExpense.collection.updateOne({ _id: new mongoose.Types.ObjectId(body.id) }, { $set: { date: '2024-03-02', month: '2024-03' } });
    const kept = await as(REP).put(`/expenses/${body.id}`, { ...body, date: '2024-03-02', note: 'Still the same day' }).expect(200);
    expect(kept.body.expense).toMatchObject({ date: '2024-03-02', note: 'Still the same day' });
    const moved = await as(REP).put(`/expenses/${body.id}`, { ...body, date: '2024-03-03' }).expect(400);
    expect(moved.body.problems.date).toBe('That day is over a year ago. Check the year');
    await as(REP).put(`/expenses/${body.id}`, { ...body, date: '2026-10-03' }).expect(200);
  });
});

// The merge route's 409 about a receipt's state is only for people who may change that receipt (2026-12-18).
describe('merge does not confirm a receipt to someone who may not touch it', () => {
  const STRANGER = { id: newId(), displayName: 'Sam Stranger', role: 'sales_rep', location: 'Seattle', permissions: [USE] };
  const EDITOR = { ...ACCOUNTING, permissions: [...ACCOUNTING.permissions, 'edit_any_card_receipt'] };

  it('answers a stranger 404 — the same as a missing id — for an approved, a voided and a waiting receipt alike', async () => {
    const approved = receipt({ total: '30.00' });
    const voided = receipt({ total: '31.00' });
    const waiting = receipt({ total: '32.00' });
    for (const b of [approved, voided, waiting]) await as(REP).post('/expenses', b).expect(201);
    await as(ACCOUNTING).post(`/expenses/${approved.id}/approve`, { comment: '' }).expect(200);
    await as(REP).post(`/expenses/${voided.id}/void`, { reason: 'Saved twice' }).expect(200);
    const missing = await as(STRANGER).post(`/expenses/${newId()}/merge`, receipt()).expect(404);
    for (const b of [approved, voided, waiting]) {
      const res = await as(STRANGER).post(`/expenses/${b.id}/merge`, receipt({ total: '5.00' })).expect(404);
      expect(res.body).toEqual(missing.body);
    }
    // Someone with Manage cards may touch another person's receipt, so they are told its state; and the holder and Edit any as before.
    await as(REP).post(`/expenses/${approved.id}/merge`, receipt()).expect(409);
    await as(EDITOR).post(`/expenses/${approved.id}/merge`, receipt()).expect(409);
    await as(ACCOUNTING).post(`/expenses/${approved.id}/merge`, receipt()).expect(409);
  });
});

// An Admin's own receipt on the WRITE routes (2026-12-18): the same rule as reading it — Accounting, Admins and that Admin only.
describe('writes to an Admin’s own receipt', () => {
  const save = async (u: Loose, over: Loose = {}) => (await as(u).post('/expenses', receipt(over)).expect(201)).body.expense as Loose;
  // A director who was given every switch a write route looks at: they still can't see it, so nothing about it is theirs to change.
  const POWER = { ...DIRECTOR, permissions: [...DIRECTOR.permissions, 'view_all_card_receipts', 'edit_any_card_receipt', 'void_any_card_receipt', 'delete_card_receipts', 'mark_no_receipt'] };
  const ACCT_ALL = { ...ACCOUNTING, permissions: [...ACCOUNTING.permissions, 'edit_any_card_receipt', 'void_any_card_receipt', 'delete_card_receipts'] };

  it('answers 404 — the same as an id that isn’t there — to every write by someone who may not see it, and leaves it untouched', async () => {
    await CompanyCard.create({ userId: ids.admin1, label: 'ADAM11111', lastDigits: '11111' });
    const theirs = await save(ADMIN1, { merchant: 'Costco', total: '412.00', category: 'office_supplies' });
    const gone = newId();
    const tries: [string, (id: string) => Promise<{ status: number; body: Loose }>][] = [
      ['edit', (id) => as(POWER).put(`/expenses/${id}`, { ...receipt({ id }), note: 'x' })],
      ['merge', (id) => as(POWER).post(`/expenses/${id}/merge`, receipt({ id }))],
      ['approve', (id) => as(POWER).post(`/expenses/${id}/approve`, { comment: '' })],
      ['send back', (id) => as(POWER).post(`/expenses/${id}/send-back`, { comment: 'no' })],
      ['ask', (id) => as(POWER).post(`/expenses/${id}/ask`, { to: ids.acct, question: 'What was this?' })],
      ['reopen', (id) => as(POWER).post(`/expenses/${id}/reopen`, { reason: 'check it again' })],
      ['no receipt', (id) => as(POWER).post(`/expenses/${id}/no-receipt`, { reason: 'x' })],
      ['void', (id) => as(POWER).post(`/expenses/${id}/void`, { reason: 'Not mine to void' })],
      ['delete', (id) => as(POWER).del(`/expenses/${id}`, { reason: 'Not mine to delete' })],
      ['charge change', (id) => as(POWER).post(`/expenses/${id}/charge-change/accept`, {})]
    ];
    for (const [what, go] of tries) {
      const real = await go(theirs.id);
      const missing = await go(gone);
      expect([what, real.status]).toEqual([what, 404]);
      expect([what, real.body]).toEqual([what, missing.body]);
    }
    const kept = await CardExpense.findById(theirs.id).lean() as Loose;
    expect(kept).toMatchObject({ status: 'waiting', merchant: 'Costco' });
    expect(kept.voidedAt ?? null).toBeNull();
    // It is not hidden from the people it is meant for.
    await as(ACCT_ALL).put(`/expenses/${theirs.id}`, { ...receipt({ id: theirs.id, merchant: 'Costco', total: '412.00', category: 'office_supplies' }), note: 'checked' }).expect(200);
    await as(ACCT_ALL).post(`/expenses/${theirs.id}/void`, { reason: 'Uploaded twice' }).expect(200);
  });

  it('does not say what state it is in: an approved Admin receipt answers 404, not "someone has approved it"', async () => {
    await CompanyCard.create({ userId: ids.admin1, label: 'ADAM11111', lastDigits: '11111' });
    const theirs = await save(ADMIN1, { merchant: 'Costco', total: '412.00', category: 'office_supplies' });
    await as(ACCOUNTING).post(`/expenses/${theirs.id}/approve`, { comment: '' }).expect(200);
    await as(POWER).put(`/expenses/${theirs.id}`, { ...receipt({ id: theirs.id }), note: 'x' }).expect(404);
    await as(POWER).post(`/expenses/${theirs.id}/void`, { reason: 'Not mine to void' }).expect(404);
  });
});

describe('one receipt by id — what a push or an email link opens (2026-12-17)', () => {
  const save = async (u: Loose, over: Loose = {}) => (await as(u).post('/expenses', receipt(over)).expect(201)).body.expense as Loose;

  it('opens the cardholder’s own receipt whatever month it is from, with what they may do to it', async () => {
    const mine = await save(REP, { date: '2026-03-04' });
    const res = await as(REP).get(`/expenses/${mine.id}`).expect(200);
    expect(res.body.expense).toMatchObject({ id: mine.id, merchant: "McDonald's, Kent", date: '2026-03-04', mine: true });
    expect(res.body.expense.actions).toBeTruthy();
  });

  it('opens for the people who may see the receipt, and answers everyone else exactly as it does for an id that does not exist', async () => {
    const mine = await save(REP);
    await as(ACCOUNTING).get(`/expenses/${mine.id}`).expect(200);                 // View all
    await as(DIRECTOR).get(`/expenses/${mine.id}`).expect(200);                   // the cardholder's branch manager, with Approve
    await as(MANAGER).get(`/expenses/${mine.id}`).expect(404);                    // a manager of another branch
    const stranger = { id: newId(), role: 'sales_rep', permissions: [USE] };
    const noAccess = await as(stranger).get(`/expenses/${mine.id}`).expect(404);
    const missing = await as(stranger).get(`/expenses/${newId()}`).expect(404);
    expect(noAccess.body).toEqual(missing.body);
    await as(NOBODY).get(`/expenses/${mine.id}`).expect(403);                     // not a Credit Card Receipts login at all
    await as(REP).get('/expenses/not-an-id').expect(404);
  });

  it('never opens an Admin’s own receipt to a director with View all, only to Accounting, Admins and that Admin', async () => {
    await CompanyCard.create({ userId: ids.admin1, label: 'ADAM11111', lastDigits: '11111' });
    const theirs = await save(ADMIN1, { merchant: 'Costco', total: '412.00', category: 'office_supplies' });
    const viewAllDirector = { ...DIRECTOR, permissions: [...DIRECTOR.permissions, 'view_all_card_receipts'] };
    await as(viewAllDirector).get(`/expenses/${theirs.id}`).expect(404);
    await as(ACCOUNTING).get(`/expenses/${theirs.id}`).expect(200);
    await as(ADMIN2).get(`/expenses/${theirs.id}`).expect(200);
    await as(ADMIN1).get(`/expenses/${theirs.id}`).expect(200);
  });

  it('opens a receipt for the person a question about it was sent to, wherever they work', async () => {
    const mine = await save(REP);
    const elsewhere = { ...DIRECTOR, location: 'Elsewhere', assignedLocations: ['Elsewhere'] };
    await as(elsewhere).get(`/expenses/${mine.id}`).expect(404);
    // The question is stored directly: asking would send the real notices.
    await CardExpense.collection.updateOne({ _id: new mongoose.Types.ObjectId(mine.id) }, { $set: { ask: { to: ids.director, toName: 'Dee Rector', by: ids.acct, byName: 'Ann Count', at: new Date(), question: 'What was this for?', answer: '', answeredAt: null } } });
    await as(elsewhere).get(`/expenses/${mine.id}`).expect(200);
  });

  it('leaves the export route alone', async () => {
    await save(REP);
    const res = await as({ id: ids.acct, role: 'accounting', permissions: [...switchesFor('accounting'), 'view_all_card_receipts', 'export_all_card_receipts'] }).get('/expenses/export').expect(200);
    expect(res.body.expenses).toHaveLength(1);
  });
});

describe('opening the page in one call (speed plan, phase 1)', () => {
  const MONTH = '2026-10';
  // The page used to make these reads one by one; the one call must hand back exactly what each read says, for every kind of login.
  const separately = async (u: Loose, viewsAll: boolean, query = `month=${MONTH}`) => ({
    me: (await as(u).get('/me').expect(200)).body,
    list: (await as(u).get(`/expenses?scope=${viewsAll ? 'all' : 'mine'}&${query}`).expect(200)).body,
    waiting: (await as(u).get('/expenses?scope=waiting').expect(200)).body
  });

  it('answers what the separate reads answer, for a cardholder, a manager and accounting', async () => {
    await as(REP).post('/expenses', receipt()).expect(201);
    await as(REP).post('/expenses', receipt({ merchant: 'Home Depot', total: '412.00', category: 'office_supplies' })).expect(201);
    for (const [user, viewsAll] of [[REP, false], [ACCOUNTING, true], [{ ...DIRECTOR, permissions: [...DIRECTOR.permissions, 'view_all_card_receipts'] }, true]] as [Loose, boolean][]) {
      const one = (await as(user).get(`/bootstrap?month=${MONTH}`).expect(200)).body;
      const many = await separately(user, viewsAll);
      expect(one.me).toEqual(many.me);
      expect(one.list).toEqual({ ok: true, data: many.list });
      expect(one.waiting).toEqual({ ok: true, data: many.waiting });
    }
  });

  it('reads only what the login may: no To do without Use, no cardholders without View all / View branch, no add-for-holders without the switch', async () => {
    const noUse = { ...ACCOUNTING, permissions: (ACCOUNTING.permissions as string[]).filter((p) => p !== USE) };
    const acct = (await as(noUse).get(`/bootstrap?month=${MONTH}`).expect(200)).body;
    expect(acct.todo).toBeNull();
    expect(acct.cardholders.ok).toBe(true);
    expect(acct.addForHolders === null || acct.addForHolders.ok === true).toBe(true);
    const rep = (await as(REP).get(`/bootstrap?month=${MONTH}`).expect(200)).body;
    expect(rep.todo.ok).toBe(true);
    expect(rep.cardholders).toBeNull();
    expect(rep.addForHolders).toBeNull();
  });

  it('a part that fails says so on its own and leaves the others: a bad month fails the list, not Waiting or the login', async () => {
    const one = (await as(REP).get('/bootstrap?month=nope').expect(200)).body;
    expect(one.list).toMatchObject({ ok: false, status: 400 });
    expect(one.waiting.ok).toBe(true);
    expect(one.me.user.id).toBe(ids.rep);
  });

  it('keeps the same walls as the list: a custom range, and a statement refused to a login without the Amex check', async () => {
    const range = (await as(REP).get('/bootstrap?from=2026-10-01&to=2026-10-31').expect(200)).body;
    expect(range.list.ok).toBe(true);
    const refused = (await as(REP).get('/bootstrap?statementMonth=2026-10').expect(200)).body;
    expect(refused.list).toMatchObject({ ok: false, status: 403 });
    expect(refused.waiting).toMatchObject({ ok: false, status: 403 });
    expect(refused.me.user.id).toBe(ids.rep);
  });

  it('opens with this month when none is sent, and a login with no page permission gets nothing', async () => {
    const none = (await as(REP).get('/bootstrap').expect(200)).body;
    expect(none.list.ok).toBe(true);
    await as({ id: newId(), displayName: 'Nobody', role: 'sales_rep', permissions: [] }).get('/bootstrap').expect(403);
  });
});

describe('Waiting for me reads only what the caller could ever be asked about (speed plan, phase 2)', () => {
  it('a login with no Approve gets an empty list without reading, and Accounting still sees what waits', async () => {
    await as(REP).post('/expenses', receipt()).expect(201);
    expect((await as(REP).get('/expenses?scope=waiting').expect(200)).body.expenses).toEqual([]);
    const seen = (await as(ACCOUNTING).get('/expenses?scope=waiting').expect(200)).body.expenses;
    expect(seen.map((e: Loose) => e.merchant)).toContain("McDonald's, Kent");
  });

  it('a statement asked for without the Amex check is still refused, even where the list would be empty', async () => {
    await as(REP).get('/expenses?scope=waiting&statementMonth=2026-10').expect(403);
  });
});

describe('GET /expenses/page: the list cut on the server (speed plan, phase 3)', () => {
  const MONTH = '2026-10';
  const seed = async () => {
    for (let i = 0; i < 7; i += 1) {
      await as(REP).post('/expenses', receipt({ date: `2026-10-${String(10 + i).padStart(2, '0')}`, merchant: i % 2 ? 'Home Depot' : `Cafe ${i}`, total: `${10 + i}.00`, category: i % 3 ? 'office_supplies' : 'travel_lunch' })).expect(201);
    }
  };

  it('holds exactly what the screen would show from the whole list: rows, totals, shown and every count', async () => {
    await seed();
    const whole = (await as(ACCOUNTING).get(`/expenses?scope=all&month=${MONTH}`).expect(200)).body.expenses as Loose[];
    const cats = (await as(ACCOUNTING).get('/categories').expect(200)).body.categories;
    for (const f of [NO_FILTERS, { ...NO_FILTERS, category: 'office_supplies' }, { ...NO_FILTERS, search: 'home depot' }, { ...NO_FILTERS, status: 'waiting', bank: 'amex' }, { ...NO_FILTERS, people: [ids.rep] }]) {
      const query = new URLSearchParams({ scope: 'all', month: MONTH, limit: '25', q: f.search, status: f.status, category: f.category, cardBank: f.bank, people: f.people.join(',') }).toString();
      const page = (await as(ACCOUNTING).get(`/expenses/page?${query}`).expect(200)).body;
      const want = visibleExpenses(whole as unknown as QueryRow[], f, cats);
      expect(page.expenses.map((e: Loose) => e.id)).toEqual(want.rows.map((e) => e.id));
      expect(page.ids).toEqual(want.rows.map((e) => e.id));
      expect(page.total).toBe(want.rows.length);
      expect(page.totals).toEqual(want.totals);
      expect(page.shown).toEqual(want.shown);
      expect(page.counts).toEqual(facetCounts(whole as unknown as QueryRow[], f, cats));
    }
  });

  it('cuts pages of 25 / 50 / 100 that join into the whole list with no row twice, and clamps a page past the end', async () => {
    await seed();
    const all = (await as(ACCOUNTING).get(`/expenses?scope=all&month=${MONTH}`).expect(200)).body.expenses.map((e: Loose) => e.id);
    expect(all.length).toBe(7);
    const first = (await as(ACCOUNTING).get(`/expenses/page?scope=all&month=${MONTH}&limit=25&page=1`).expect(200)).body;
    expect(first.expenses.map((e: Loose) => e.id)).toEqual(all);
    expect(first).toMatchObject({ page: 1, pages: 1, rowsPerPage: 25, total: 7 });
    const past = (await as(ACCOUNTING).get(`/expenses/page?scope=all&month=${MONTH}&page=9`).expect(200)).body;
    expect(past.page).toBe(1);
    const odd = (await as(ACCOUNTING).get(`/expenses/page?scope=all&month=${MONTH}&limit=7`).expect(200)).body;
    expect(odd.rowsPerPage).toBe(50);
    expect(first.expenses.every((e: Loose) => e.historyOmitted === true)).toBe(true);
  });

  it('keeps the list\'s walls: a cardholder sees only their own, View all is required for scope=all, a bad month is refused', async () => {
    await seed();
    await as(MANAGER).post('/expenses', receipt({ merchant: 'Manager lunch' })).expect(201);
    const mine = (await as(REP).get(`/expenses/page?scope=mine&month=${MONTH}`).expect(200)).body;
    expect(mine.total).toBe(7);
    await as(REP).get(`/expenses/page?scope=all&month=${MONTH}`).expect(403);
    await as(REP).get('/expenses/page?scope=mine&month=nope').expect(400);
    await as(NOBODY).get(`/expenses/page?scope=mine&month=${MONTH}`).expect(403);
    await as(REP).get(`/expenses/page?scope=mine&statementMonth=${MONTH}`).expect(403);
  });

  it('Waiting for me: only what waits for the caller, narrowed by queue, with the queue counts of the whole queue', async () => {
    await seed();
    const whole = (await as(ACCOUNTING).get('/expenses?scope=waiting').expect(200)).body.expenses as Loose[];
    const all = (await as(ACCOUNTING).get('/expenses/page?scope=waiting').expect(200)).body;
    expect(all.expenses.map((e: Loose) => e.id)).toEqual(whole.map((e) => e.id));
    expect(all.waitCounts).toEqual(waitCounts(whole as unknown as QueryRow[]));
    const accounting = (await as(ACCOUNTING).get('/expenses/page?scope=waiting&waiting=accounting').expect(200)).body;
    expect(accounting.expenses.every((e: Loose) => e.waitingReason === 'accounting')).toBe(true);
    expect(accounting.waitCounts).toEqual(all.waitCounts);
    expect((await as(REP).get('/expenses/page?scope=waiting').expect(200)).body.expenses).toEqual([]);
  });
});
