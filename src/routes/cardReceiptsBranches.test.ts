import type { Loose } from '../types/records.ts';
// The corners of src/routes/cardReceipts.ts the main test doesn't reach: sparse records, bad ids, refusals. Same fixture. Against a throwaway
// in-memory MongoDB: categories seeded once and managed, one card per person,
// saving a receipt (draft → waiting, a repeat, the same receipt twice),
// who sees what, approval by role (never your own, lost receipt needs a
// comment), send back and fix, and void.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { ALL_CARD_RECEIPT_PERMISSIONS, CARD_RECEIPTS } from '../utils/cardReceipts.ts';
// Every receipt switch an Accounting role holds: all of them except the ones that make someone an Admin / a branch manager.
const ACCOUNTING_SWITCHES = ALL_CARD_RECEIPT_PERMISSIONS.filter((k) => ![CARD_RECEIPTS.APPROVE_SECOND_ANY, CARD_RECEIPTS.APPROVE_SECOND_BRANCH, CARD_RECEIPTS.OWN_RECEIPTS_PRIVATE].includes(k as never));
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { switchesFor } from '../testing/receiptSwitches.ts';

// Which expenses answer an Amex charge (the check itself is Postgres only; the rule is the route's).
const matched = new Set<string>();
const after = vi.hoisted(() => ({ result: null as unknown }));
// Lets a test make one data-layer call answer something else (a race, a failure) while everything else is real.
const over = vi.hoisted(() => ({ fns: {} as Record<string, (...a: unknown[]) => unknown> }));
vi.mock('../db/cardReceipts/index.ts', async (orig) => {
  const real = await orig<Record<string, unknown>>();
  return Object.fromEntries(Object.entries(real).map(([k, v]) => [k, typeof v === 'function' && !/^[A-Z]/.test(k) ? (...a: unknown[]) => (over.fns[k] ? over.fns[k]!(...a) : (v as (...x: unknown[]) => unknown)(...a)) : v]));
});
const claims: { id: string; date: string; cents: number }[] = [];
vi.mock('../db/cardStatements/hooks.ts', async (orig) => ({
  ...(await orig<typeof import('../db/cardStatements/hooks.ts')>()),
  afterReceiptSaved: async (e: { _id?: unknown; date: string; cents: number }) => { claims.push({ id: String(e._id), date: e.date, cents: e.cents }); return after.result; },
  amexChargeOf: async (id: string) => (matched.has(id) ? { reference: 'R1' } : null),
  nearReceiptsOf: async (...a: unknown[]) => (hk.near ? hk.near(...a) : null),
  matchByHand: async (...a: unknown[]) => { if (!hk.hand) throw new Error('no statements here'); return hk.hand(...a); },
  statementMatches: async (...a: unknown[]) => (hk.linked ? hk.linked(...a) : null),
  statementMonthsOf: async (...a: unknown[]) => (hk.months ? hk.months(...a) : null)
}));
const hk = vi.hoisted(() => ({ near: null as null | ((...a: unknown[]) => unknown), hand: null as null | ((...a: unknown[]) => unknown), linked: null as null | ((...a: unknown[]) => unknown), months: null as null | ((...a: unknown[]) => unknown) }));
const proc = vi.hoisted(() => ({ mode: '' }));
const storeOff = vi.hoisted(() => ({ on: false }));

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
const fakeStore = { backend: 's3', get: async (key: string) => files.get(key) ?? null } as unknown as import('../services/fileStore.ts').FileStore;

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
  app.use(express.json({ limit: '60mb' }));
  app.use('/api/card-receipts', createCardReceiptsRouter({
    authenticate: (req: Loose, _res: Loose, next: () => void) => { req.user = JSON.parse(req.headers['x-test-user'] || '{}'); next(); },
    processBase64Image: async (_d: string, _f?: string, _m?: number, opts?: { private?: boolean; format?: string }) =>
      (seenFormats.push(opts?.format), proc.mode === 'data' ? 'data:image/png;base64,AAA' : proc.mode === 'throw' ? (() => { throw new Error('down'); })() : opts?.private ? `https://cdn.test/private/CardReceipts/${PRIV}` : 'https://res.cloudinary.com/test/CardReceipts/img_1.webp'),
    fileStore: () => (storeOff.on ? null : fakeStore)
  }));
}, 180000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

beforeEach(async () => {
  over.fns = {}; after.result = null; matched.clear(); reasonStore.rows.length = 0; storeOff.on = false; proc.mode = ''; hk.near = null; hk.hand = null; hk.linked = null; hk.months = null; files.clear();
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


const ACCT = { ...ACCOUNTING, permissions: [...ACCOUNTING_SWITCHES] };
const quiet = () => { vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}); };
const BAD = 'not-an-id';
const GONE = () => newId();

describe('categories: odd records and ids', () => {
  it('shows a bare category, names two with the same punctuation apart and refuses a bad list', async () => {
    await ReceiptCategory.collection.insertOne({ _id: new mongoose.Types.ObjectId(), name: 'bare', label: 'Bare' });
    const list = (await as(ACCT).get('/categories').expect(200)).body.categories;
    const bare = list.find((c: Loose) => c.name === 'bare');
    expect(bare).toMatchObject({ order: 0, active: true });
    const one = await as(ACCT).post('/categories', { label: '!!!' }).expect(201);
    const two = await as(ACCT).post('/categories', { label: '???' }).expect(201);
    expect(one.body.category.name).toBe('category');
    expect(two.body.category.name).toBe('_2');
    await as(ACCT).post('/categories', { label: '' }).expect(400);
    await as(ACCT).patch('/categories/reorder', { ids: 'nope' }).expect(400);
    await as(ACCT).patch('/categories/reorder', { ids: [] }).expect(400);
  });

  it('answers 404 for a bad or missing id on edit, uses and delete', async () => {
    for (const id of [BAD, GONE()]) {
      await as(ACCT).put(`/categories/${id}`, { label: 'X' }).expect(404);
      await as(ACCT).get(`/categories/${id}/uses`).expect(404);
      await as(ACCT).del(`/categories/${id}`).expect(404);
    }
  });

  it('edits a category saved with no subcategories and refuses a bad edit', async () => {
    const _id = new mongoose.Types.ObjectId();
    await ReceiptCategory.collection.insertOne({ _id, name: 'bare', label: 'Bare', order: 9, active: true });
    await as(ACCT).put(`/categories/${_id}`, { label: '' }).expect(400);
    const ok = await as(ACCT).put(`/categories/${_id}`, { label: 'Barer', active: false }).expect(200);
    expect(ok.body.category).toMatchObject({ label: 'Barer', active: false });
  });

  it('says how many expenses stop a delete, one or several, and refuses a bad target', async () => {
    const list = (await as(ACCT).get('/categories').expect(200)).body.categories;
    const fuel = list.find((c: Loose) => c.name === 'fuel');
    await as(REP).post('/expenses', receipt({ category: 'fuel' })).expect(201);
    const one = await as(ACCT).del(`/categories/${fuel._id}`).expect(409);
    expect(one.body.message).toMatch(/^1 expense uses it/);
    await as(REP).post('/expenses', receipt({ category: 'fuel', total: '33.00' })).expect(201);
    expect((await as(ACCT).del(`/categories/${fuel._id}`, { replaceWith: BAD }).expect(409)).body.message).toMatch(/^2 expenses use it/);
    await as(ACCT).del(`/categories/${fuel._id}`, { replaceWith: fuel._id }).expect(409);
    const parking = list.find((c: Loose) => c.name === 'parking');
    await as(ACCT).put(`/categories/${parking._id}`, { label: parking.label, active: false }).expect(200);
    await as(ACCT).del(`/categories/${fuel._id}`, { replaceWith: parking._id }).expect(409);
  });

  it('hides instead of deleting when a finished receipt would fail the new category, and moves the rest', async () => {
    const list = (await as(ACCT).get('/categories').expect(200)).body.categories;
    const by = (n: string) => list.find((c: Loose) => c.name === n);
    const approvedBare = { _id: new mongoose.Types.ObjectId(), userId: ids.rep, category: 'fuel', status: 'approved', cents: 500, date: '2026-10-02' };
    const waiting = { _id: new mongoose.Types.ObjectId(), userId: ids.rep, category: 'fuel', status: 'waiting', cents: 500, date: '2026-10-02', receiptUrl: 'https://res.cloudinary.com/test/CardReceipts/img_w.webp' };
    const draft = { _id: new mongoose.Types.ObjectId(), userId: ids.rep, category: 'fuel', status: 'draft', cents: 500, date: '2026-10-02' };
    await CardExpense.collection.insertMany([approvedBare, waiting, draft]);
    const hidden = await as(ACCT).del(`/categories/${by('fuel')._id}`, { replaceWith: by('customer_lunch')._id }).expect(200);
    expect(hidden.body).toMatchObject({ deleted: false, hidden: true });
    // A target that asks for nothing extra takes a finished receipt that has everything.
    await CardExpense.collection.deleteMany({});
    await CardExpense.collection.insertOne({ _id: new mongoose.Types.ObjectId(), userId: ids.rep, category: 'parking', status: 'approved', cents: 500, date: '2026-10-02', receiptUrl: 'https://res.cloudinary.com/test/CardReceipts/img_p.webp', customerId: CUSTOMER, note: 'ok' });
    const moved = await as(ACCT).del(`/categories/${by('parking')._id}`, { replaceWith: by('customer_lunch')._id }).expect(200);
    expect(moved.body).toMatchObject({ deleted: true, moved: 1 });
  });

  it('answers 500 when the database fails', async () => {
    quiet();
    const spy = vi.spyOn(ReceiptCategory, 'find').mockImplementation((() => { throw new Error('down'); }) as never);
    await as(ACCT).get('/categories').expect(500);
    await as(ACCT).post('/categories', { label: 'Z' }).expect(500);
    await as(ACCT).put(`/categories/${GONE()}`, { label: 'Z' }).expect(404);
    spy.mockRestore();
    vi.restoreAllMocks();
  });
});

describe('cards: sparse records and refusals', () => {
  it('lists a card with no digits, issuer or holder, and people with no role or home', async () => {
    await CompanyCard.collection.insertOne({ _id: new mongoose.Types.ObjectId(), label: 'SPARSE' });
    await User.collection.insertOne({ _id: new mongoose.Types.ObjectId(), username: 'sparse', password: 'x'.repeat(10), isActive: false });
    await User.collection.insertOne({ _id: new mongoose.Types.ObjectId(), username: 'multi', displayName: 'Multi', password: 'x'.repeat(10), role: 'sales_rep', assignedLocations: ['*', 'Kent'] });
    const res = await as(ACCT).get('/cards').expect(200);
    expect(res.body.cards.find((c: Loose) => c.label === 'SPARSE')).toBeTruthy();
    const sparse = res.body.people.find((p: Loose) => p.name.toLowerCase().includes('sparse'));
    expect(sparse).toMatchObject({ role: '', location: '', active: false });
    expect(res.body.people.find((p: Loose) => p.name === 'Multi').location).toBe('Kent');
  });

  it('the Cards tab is its own switch: View all does not open it, View cards does, and an Admin\'s card stays with Accounting and Admins', async () => {
    await CompanyCard.collection.insertOne({ _id: new mongoose.Types.ObjectId(), label: 'NOBODY1' });
    await CompanyCard.create({ userId: ids.admin1, label: 'ADAM11111', lastDigits: '11111' });
    await as({ ...DIRECTOR, permissions: [USE, 'view_all_card_receipts'] }).get('/cards').expect(403);
    await as({ ...DIRECTOR, permissions: [USE, 'view_company_cards'] }).post('/cards').send({}).expect(403);
    const director = (await as({ ...DIRECTOR, permissions: [USE, 'view_company_cards'] }).get('/cards').expect(200)).body.cards.map((c: Loose) => c.label);
    expect(director).toContain('NOBODY1');
    expect(director).not.toContain('ADAM11111');
    const labels = (await as({ ...ACCT, role: 'accounting', permissions: [...switchesFor('accounting'), USE, 'view_company_cards'] }).get('/cards').expect(200)).body.cards.map((c: Loose) => c.label);
    expect(labels).toEqual(expect.arrayContaining(['NOBODY1', 'ADAM11111']));
  });

  it('lists who a receipt can be added for: active cards of active people only', async () => {
    await CompanyCard.collection.insertMany([
      { _id: new mongoose.Types.ObjectId(), label: 'NOHOLD' },
      { _id: new mongoose.Types.ObjectId(), userId: new mongoose.Types.ObjectId(ids.rep), label: 'REP2', lastDigits: '22222', issuer: 'encore' },
      { _id: new mongoose.Types.ObjectId(), userId: new mongoose.Types.ObjectId(ids.director), label: 'OFF11111', active: false },
      { _id: new mongoose.Types.ObjectId(), userId: new mongoose.Types.ObjectId(), label: 'GHOST1' }
    ]);
    const res = await as(ACCT).get('/add-for-holders').expect(200);
    const rep = res.body.holders.find((h: Loose) => h.id === ids.rep);
    expect(rep.cards.length).toBe(2);
    expect(res.body.holders.find((h: Loose) => h.id === ids.director)).toBeUndefined();
  });

  it('lists cardholders by what the caller may see, and refuses someone with neither switch', async () => {
    await as(REP).get('/cardholders').expect(403);
    const branch = { ...MANAGER, permissions: [USE, 'view_branch_card_receipts'] };
    const team = await as(branch).get('/cardholders').expect(200);
    expect(Array.isArray(team.body.holders)).toBe(true);
    await CompanyCard.collection.insertOne({ _id: new mongoose.Types.ObjectId(), userId: new mongoose.Types.ObjectId(ids.admin1), label: 'ADMIN1', lastDigits: '33333' });
    const all = (await as(ACCT).get('/cardholders').expect(200)).body.holders;
    expect(all.length).toBeGreaterThan(0);
  });

  it('refuses a card for an unknown person, a clashing ID or a second active card, and 404s a missing one', async () => {
    quiet();
    await as(ACCT).post('/cards', { userId: ids.admin2, label: '' }).expect(400);
    await as(ACCT).post('/cards', { userId: newId(), label: 'GHOST12345', lastDigits: '12345' }).expect(400);
    await as(ACCT).post('/cards', { userId: 'bad', label: 'GHOST12345', lastDigits: '12345' }).expect(400);
    const dup = await as(ACCT).post('/cards', { userId: ids.admin2, label: 'MARU92069', lastDigits: '92069' }).expect(409);
    expect(dup.body.problems.label).toMatch(/Another card|already/);
    await CompanyCard.collection.insertOne({ _id: new mongoose.Types.ObjectId(), userId: new mongoose.Types.ObjectId(ids.admin2), label: 'OLD00001', lastDigits: '00001', active: false });
    const off = await as(ACCT).post('/cards', { userId: ids.admin2, label: 'OLD00001', lastDigits: '00001' }).expect(409);
    expect(off.body.problems.label).toMatch(/deactivated/);
    const ok = await as(ACCT).post('/cards', { userId: ids.admin2, label: 'ABE55555', lastDigits: '55555' }).expect(201);
    const amex = await as(ACCT).post('/cards', { userId: ids.admin2, label: 'ABE66666', lastDigits: '66666' }).expect(409);
    expect(amex.body.problems.userId).toMatch(/an Amex card/);
    const enc = await as(ACCT).post('/cards', { userId: ids.admin2, label: 'ABE7777', lastDigits: '7777', issuer: 'encore' }).expect(201);
    const enc2 = await as(ACCT).post('/cards', { userId: ids.admin2, label: 'ABE8888', lastDigits: '8888', issuer: 'encore' }).expect(409);
    expect(enc2.body.problems.userId).toMatch(/an Encore card/);
    await as(ACCT).put(`/cards/${BAD}`, { label: 'X' }).expect(404);
    await as(ACCT).put(`/cards/${GONE()}`, { label: 'X' }).expect(404);
    await as(ACCT).del(`/cards/${BAD}`).expect(404);
    await as(ACCT).del(`/cards/${GONE()}`).expect(404);
    expect(ok.body.card.label).toBe('ABE55555');
    expect(enc.body.card.issuer).toBe('encore');
  });

  it('says how many expenses stop a card delete, and deletes an empty one', async () => {
    const mine = await CompanyCard.findOne({ label: 'MARU92069' });
    await as(REP).post('/expenses', receipt()).expect(201);
    const one = await as(ACCT).del(`/cards/${mine!._id}`).expect(409);
    expect(one.body.message).toMatch(/1 expense on it/);
    await as(REP).post('/expenses', receipt({ total: '21.00' })).expect(201);
    expect((await as(ACCT).del(`/cards/${mine!._id}`).expect(409)).body.message).toMatch(/2 expenses on it/);
    const empty = await CompanyCard.findOne({ label: 'DANA41008' });
    await as(ACCT).del(`/cards/${empty!._id}`).expect(200);
  });

  it('answers 500 when the cards cannot be read or saved', async () => {
    quiet();
    const spy = vi.spyOn(CompanyCard, 'find').mockImplementation((() => { throw new Error('down'); }) as never);
    await as(ACCT).get('/cards').expect(500);
    await as(ACCT).get('/add-for-holders').expect(500);
    await as(ACCT).get('/cardholders').expect(500);
    const one = await CompanyCard.findOne({ label: 'MARU92069' }).lean();
    spy.mockRestore();
    const spy3 = vi.spyOn(CompanyCard, 'findOne').mockImplementation((() => { throw new Error('down'); }) as never);
    await as(ACCT).post('/cards', { userId: ids.admin2, label: 'ABE99999', lastDigits: '99999' }).expect(500);
    spy3.mockRestore();
    const spy2 = vi.spyOn(CompanyCard, 'findById').mockImplementation((() => { throw new Error('down'); }) as never);
    await as(ACCT).put(`/cards/${one!._id}`, { label: 'X' }).expect(500);
    spy2.mockRestore();
    vi.restoreAllMocks();
  });
});

// A stored expense with only what a test names, for states the screens can't reach.
const raw = async (over: Loose = {}) => {
  const _id = new mongoose.Types.ObjectId();
  await CardExpense.collection.insertOne({
    _id, userId: ids.rep, holderName: 'Maruthi Ponugupati', cardId: 'c1', cardLabel: 'MARU92069', date: '2026-10-03', month: '2026-10', merchant: 'Shell', cents: 1000,
    category: 'fuel', status: 'waiting', receiptUrl: `https://res.cloudinary.com/test/CardReceipts/img_raw${++fileNo}.webp`, history: [], createdAt: new Date(), updatedAt: new Date(), ...over
  });
  return String(_id);
};
const OPEN = (extra: string[] = []) => ({ id: newId(), role: 'sales_rep', permissions: [USE, ...extra] });
const OVER = { ...ACCOUNTING, permissions: [...ACCOUNTING_SWITCHES] };

describe('adding a receipt: every refusal', () => {
  it('needs the right switch for the person it is for', async () => {
    const addOnly = { id: newId(), role: 'sales_rep', permissions: ['add_receipts_for_others'] };
    await as(addOnly).post('/expenses', receipt()).expect(403);
    await as(REP).post('/expenses', receipt({ onBehalfOf: ids.manager })).expect(403);
    await as(addOnly).post('/expenses', receipt({ onBehalfOf: 'nope' })).expect(400);
    await as(addOnly).post('/expenses', receipt({ onBehalfOf: newId() })).expect(400);
    await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(ids.admin2) }, { $set: { isActive: false } });
    expect((await as(addOnly).post('/expenses', receipt({ onBehalfOf: ids.admin2 })).expect(400)).body.problems.holder).toMatch(/active/);
    await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(ids.admin2) }, { $set: { isActive: true } });
    expect((await as(addOnly).post('/expenses', receipt({ onBehalfOf: ids.admin2 })).expect(409)).body.message).toMatch(/doesn.t have a company card/);
  });

  it('checks the batch marker and its two switches', async () => {
    await as(REP).post('/expenses', receipt({ batch: 'x' })).expect(400);
    await as(REP).post('/expenses', receipt({ batch: { n: 1, of: 2 } })).expect(403);
    const several = OPEN(['add_receipts_for_others', 'add_several_card_receipts']);
    const ok = await as({ ...several, id: ids.rep }).post('/expenses', receipt({ batch: { n: 1, of: 2 }, onBehalfOf: ids.manager })).expect(201);
    expect(ok.body.expense.history.at(-1).changes).toMatch(/1 of 2/);
  });

  it('needs an id, a card, a complete form and files and customers that are real', async () => {
    await as(REP).post('/expenses', { ...receipt(), id: 'nope' }).expect(400);
    await as(OPEN()).post('/expenses', receipt()).expect(409);
    await as(REP).post('/expenses', receipt({ cardId: 'bogus' })).expect(400);
    await as(REP).post('/expenses', receipt({ total: '' })).expect(400);
    await as(REP).post('/expenses', receipt({ merchant: '' })).expect(400);
    await as(REP).post('/expenses', receipt({ receiptUrl: 'https://evil.test/CardReceipts/x.jpg' })).expect(400);
    await as(REP).post('/expenses', receipt({ moreReceipts: ['https://evil.test/CardReceipts/y.jpg'] })).expect(400);
    await as(REP).post('/expenses', receipt({ category: 'customer_lunch', customerId: 'bad' })).expect(400);
    await as(REP).post('/expenses', receipt({ category: 'customer_lunch', customerId: newId() })).expect(400);
    const named = await as(REP).post('/expenses', receipt({ category: 'customer_lunch', customerId: CUSTOMER, customerName: 'typed' })).expect(201);
    expect(named.body.expense.customerName).toBe('Cascade Countertops');
  });

  it('answers a repeated id with what is saved, and refuses someone else\'s id', async () => {
    const body = receipt();
    await as(REP).post('/expenses', body).expect(201);
    expect((await as(REP).post('/expenses', body).expect(200)).body.alreadySaved).toBe(true);
    await as(MANAGER).post('/expenses', { ...receipt(), id: body.id }).expect(409);
  });

  it('handles the same save arriving twice at once, a repeat found late, and a failing write', async () => {
    quiet();
    const first = receipt();
    await as(REP).post('/expenses', first).expect(201);
    const real = (await CardExpense.findById(first.id).lean())!;
    // The other request won the race: addExpense answers nothing and the row is there, or is another person's, or is gone.
    over.fns.findExpense = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(real);
    over.fns.addExpense = async () => null;
    expect((await as(REP).post('/expenses', { ...receipt({ total: '15.15' }), id: first.id }).expect(200)).body.alreadySaved).toBe(true);
    over.fns.findExpense = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ ...real, userId: ids.manager });
    await as(REP).post('/expenses', { ...receipt({ total: '15.15' }), id: first.id }).expect(409);
    over.fns.findExpense = vi.fn().mockResolvedValue(null);
    await as(REP).post('/expenses', { ...receipt({ total: '16.16' }), id: newId() }).expect(500);
    over.fns = { addExpense: async () => { throw new Error('down'); } };
    await as(REP).post('/expenses', receipt({ total: '17.17' })).expect(500);
    const { RepeatExpenseError } = await import('../db/cardReceipts/types.ts');
    over.fns = { addExpense: async () => { throw new RepeatExpenseError(real as never); } };
    const dup = await as(REP).post('/expenses', receipt({ total: '18.18' })).expect(409);
    expect(dup.body.repeat).toBeTruthy();
  });

  it('reports a repeat of the same day and amount, and takes it again with confirmRepeat', async () => {
    await as(REP).post('/expenses', receipt({ total: '77.00' })).expect(201);
    await as(REP).post('/expenses', receipt({ total: '77.00' })).expect(409);
    await as(REP).post('/expenses', receipt({ total: '77.00', confirmRepeat: true })).expect(201);
    after.result = { id: 'x' };
    const again = await as(REP).post('/expenses', receipt({ total: '78.00' })).expect(201);
    expect(again.body.replacedMissing).toEqual({ id: 'x' });
  });
});

const fieldsOf = (e: Loose, over: Loose = {}) => ({ date: e.date, merchant: e.merchant, total: (e.cents / 100).toFixed(2), category: e.category, receiptUrl: e.receiptUrl, ...over });
const stored = async (id: string) => (await CardExpense.findById(id).lean())! as Loose;

describe('editing a receipt: every refusal', () => {
  it('404s a bad or missing id and a stale screen', async () => {
    await as(REP).put(`/expenses/${BAD}`, {}).expect(404);
    await as(REP).put(`/expenses/${GONE()}`, {}).expect(404);
    const id = await raw();
    const e = await stored(id);
    expect((await as(REP).put(`/expenses/${id}`, { ...fieldsOf(e), expectedUpdatedAt: '2020-01-01' }).expect(409)).body.changed).toBe(true);
  });

  it('decides who may edit by switch and state', async () => {
    const voided = await raw({ voidedAt: new Date(), status: 'waiting' });
    const approved = await raw({ status: 'approved', approval: { by: 'x' } });
    const waiting = await raw();
    const draft = await raw({ status: 'draft' });
    const editAny = { ...OPEN(['edit_any_card_receipt']) };
    expect((await as(editAny).put(`/expenses/${voided}`, fieldsOf(await stored(voided))).expect(409)).body.message).toMatch(/voided/);
    await as(MANAGER).put(`/expenses/${waiting}`, fieldsOf(await stored(waiting))).expect(404);
    const manages = OPEN(['manage_company_cards']);
    expect((await as(manages).put(`/expenses/${waiting}`, fieldsOf(await stored(waiting))).expect(409)).body.message).toMatch(/draft or a sent-back/);
    expect((await as(manages).put(`/expenses/${voided}`, fieldsOf(await stored(voided))).expect(409)).body.message).toMatch(/voided/);
    const fixed = await as(manages).put(`/expenses/${draft}`, fieldsOf(await stored(draft), { merchant: 'Chevron' })).expect(200);
    expect(fixed.body.expense.history.at(-1).changes).toMatch(/on behalf of Maruthi/);
    expect((await as(REP).put(`/expenses/${approved}`, fieldsOf(await stored(approved))).expect(409)).body.message).toMatch(/approved/);
    await CardExpense.collection.updateOne({ _id: new mongoose.Types.ObjectId(voided) }, { $set: { userId: ids.rep } });
    expect((await as(REP).put(`/expenses/${voided}`, fieldsOf(await stored(voided))).expect(409)).body.message).toMatch(/voided/);
  });

  it('refuses a form that is invalid, incomplete or names a file or customer it should not', async () => {
    const id = await raw();
    const e = await stored(id);
    await as(REP).put(`/expenses/${id}`, fieldsOf(e, { date: 'nope' })).expect(400);
    const inc = await as(REP).put(`/expenses/${id}`, fieldsOf(e, { receiptUrl: '' })).expect(400);
    expect(inc.body.incomplete).toBe(true);
    await as(REP).put(`/expenses/${id}`, fieldsOf(e, { receiptUrl: 'https://evil.test/CardReceipts/z.jpg' })).expect(400);
    await as(REP).put(`/expenses/${id}`, fieldsOf(e, { moreReceipts: ['https://evil.test/CardReceipts/w.jpg'] })).expect(400);
    await as(REP).put(`/expenses/${id}`, fieldsOf(e, { category: 'customer_lunch', customerId: newId() })).expect(400);
    const ok = await as(REP).put(`/expenses/${id}`, fieldsOf(e, { category: 'customer_lunch', customerId: CUSTOMER })).expect(200);
    expect(ok.body.expense.customerName).toBe('Cascade Countertops');
    // The same customer again needs no lookup; a receipt with no file may stay without one.
    const bare = await raw({ receiptUrl: '' });
    await as(REP).put(`/expenses/${bare}`, { date: '2026-10-03', merchant: 'Shell', total: '10.00', category: 'parking' }).expect(200);
  });

  it('keeps a matched charge\'s day and total, and checks a card change', async () => {
    const id = await raw();
    const e = await stored(id);
    matched.add(id);
    await as(REP).put(`/expenses/${id}`, fieldsOf(e, { total: '11.00' })).expect(409);
    await as(REP).put(`/expenses/${id}`, fieldsOf(e, { cardId: 'bogus' })).expect(400);
    const second = await CompanyCard.create({ userId: ids.rep, label: 'MARU1111', lastDigits: '1111', issuer: 'encore' });
    expect((await as(REP).put(`/expenses/${id}`, fieldsOf(e, { cardId: String(second._id) })).expect(409)).body.problems.card).toBeTruthy();
    matched.clear();
    const moved = await as(REP).put(`/expenses/${id}`, fieldsOf(e, { cardId: String(second._id) })).expect(200);
    expect(moved.body.expense.cardLabel).toBe('MARU1111');
    expect(moved.body.expense.history.at(-1).changes).toMatch(/card MARU92069 → MARU1111/);
  });

  it('answers unchanged for the same form, and says when a corrected total may answer a charge', async () => {
    const id = await raw();
    const e = await stored(id);
    expect((await as(REP).put(`/expenses/${id}`, fieldsOf(e)).expect(200)).body.unchanged).toBe(true);
    after.result = { id: 'm' };
    const fixed = await as(REP).put(`/expenses/${id}`, fieldsOf(e, { total: '12.50' })).expect(200);
    expect(fixed.body.replacedMissing).toEqual({ id: 'm' });
  });

  it('lets Accounting fix a waiting receipt without clearing it, and clears approvals on a sent-back one', async () => {
    const waiting = await raw({ approval: { by: 'acct', byName: 'A', at: new Date(), comment: '' } });
    const anyUser = OPEN(['edit_any_card_receipt']);
    const ok = await as(anyUser).put(`/expenses/${waiting}`, fieldsOf(await stored(waiting), { merchant: 'Arco' })).expect(200);
    expect(ok.body.expense.status).toBe('waiting');
    expect((await stored(waiting)).approval).toBeTruthy();
    const back = await raw({ status: 'sent_back', approval: { by: 'acct', byName: 'A', at: new Date(), comment: '' } });
    const cleared = await as(OPEN(['manage_company_cards'])).put(`/expenses/${back}`, fieldsOf(await stored(back), { merchant: 'Arco' })).expect(200);
    expect(cleared.body.expense.history.at(-1).changes).toMatch(/approvals cleared/);
    // A file arriving on a charge marked "no receipt needed" ends the mark.
    const marked = await raw({ receiptUrl: '', noReceipt: { reason: 'recurring', label: 'Recurring', by: 'a', byName: 'A', at: new Date() } });
    const file = `https://res.cloudinary.com/test/CardReceipts/img_mark${++fileNo}.webp`;
    await as(anyUser).put(`/expenses/${marked}`, fieldsOf(await stored(marked), { receiptUrl: file })).expect(200);
    expect((await stored(marked)).noReceipt ?? null).toBeNull();
  });

  it('answers when the save itself fails or loses a race', async () => {
    quiet();
    const id = await raw();
    const e = await stored(id);
    over.fns.changeExpense = async () => null;
    await as(REP).put(`/expenses/${id}`, fieldsOf(e, { merchant: 'Q' })).expect(404);
    const { StaleExpenseError } = await import('../db/cardReceipts/types.ts');
    over.fns.changeExpense = async () => { throw new StaleExpenseError(); };
    expect((await as(REP).put(`/expenses/${id}`, fieldsOf(e, { merchant: 'Q' })).expect(409)).body.changed).toBe(true);
    over.fns.changeExpense = async () => { throw new Error('down'); };
    await as(REP).put(`/expenses/${id}`, fieldsOf(e, { merchant: 'Q' })).expect(500);
  });

  it('merges a new upload into a saved receipt, and refuses what cannot be merged', async () => {
    quiet();
    await as(REP).post(`/expenses/${BAD}/merge`, {}).expect(404);
    await as(REP).post(`/expenses/${GONE()}/merge`, {}).expect(404);
    const approved = await raw({ status: 'approved' });
    expect((await as(REP).post(`/expenses/${approved}/merge`, {}).expect(409)).body.message).toMatch(/approved/);
    const voided = await raw({ voidedAt: new Date() });
    expect((await as(REP).post(`/expenses/${voided}/merge`, {}).expect(409)).body.message).toMatch(/voided/);
    const id = await raw();
    await as(REP).post(`/expenses/${id}/merge`, { date: 'nope' }).expect(400);
    const merged = await as(REP).post(`/expenses/${id}/merge`, receipt({ total: '10.00', category: 'parking' })).expect(200);
    expect(merged.body.expense.category).toBe('parking');
    over.fns.findExpense = async () => { throw new Error('down'); };
    await as(REP).post(`/expenses/${id}/merge`, receipt()).expect(500);
  });
});

const DEC = { by: 'x', byName: 'X', at: new Date(), comment: '' };
const post = (user: Loose, id: string, action: string, body: Loose = {}) => as(user).post(`/expenses/${id}/${action}`, body);
const seed = () => as(ACCT).get('/categories').expect(200);

describe('approving: every refusal', () => {
  beforeEach(async () => { await seed(); });

  it('404s an unknown receipt, a stale screen and one that is not waiting', async () => {
    await post(ACCT, BAD, 'approve').expect(404);
    const id = await raw();
    expect((await post(ACCT, id, 'approve', { expectedUpdatedAt: '2020-01-01' }).expect(409)).body.changed).toBe(true);
    for (const [over, text] of [[{ voidedAt: new Date() }, /voided/], [{ status: 'approved' }, /already approved/], [{ status: 'draft' }, /isn.t waiting/]] as const) {
      expect((await post(ACCT, await raw(over), 'approve').expect(409)).body.message).toMatch(text);
    }
  });

  it('refuses your own receipt, an open question, and someone with no approval to give', async () => {
    await post(ACCT, await raw({ userId: ids.acct }), 'approve').expect(403);
    const ask = { to: ids.manager, toName: 'Dana', by: ids.acct, byName: 'Ann', at: new Date(), question: 'Why?', answer: '', answeredAt: null };
    const asked = await raw({ ask });
    expect((await post(ACCT, asked, 'approve').expect(403)).body.message).toMatch(/still open/);
    expect((await post(MANAGER, asked, 'approve').expect(403)).body.message).toMatch(/answer it to approve/);
    expect((await post(MANAGER, await raw(), 'approve').expect(403)).body.message).toMatch(/isn.t yours/);
    const big = await raw({ cents: 20000, approval: { ...DEC, by: ids.admin1, as: 'admin' } });
    expect((await post(ADMIN1, big, 'approve').expect(403)).body.message).toMatch(/already gave one/);
  });

  it('asks for a comment on a lost receipt, a category, and what the category asks for', async () => {
    const lost = await raw({ receiptUrl: '', lostReason: 'Left at the store' });
    expect((await post(ACCT, lost, 'approve').expect(400)).body.problems.comment).toBeTruthy();
    await post(ACCT, lost, 'approve', { comment: 'ok, seen the card statement' }).expect(200);
    expect((await post(ACCT, await raw({ category: '' }), 'approve').expect(400)).body.problems.category).toBeTruthy();
    const needs = await post(ACCT, await raw({ category: 'customer_lunch' }), 'approve').expect(400);
    expect(needs.body.incomplete).toBe(true);
    await post(ACCT, await raw({ statementKind: 'fee', receiptUrl: '' }), 'approve').expect(200);
  });

  it('takes two approvals over $150, Accounting first or second', async () => {
    const big = await raw({ cents: 20000 });
    await post(ADMIN1, big, 'approve').expect(200);
    expect((await stored(big)).status).toBe('waiting');
    await post(ACCT, big, 'approve').expect(200);
    expect((await stored(big)).status).toBe('approved');
    const big2 = await raw({ cents: 20000 });
    await post(ACCT, big2, 'approve', { comment: 'fine' }).expect(200);
    expect((await stored(big2)).secondApproval ?? null).toBeNull();
    await post(ADMIN2, big2, 'approve').expect(200);
    expect((await stored(big2)).status).toBe('approved');
  });
});

describe('sending back, asking, answering, reopening', () => {
  beforeEach(async () => { await seed(); quiet(); });

  it('sends back with a reason or a comment, and refuses what the rules do not allow', async () => {
    await post(ACCT, BAD, 'send-back').expect(404);
    await post(ACCT, await raw({ userId: ids.acct }), 'send-back', { comment: 'no' }).expect(403);
    expect((await post(ACCT, await raw({ status: 'approved' }), 'send-back', { comment: 'no' }).expect(409)).body.message).toMatch(/approved/);
    await post(MANAGER, await raw(), 'send-back', { comment: 'x' }).expect(403);
    const id = await raw();
    expect((await post(ACCT, id, 'send-back', {}).expect(400)).body.problems.comment).toBeTruthy();
    await post(ACCT, id, 'send-back', { reason: 'other' }).expect(400);
    await post(ACCT, id, 'send-back', { reason: 'category' }).expect(200);
    expect((await stored(id)).status).toBe('sent_back');
  });

  it('lists who can be asked, in order, and refuses where asking is not allowed', async () => {
    await User.collection.insertOne({ _id: new mongoose.Types.ObjectId(), username: 'gone', displayName: 'Gone Admin', password: 'x'.repeat(10), role: 'admin', isActive: false });
    const id = await raw();
    const list = (await as(ACCT).get(`/expenses/${id}/ask-targets`).expect(200)).body.people;
    expect(list.length).toBeGreaterThan(0);
    expect(list.map((p: Loose) => p.name)).not.toContain('Gone Admin');
    await as(ACCT).get(`/expenses/${BAD}/ask-targets`).expect(404);
    await as(ACCT).get(`/expenses/${await raw({ userId: ids.acct })}/ask-targets`).expect(403);
    await as(ACCT).get(`/expenses/${await raw({ status: 'approved' })}/ask-targets`).expect(409);
    await as(MANAGER).get(`/expenses/${id}/ask-targets`).expect(403);
    const open = await raw({ ask: { to: ids.admin1, toName: 'Ada', by: ids.acct, byName: 'Ann', at: new Date(), question: 'Why?', answer: '', answeredAt: null } });
    await as(ACCT).get(`/expenses/${open}/ask-targets`).expect(403);
  });

  it('asks, checks who and what, and takes back an Accounting approval', async () => {
    const id = await raw();
    await post(ACCT, BAD, 'ask', {}).expect(404);
    await post(MANAGER, id, 'ask', { question: 'Why this?', to: ids.admin1 }).expect(403);
    await post(ACCT, id, 'ask', { question: 'no', to: ids.admin1 }).expect(400);
    expect((await post(ACCT, id, 'ask', { question: 'x'.repeat(501), to: ids.admin1 }).expect(400)).body.problems.question).toMatch(/under 500/);
    await post(ACCT, id, 'ask', { question: 'Why this one?', to: 'nope' }).expect(400);
    await post(ACCT, id, 'ask', { question: 'Why this one?', to: ids.rep }).expect(400);
    await post(ACCT, await raw({ userId: ids.manager }), 'ask', { question: 'Why this one?', to: ids.rep }).expect(400);
    await Role.collection.updateOne({ name: 'director' }, { $set: { permissions: [USE] } });
    await post(ACCT, id, 'ask', { question: 'Why this one?', to: ids.director }).expect(400);
    await post(ACCT, id, 'ask', { question: 'Why this one?', to: ids.admin1 }).expect(200);
    expect((await post(ACCT, id, 'ask', { question: 'Again please?', to: ids.admin1 }).expect(409)).body.message).toMatch(/already open/);
    const approved = await raw({ approval: DEC });
    await post(ACCT, approved, 'ask', { question: 'Why this one?', to: ids.admin1 }).expect(200);
    expect((await stored(approved)).approval ?? null).toBeNull();
    await post(ACCT, await raw({ status: 'approved' }), 'ask', { question: 'Why this one?', to: ids.admin1 }).expect(409);
  });

  it('withdraws a question only when one is open and it is yours to take back', async () => {
    const id = await raw();
    await post(ACCT, BAD, 'ask/withdraw').expect(404);
    expect((await post(ACCT, id, 'ask/withdraw').expect(409)).body.message).toMatch(/No question is open/);
    await post(MANAGER, await raw({ ask: { to: ids.admin1, toName: 'A', by: ids.acct, byName: 'Ann', at: new Date(), question: 'Why?', answer: '', answeredAt: null } }), 'ask/withdraw').expect(403);
    await post(ACCT, await raw({ status: 'approved' }), 'ask/withdraw').expect(409);
    const open = await raw({ ask: { to: ids.admin1, toName: 'A', by: ids.acct, byName: 'Ann', at: new Date(), question: 'Why?', answer: '', answeredAt: null } });
    await post(ACCT, open, 'ask/withdraw').expect(200);
    expect((await stored(open)).ask ?? null).toBeNull();
  });

  it('answers a question, approving with the answer when the person can, or returns it to Accounting', async () => {
    const open = (over: Loose = {}) => raw({ ask: { to: ids.admin1, toName: 'Ada', by: ids.acct, byName: 'Ann', at: new Date(), question: 'Why?', answer: '', answeredAt: null }, ...over });
    await post(ADMIN1, BAD, 'answer', {}).expect(404);
    expect((await post(ADMIN1, await raw({ status: 'approved' }), 'answer', { answer: 'ok' }).expect(409)).body.message).toMatch(/approved/);
    expect((await post(ADMIN1, await raw(), 'answer', { answer: 'ok' }).expect(409)).body.message).toMatch(/withdrawn or already answered/);
    expect((await post(ADMIN2, await open(), 'answer', { answer: 'ok' }).expect(403)).body.message).toMatch(/someone else/);
    await post(ADMIN1, await open(), 'answer', { answer: 'x' }).expect(400);
    expect((await post(ADMIN1, await open(), 'answer', { answer: 'x'.repeat(501) }).expect(400)).body.problems.answer).toMatch(/under 500/);
    const back = await open();
    await post(ADMIN1, back, 'answer', { answer: 'Not mine to approve', decision: 'return' }).expect(200);
    expect((await stored(back)).ask.declined).toBe(true);
    await post(ADMIN1, await open({ category: '', cents: 20000, approval: DEC }), 'answer', { answer: 'fine by me' }).expect(400);
    const approves = await open();
    await post(ADMIN1, approves, 'answer', { answer: 'Fine, approved' }).expect(200);
    const small = await stored(approves);
    expect(small.ask.answer).toBe('Fine, approved');
    const big = await open({ cents: 20000, approval: DEC });
    await post(ADMIN1, big, 'answer', { answer: 'Seen it, fine' }).expect(200);
    expect((await stored(big)).status).toBe('approved');
  });

  it('reopens an approved receipt for Accounting only, with a reason', async () => {
    await post(ACCT, BAD, 'reopen', {}).expect(404);
    await post(ACCT, await raw({ userId: ids.acct, status: 'approved' }), 'reopen', { reason: 'wrong total' }).expect(403);
    expect((await post(ACCT, await raw(), 'reopen', { reason: 'wrong total' }).expect(409)).body.message).toMatch(/Only an approved/);
    await post(MANAGER, await raw({ status: 'approved' }), 'reopen', { reason: 'wrong total' }).expect(403);
    const id = await raw({ status: 'approved', approval: DEC });
    await post(ACCT, id, 'reopen', { reason: 'no' }).expect(400);
    expect((await post(ACCT, id, 'reopen', { reason: 'x'.repeat(301) }).expect(400)).body.problems.reason).toMatch(/under 300/);
    await post(ACCT, id, 'reopen', { reason: 'Amount was wrong' }).expect(200);
    expect((await stored(id)).status).toBe('waiting');
  });

  it('answers 500 when a decision cannot be saved, and 409 when the row moved', async () => {
    const id = await raw();
    const { StaleExpenseError } = await import('../db/cardReceipts/types.ts');
    over.fns.changeExpense = async () => { throw new StaleExpenseError(); };
    await post(ACCT, id, 'approve').expect(409);
    over.fns.changeExpense = async () => { throw new Error('down'); };
    await post(ACCT, id, 'approve').expect(500);
    over.fns.changeExpense = async () => null;
    await post(ACCT, id, 'approve').expect(404);
  });
});

const pname = (n: number) => `img_17000000000${String(n).padStart(2, '0')}_0123456789abcdef012345${String(n).padStart(2, '0')}.webp`;
const putFile = (name: string, uploader: string, over: Loose = {}) => files.set(`private/CardReceipts/${name}`, { body: Buffer.from('IMG'), contentType: 'image/webp', metadata: { uploader }, ...over });
const addr = (name: string) => `/api/card-receipts/files/${name}`;

describe('a private receipt file: who may open it', () => {
  it('404s a name that is not a receipt, a missing file, and a closed store', async () => {
    await as(REP).get('/files/notes.txt').expect(404);
    await as(REP).get(`/files/${pname(1)}`).expect(404);
    putFile(pname(1), ids.rep);
    storeOff.on = true;
    await as(REP).get(`/files/${pname(1)}`).expect(404);
  });

  it('opens a file nobody holds yet only for its uploader, and says what it is', async () => {
    putFile(pname(2), ids.rep, { contentType: 'text/html' });
    await as(MANAGER).get(`/files/${pname(2)}`).expect(404);
    const res = await as(REP).get(`/files/${pname(2)}`).expect(200);
    expect(res.headers['content-type']).toMatch(/octet-stream/);
    putFile(pname(3), ids.rep, { contentType: 'application/pdf' });
    expect((await as(REP).get(`/files/${pname(3)}`).expect(200)).headers['content-type']).toMatch(/pdf/);
  });

  it('opens a held file for the holder, View all, the team, an approver, the person asked — and nobody else', async () => {
    putFile(pname(4), ids.rep);
    const id = await raw({ receiptUrl: addr(pname(4)), location: 'Seattle' });
    await as(REP).get(`/files/${pname(4)}`).expect(200);
    await as(ACCT).get(`/files/${pname(4)}`).expect(200);
    await as(NOBODY).get(`/files/${pname(4)}`).expect(403);
    await as(OPEN()).get(`/files/${pname(4)}`).expect(404);
    await as(DIRECTOR).get(`/files/${pname(4)}`).expect(200);
    await as(MANAGER).get(`/files/${pname(4)}`).expect(404);
    const viewAll = OPEN(['view_all_card_receipts']);
    await as(viewAll).get(`/files/${pname(4)}`).expect(200);
    await as({ ...OPEN(['view_branch_card_receipts']), id: ids.director, location: 'Seattle' }).get(`/files/${pname(4)}`).expect(404);
    const asked = { id: newId(), role: 'sales_rep', permissions: [USE] };
    await CardExpense.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { ask: { to: asked.id, toName: 'X', question: 'Q?' } } });
    await as(asked).get(`/files/${pname(4)}`).expect(200);
    // An Admin's own receipt stays with Accounting and Admins, even for View all.
    putFile(pname(5), ids.admin1);
    await raw({ userId: ids.admin1, receiptUrl: addr(pname(5)) });
    await as(viewAll).get(`/files/${pname(5)}`).expect(404);
    await as(ADMIN2).get(`/files/${pname(5)}`).expect(200);
  });

  it('answers 500 when the store fails', async () => {
    quiet();
    const real = fakeStore.get;
    (fakeStore as Loose).get = async () => { throw new Error('down'); };
    await as(REP).get(`/files/${pname(6)}`).expect(500);
    (fakeStore as Loose).get = real;
  });
});

describe('near receipts, use-receipt, void and delete', () => {
  beforeEach(() => { quiet(); });

  it('looks for the holder\'s own receipts near a charge', async () => {
    await as(REP).get(`/expenses/${BAD}/near-receipts`).expect(404);
    await as(REP).get(`/expenses/${GONE()}/near-receipts`).expect(404);
    const id = await raw();
    await as(MANAGER).get(`/expenses/${id}/near-receipts`).expect(404);
    expect((await as(REP).get(`/expenses/${id}/near-receipts`).expect(200)).body).toEqual({ charge: null, receipts: [] });
    hk.near = async () => ({ charge: { reference: 'R' }, receipts: [] });
    expect((await as(REP).get(`/expenses/${id}/near-receipts`).expect(200)).body.charge.reference).toBe('R');
    hk.near = async () => { throw new Error('down'); };
    await as(REP).get(`/expenses/${id}/near-receipts`).expect(500);
  });

  it('uses a receipt for a charge, or says why not', async () => {
    const charge = await raw({ status: 'missing', receiptUrl: '' });
    const mine = await raw();
    await as(REP).post(`/expenses/${BAD}/use-receipt`, { receiptId: mine }).expect(404);
    await as(REP).post(`/expenses/${charge}/use-receipt`, { receiptId: 'nope' }).expect(400);
    await as(REP).post(`/expenses/${GONE()}/use-receipt`, { receiptId: mine }).expect(404);
    await as(MANAGER).post(`/expenses/${charge}/use-receipt`, { receiptId: mine }).expect(404);
    await as(REP).post(`/expenses/${charge}/use-receipt`, { receiptId: mine }).expect(500);
    hk.hand = async () => ({ receiptId: mine, voided: { id: charge } });
    const ok = await as(REP).post(`/expenses/${charge}/use-receipt`, { receiptId: mine }).expect(200);
    expect(ok.body.replacedMissing).toEqual({ id: charge });
    hk.hand = async () => ({ receiptId: GONE(), voided: null });
    await as(REP).post(`/expenses/${charge}/use-receipt`, { receiptId: mine }).expect(404);
    const { NearMatchError } = await import('../db/cardStatements/hooks.ts');
    hk.hand = async () => { throw new NearMatchError('Too far apart.'); };
    expect((await as(REP).post(`/expenses/${charge}/use-receipt`, { receiptId: mine }).expect(409)).body.message).toBe('Too far apart.');
  });

  it('voids with a reason: the holder before approval, anyone\'s with Void any, never a statement charge', async () => {
    const voider = OPEN(['void_any_card_receipt']);
    await as(REP).post(`/expenses/${BAD}/void`, { reason: 'dup' }).expect(404);
    const id = await raw();
    await as(REP).post(`/expenses/${id}/void`, {}).expect(400);
    await as(REP).post(`/expenses/${GONE()}/void`, { reason: 'dup' }).expect(404);
    await as(MANAGER).post(`/expenses/${id}/void`, { reason: 'dup' }).expect(404);
    const approved = await raw({ approval: DEC });
    expect((await as(REP).post(`/expenses/${approved}/void`, { reason: 'dup' }).expect(409)).body.message).toMatch(/Someone has approved/);
    const done = await raw({ status: 'approved' });
    expect((await as(REP).post(`/expenses/${done}/void`, { reason: 'dup' }).expect(409)).body.message).toMatch(/approved, so/);
    expect((await as(voider).post(`/expenses/${done}/void`, { reason: 'dup', expectedUpdatedAt: '2020-01-01' }).expect(409)).body.changed).toBe(true);
    matched.add(id);
    await as(REP).post(`/expenses/${id}/void`, { reason: 'dup' }).expect(409);
    const missing = await raw({ status: 'missing', receiptUrl: '' });
    matched.add(missing);
    expect((await as(REP).post(`/expenses/${missing}/void`, { reason: 'dup' }).expect(409)).body.message).toMatch(/removed by Accounting/);
    matched.clear();
    await as(REP).post(`/expenses/${id}/void`, { reason: 'dup' }).expect(200);
    expect((await as(REP).post(`/expenses/${id}/void`, { reason: 'dup' }).expect(200)).body.alreadyVoided).toBe(true);
    await as(voider).post(`/expenses/${done}/void`, { reason: 'wrong card' }).expect(200);
    const { StaleExpenseError } = await import('../db/cardReceipts/types.ts');
    const again = await raw();
    over.fns.changeExpense = async () => null;
    await as(REP).post(`/expenses/${again}/void`, { reason: 'dup' }).expect(404);
    over.fns.changeExpense = async () => { throw new StaleExpenseError(); };
    await as(REP).post(`/expenses/${again}/void`, { reason: 'dup' }).expect(409);
    over.fns.changeExpense = async () => { throw new Error('down'); };
    await as(REP).post(`/expenses/${again}/void`, { reason: 'dup' }).expect(500);
  });

  it('deletes with a reason, and says why it will not', async () => {
    const del = (id: string, body: Loose = {}) => as(ACCT).del(`/expenses/${id}`, body);
    await del(BAD, { reason: 'duplicate upload' }).expect(404);
    const id = await raw();
    await del(id, { reason: 'no' }).expect(400);
    await del(GONE(), { reason: 'duplicate upload' }).expect(404);
    matched.add(id);
    await del(id, { reason: 'duplicate upload' }).expect(409);
    matched.clear();
    const { StaleExpenseError } = await import('../db/cardReceipts/types.ts');
    over.fns.deleteExpense = async () => false;
    await del(id, { reason: 'duplicate upload' }).expect(404);
    over.fns.deleteExpense = async () => { throw new StaleExpenseError(); };
    await del(id, { reason: 'duplicate upload' }).expect(409);
    over.fns.deleteExpense = async () => { throw new Error('down'); };
    await del(id, { reason: 'duplicate upload' }).expect(500);
    over.fns = {};
    expect((await del(id, { reason: 'duplicate upload' }).expect(200)).body.deleted).toBe(true);
    const missing = await raw({ status: 'missing', receiptUrl: '' });
    matched.add(missing);
    await del(missing, { reason: 'duplicate upload' }).expect(200);
  });
});

describe('filling in details and "no receipt needed"', () => {
  beforeEach(async () => { quiet(); await seed(); });
  const MARKER = { id: newId(), role: 'manager', permissions: [...switchesFor('manager'), USE, 'mark_no_receipt'] };
  const statementRow = (over: Loose = {}) => raw({ statementKind: 'fee', receiptUrl: '', category: '', ...over });
  const put = (user: Loose, id: string, body: Loose = {}) => as(user).put(`/expenses/${id}/details`, body);

  it('fills a statement row\'s category, and refuses what is not Accounting\'s to fill', async () => {
    await put(ACCT, BAD).expect(404);
    await put(ACCT, await raw()).expect(403);
    await put(ACCT, await raw({ userId: ids.acct, statementKind: 'fee' })).expect(403);
    await put(ACCT, await raw({ status: 'approved', statementKind: 'fee' })).expect(409);
    const id = await statementRow();
    expect((await put(ACCT, id, { note: 'x'.repeat(501) }).expect(400)).body.problems.note).toBeTruthy();
    await put(ACCT, id, { category: 'nonsense' }).expect(400);
    await put(ACCT, id, { category: 'customer_lunch', customerId: newId() }).expect(400);
    expect((await put(ACCT, id, { category: 'fuel' }).expect(200)).body.expense.category).toBe('fuel');
    expect((await put(ACCT, id, { category: 'fuel' }).expect(200)).body.unchanged).toBe(true);
    const withCustomer = await statementRow({ category: 'customer_lunch', customerId: CUSTOMER, customerName: 'Cascade Countertops' });
    expect((await put(ACCT, withCustomer, { category: 'customer_lunch', customerId: CUSTOMER, note: 'lunch' }).expect(200)).body.expense.note).toBe('lunch');
    const other = await statementRow();
    expect((await put(ACCT, other, { category: 'customer_lunch', customerId: CUSTOMER, note: 'again' }).expect(200)).body.expense.customerName).toBe('Cascade Countertops');
  });

  it('manages the list of reasons', async () => {
    const list = (await as(ACCT).get('/no-receipt-reasons').expect(200)).body.reasons;
    expect(list.length).toBeGreaterThan(0);
    await as(ACCT).post('/no-receipt-reasons', { label: '' }).expect(400);
    const added = await as(ACCT).post('/no-receipt-reasons', { label: 'Parking meter', needsDetail: false }).expect(201);
    await as(ACCT).patch('/no-receipt-reasons/reorder', { ids: ['x'] }).expect(400);
    await as(ACCT).patch('/no-receipt-reasons/reorder', { ids: 'nope' }).expect(400);
    const all = (await as(ACCT).get('/no-receipt-reasons').expect(200)).body.reasons.map((r: Loose) => r.id).reverse();
    expect((await as(ACCT).patch('/no-receipt-reasons/reorder', { ids: all }).expect(200)).body.reasons[0].id).toBe(all[0]);
    await as(ACCT).put('/no-receipt-reasons/nope', { label: 'X' }).expect(404);
    await as(ACCT).put(`/no-receipt-reasons/${added.body.reason.id}`, { label: '' }).expect(400);
    const hidden = await as(ACCT).put(`/no-receipt-reasons/${added.body.reason.id}`, { active: false }).expect(200);
    expect(hidden.body.reason.active).toBe(false);
    for (let n = 0; n < 45; n += 1) { if ((await as(ACCT).post('/no-receipt-reasons', { label: `Reason ${n}` })).status !== 201) break; }
    expect((await as(ACCT).post('/no-receipt-reasons', { label: 'One more' }).expect(400)).body.message).toMatch(/as many reasons/);
  });

  it('marks a charge no receipt needed and takes it back', async () => {
    const reasons = (await as(ACCT).get('/no-receipt-reasons').expect(200)).body.reasons;
    const plain = reasons.find((r: Loose) => !r.needsDetail);
    const detail = reasons.find((r: Loose) => r.needsDetail);
    const id = await raw({ receiptUrl: '', approval: DEC });
    const mark = (user: Loose, target: string, body: Loose = {}) => as(user).post(`/expenses/${target}/no-receipt`, body);
    await mark(MARKER, BAD, {}).expect(404);
    await mark(MARKER, await raw({ userId: MARKER.id, receiptUrl: '' }), { reason: plain.name, category: 'fuel' }).expect(403);
    await mark(MARKER, await raw({ voidedAt: new Date(), receiptUrl: '' }), { reason: plain.name }).expect(403);
    await mark(MARKER, await raw(), { reason: plain.name, category: 'fuel' }).expect(409);
    await mark(MARKER, id, { reason: 'nope', category: 'fuel' }).expect(400);
    await mark(MARKER, id, { reason: detail.name, category: 'fuel' }).expect(400);
    await mark(MARKER, id, { reason: plain.name, category: 'nonsense' }).expect(400);
    await mark(MARKER, id, { reason: plain.name, category: 'customer_lunch' }).expect(400);
    const ok = await mark(MARKER, id, { reason: plain.name, category: 'fuel' }).expect(200);
    expect(ok.body.expense.status).toBe('waiting');
    expect((await stored(id)).approval ?? null).toBeNull();
    const undo = (user: Loose, target: string) => as(user).post(`/expenses/${target}/no-receipt/undo`, {});
    await undo(MARKER, BAD).expect(404);
    await undo(MARKER, await raw({ userId: MARKER.id })).expect(403);
    await undo(MARKER, await raw({ voidedAt: new Date() })).expect(403);
    await undo(MARKER, await raw()).expect(409);
    await undo(MARKER, id).expect(200);
    expect((await stored(id)).noReceipt ?? null).toBeNull();
  });
});

describe('the list and the exports', () => {
  beforeEach(() => { quiet(); });
  const list = (user: Loose, q: string) => as(user).get(`/expenses?${q}`);
  const exp = (user: Loose, q: string) => as(user).get(`/expenses/export?${q}`);

  it('shows records that were saved with almost nothing on them', async () => {
    const card = (await CompanyCard.findOne({ label: 'MARU92069' }).lean())!;
    await CardExpense.collection.insertMany([
      { _id: new mongoose.Types.ObjectId(), userId: ids.rep, date: '2026-10-03', month: '2026-10' },
      { _id: new mongoose.Types.ObjectId(), userId: 'not-hex', date: '2026-10-03', month: '2026-10', cents: 100, ask: {}, approval: {}, secondApproval: {}, sentBack: {}, voidedAt: new Date(), noReceipt: { reason: 'r' }, addedById: ids.acct, createdBy: 'Ann', attendees: ['a'], history: [{ at: new Date() }] },
      { _id: new mongoose.Types.ObjectId(), date: '2026-10-03', month: '2026-10', cents: 100 },
      { _id: new mongoose.Types.ObjectId(), userId: ids.rep, cardId: String(card._id), date: '2026-11-10', month: '2026-11', cents: 100, status: 'waiting', statementKind: 'fee', location: 'Seattle' },
      { _id: new mongoose.Types.ObjectId(), userId: ids.rep, cardId: String(card._id), date: '2026-10-01', month: '2026-10', cents: 100 }
    ]);
    const res = await list(ACCT, 'scope=all&month=2026-10').expect(200);
    expect(res.body.expenses.length).toBe(4);
    hk.linked = async () => new Set<string>();
    const nov = await list(ACCT, 'scope=all&month=2026-11').expect(200);
    expect(nov.body.expenses[0].onStatement).toBe(false);
    const oct = await list(ACCT, 'scope=all&month=2026-10').expect(200);
    expect(oct.body.expenses.some((e: Loose) => e.onStatement === null)).toBe(true);
    hk.linked = async () => new Set<string>(nov.body.expenses.map((e: Loose) => String(e.id).toLowerCase()));
    expect((await list(ACCT, 'scope=all&month=2026-11').expect(200)).body.expenses[0].onStatement).toBe(true);
  });

  it('refuses the periods and scopes it cannot answer', async () => {
    await list(ACCT, 'scope=all').expect(400);
    await list(ACCT, 'scope=all&month=2026-13').expect(400);
    await list(ACCT, 'scope=all&from=2026-10-01&to=2026-09-01').expect(400);
    await list(ACCT, 'scope=all&from=2026-10-01&to=2026-10-31').expect(200);
    await list(REP, 'scope=all&month=2026-10').expect(403);
    // A statement month needs no bank any more (2026-12-18, both banks): without one it is read as both, and here (MongoDB) can't be answered.
    await list(ACCT, 'statementMonth=2026-10').expect(503);
    await list(ACCT, 'bank=amex').expect(400);                          // a bank alone is not a period
    await list(ACCT, 'statementMonth=2026-10&bank=visa').expect(400);   // a bank that doesn't exist
    await list(ACCT, 'statementMonth=2026-13').expect(400);
    await list(REP, 'statementMonth=2026-10&bank=amex').expect(403);
    await list(ACCT, 'statementMonth=2026-10&bank=amex').expect(503);
    await list(ACCT, 'statementMonth=2026-10&bank=amex&scope=todo').expect(200);
    await list(ACCT, 'scope=waiting').expect(200);
    await list(REP, 'scope=mine&month=2026-10').expect(200);
  });

  it('shows a team its own receipts and truncates a very long list', async () => {
    await raw({ userId: ids.manager });
    const branch = { ...MANAGER, permissions: [USE, 'view_branch_card_receipts'] };
    const team = await list(branch, 'scope=all&month=2026-10').expect(200);
    expect(Array.isArray(team.body.expenses)).toBe(true);
    const row = { _id: new mongoose.Types.ObjectId(), userId: ids.rep, date: '2026-10-03', month: '2026-10', cents: 1 };
    over.fns.listExpenses = async () => Array.from({ length: 20000 }, () => row);
    expect((await list(ACCT, 'scope=all&month=2026-10').expect(200)).body.truncated).toBe(true);
  });

  it('answers 500 when the list or export cannot be read', async () => {
    over.fns.listExpenses = async () => { throw new Error('down'); };
    await list(ACCT, 'scope=all&month=2026-10').expect(500);
    await exp(ACCT, 'month=2026-10').expect(500);
  });

  it('exports one period for what the caller may see', async () => {
    await raw();
    await exp(ACCT, 'bank=zzz').expect(400);
    await exp(ACCT, 'month=bad').expect(400);
    await exp(OPEN(['export_card_receipts']), '').expect(403);
    await exp(ACCT, 'from=2026-10-01&to=2026-09-01').expect(400);
    expect((await exp(ACCT, 'from=2026-10-01&to=2026-10-31').expect(200)).body.expenses.length).toBe(1);
    expect((await exp(ACCT, '').expect(200)).body.expenses.length).toBe(1);
    expect((await exp(ACCT, 'month=2026-10&bank=encore').expect(200)).body.expenses.length).toBe(0);
    expect((await exp(OPEN(['export_card_receipts']), 'month=2026-10').expect(200)).body.expenses.length).toBe(0);
    const branch = { ...MANAGER, permissions: [USE, 'export_card_receipts', 'view_branch_card_receipts'] };
    await exp(branch, 'month=2026-10').expect(200);
    const rep = { ...REP, permissions: [USE, 'export_card_receipts'] };
    expect((await exp(rep, 'month=2026-10').expect(200)).body.expenses.length).toBe(1);
  });

  it('exports by statement month only with the Amex check, and adds each receipt\'s month', async () => {
    await exp(ACCT, 'statementMonth=bad').expect(400);
    await exp(OPEN(['export_card_receipts']), 'statementMonth=2026-10&bank=amex').expect(403);
    await exp(ACCT, 'statementMonth=2026-10&bank=amex').expect(503);
    await raw();
    hk.months = async () => null;
    expect((await exp(ACCT, 'month=2026-10').expect(200)).body.expenses[0].statementMonth).toBeUndefined();
    hk.months = async () => new Map<string, string>();
    expect((await exp(ACCT, 'month=2026-10').expect(200)).body.expenses[0].statementMonth).toBe('');
    hk.months = async (...a: unknown[]) => new Map((a[0] as string[]).map((id) => [id.toLowerCase(), '2026-10']));
    expect((await exp(ACCT, 'month=2026-10').expect(200)).body.expenses[0].statementMonth).toBe('2026-10');
  });
});

describe('uploading a receipt file', () => {
  beforeEach(() => { quiet(); });
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const send = (user: Loose, body: Loose) => as(user).post('/attachments', body);

  it('refuses a file that is too big, not a photo or PDF, or not really a PDF', async () => {
    expect((await send(REP, { data: `data:image/png;base64,${'A'.repeat(14_000_001)}` }).expect(413)).body.message).toMatch(/too large/);
    await send(REP, { data: `data:application/pdf;base64,${'A'.repeat(28_000_001)}` }).expect(413);
    await send(REP, { data: 'hello' }).expect(400);
    await send(REP, {}).expect(400);
    await send(REP, { data: 'data:application/pdf;base64,AAAA' }).expect(400);
  });

  it('answers 502 when the file cannot be stored', async () => {
    proc.mode = 'data';
    await send(REP, { data: png }).expect(502);
    proc.mode = 'throw';
    await send(REP, { data: png }).expect(502);
  });

  it('says when the same photo is already on a receipt, in detail only to someone who may see it', async () => {
    const hash = 'a'.repeat(64);
    const hash2 = 'b'.repeat(64);
    const mine = await raw({ receiptHash: hash });
    await raw({ userId: ids.admin1, holderName: 'Ada Min', receiptHash: hash2 });
    const same = await send(REP, { data: png, hash }).expect(200);
    expect(same.body.duplicate).toMatchObject({ seen: true, own: true, merchant: 'Shell' });
    expect((await send(REP, { data: png, hash, except: mine }).expect(200)).body.duplicate).toBeNull();
    expect((await send(REP, { data: png, hash: hash2 }).expect(200)).body.duplicate).toEqual({ seen: false });
    over.fns.expensesWithReceiptHash = async () => { throw new Error('down'); };
    expect((await send(REP, { data: png, hash }).expect(200)).body.duplicate).toBeNull();
  });
});
