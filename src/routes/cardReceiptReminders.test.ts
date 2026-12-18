import type { Loose } from '../types/records.ts';
// Send reminder (src/routes/cardReceiptReminders.ts) against a throwaway in-memory MongoDB, with fake senders:
// one email and push per person for all their receipts, skips with their reasons, the history line, the
// once-a-day stamp, updatedAt left alone, the switch, and a manager limited to their team.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { switchesFor } from '../testing/receiptSwitches.ts';

const { default: createRemindersRouter } = await import('./cardReceiptReminders.ts');
const { CardExpense } = await import('../models/CardReceipts.ts');
const { default: User } = await import('../models/User.ts');
const { default: Role } = await import('../models/Role.ts');
const { CompanyCard } = await import('../models/CardReceipts.ts');

let mongo!: MongoMemoryServer;
let app!: import('express').Express;
const emails: { to: string | string[]; subject: string; html: string; cc?: string | string[] }[] = [];
const pushes: { ids: string[]; title: string; body: string }[] = [];
let failEmail = false;
let throwEmail = false;
const flush = () => new Promise((r) => setTimeout(r, 20));

const oid = () => new mongoose.Types.ObjectId().toString();
const P = { rep: oid(), rep2: oid(), mgr: oid(), acct: oid(), admin: oid() };
const REMIND = 'send_receipt_reminders';
const ACCT = { id: P.acct, displayName: 'Ann Count', role: 'accounting', permissions: [...switchesFor('accounting'), REMIND] };
const MGR = { id: P.mgr, displayName: 'Dana Whitfield', role: 'manager', location: 'Seattle', assignedLocations: ['Seattle'], permissions: [...switchesFor('manager'), REMIND] };
const NOSWITCH = { ...ACCT, permissions: ['approve_card_receipts'] };
const NOW = new Date('2026-11-23T20:00:00Z');
const OLD = new Date('2026-11-18T19:00:00Z');

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await CardExpense.init();
  app = express();
  app.use(express.json());
  app.use('/api/card-receipts', createRemindersRouter({
    authenticate: (req: Loose, _res: Loose, next: () => void) => { req.user = JSON.parse(req.headers['x-test-user'] || '{}'); req.userId = req.user.id; next(); },
    now: () => NOW,
    senders: {
      sendEmail: async (o) => { if (throwEmail) throw new Error('smtp exploded'); emails.push(o); return failEmail ? { success: false, error: 'down' } : { success: true }; },
      sendPush: async (ids, m) => { pushes.push({ ids, title: m.title, body: m.body }); return { sent: ids.length }; },
      phonesOf: async (ids) => ids.filter((i) => i === P.rep)
    }
  }));
}, 180000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

const exp = { waiting: oid(), missing: oid(), missing2: oid(), approved: oid(), voided: oid(), kent: oid(), remindedToday: oid() };
beforeEach(async () => {
  emails.length = 0; pushes.length = 0; failEmail = false; throwEmail = false;
  await Promise.all([CardExpense, User, CompanyCard, Role].map((M) => (M as Loose).collection.deleteMany({})));
  // Who approves what is the roles' switches (never their names): the seeded ones, as startupSeeds.ts hands them out.
  await Role.collection.insertMany(['sales_rep', 'manager', 'accounting', 'admin'].map((name) => ({ name, displayName: name, permissions: switchesFor(name) })));
  const u = (id: string, f: Loose) => ({ _id: new mongoose.Types.ObjectId(id), password: 'x'.repeat(10), isActive: true, ...f });
  await User.collection.insertMany([
    u(P.rep, { username: 'maria', displayName: 'Maria Lopez', role: 'sales_rep', location: 'Seattle', assignedLocations: ['Seattle'], email: 'maria@x.test' }),
    u(P.rep2, { username: 'ray', displayName: 'Ray Ortiz', role: 'sales_rep', location: 'Kent', assignedLocations: ['Kent'], email: '' }),
    u(P.mgr, { username: 'dana', displayName: 'Dana Whitfield', role: 'manager', location: 'Seattle', assignedLocations: ['Seattle'], email: 'dana@x.test' }),
    u(P.acct, { username: 'ann', displayName: 'Ann Count', role: 'accounting', email: 'ann@x.test' }),
    u(P.admin, { username: 'ada', displayName: 'Ada Min', role: 'admin', assignedLocations: ['*'], email: 'ada@x.test' })
  ]);
  const base = { userId: P.rep, holderName: 'Maria Lopez', cardLabel: 'MARU92069', location: 'Seattle', date: '2026-11-18', month: '2026-11',
    cents: 6120, category: '', receiptUrl: '', status: 'missing', approval: null, voidedAt: null, history: [], createdAt: OLD, updatedAt: OLD };
  const e = (id: string, f: Loose) => ({ ...base, _id: new mongoose.Types.ObjectId(id), ...f });
  await CardExpense.collection.insertMany([
    e(exp.waiting, { merchant: 'Hilton', status: 'waiting', cents: 900, category: 'fuel', history: [{ at: OLD, by: 'Maria Lopez', action: 'added', changes: '' }] }),
    e(exp.missing, { merchant: 'Shell' }),
    e(exp.missing2, { merchant: 'Chevron', cents: 4000 }),
    e(exp.approved, { merchant: 'Office Depot', status: 'approved' }),
    e(exp.voided, { merchant: 'Lyft', voidedAt: OLD }),
    e(exp.kent, { merchant: 'Arco', userId: P.rep2, holderName: 'Ray Ortiz', location: 'Kent' }),
    e(exp.remindedToday, { merchant: 'Subway', reminders: { lastDay: '2026-11-23' } })
  ]);
});

const as = (user: Loose) => ({
  remind: (body: Loose) => request(app).post('/api/card-receipts/expenses/remind').set('x-test-user', JSON.stringify(user)).send(body)
});
const body = (ids: string[], over: Loose = {}) => ({ ids, to: { holder: true }, email: true, push: true, ...over });

describe('POST /expenses/remind', () => {
  it('says which bank each charge is on, from its card', async () => {
    const cardId = oid();
    await (CompanyCard as Loose).collection.insertOne({ _id: new mongoose.Types.ObjectId(cardId), userId: P.rep, label: 'MARU9206', issuer: 'encore', lastDigits: '9206', active: true });
    await CardExpense.collection.updateOne({ _id: new mongoose.Types.ObjectId(exp.missing) }, { $set: { cardId } });
    await as(ACCT).remind(body([exp.missing, exp.missing2], { push: false })).expect(200);
    await flush();
    expect(emails).toHaveLength(1);
    const html = emails[0]!.html;
    expect(html).toContain('Encore · 1 receipt');
    expect(html).toContain('Other cards · 1 receipt'); // Chevron has no card: no bank is claimed
  });

  it('needs the switch', async () => {
    await as(NOSWITCH).remind(body([exp.missing])).expect(403);
    await as({}).remind(body([exp.missing])).expect(403);
  });

  it('checks the body', async () => {
    const res = await as(ACCT).remind({ ids: [], to: {}, email: false, push: false }).expect(400);
    expect(Object.keys(res.body.problems)).toEqual(expect.arrayContaining(['ids', 'to', 'how']));
  });

  it('treats an Admin’s own receipt as not found for a manager, in the send and in the preview, but not for Accounting', async () => {
    const mine = oid();
    await CardExpense.collection.insertOne({ _id: new mongoose.Types.ObjectId(mine), userId: P.admin, holderName: 'Ada Min', cardLabel: 'ADA11111', location: 'Seattle', date: '2026-11-18', month: '2026-11',
      merchant: 'Costco', cents: 41200, category: '', receiptUrl: '', status: 'missing', approval: null, voidedAt: null, history: [], createdAt: OLD, updatedAt: OLD });
    const MGR_ALL = { ...MGR, assignedLocations: ['Seattle', '*'] };
    const sent = await as(MGR_ALL).remind(body([mine])).expect(200);
    expect(sent.body.sent).toEqual({ people: 0, receipts: 0 });
    expect(sent.body.skipped).toEqual([{ id: mine, merchant: '', reason: 'Not found.' }]);
    const seen = await request(app).post('/api/card-receipts/expenses/remind/preview').set('x-test-user', JSON.stringify(MGR_ALL)).send({ ids: [mine] }).expect(200);
    expect(JSON.stringify(seen.body)).not.toContain('Costco');
    expect(JSON.stringify(seen.body)).toContain('Not found.');
    await flush();
    expect(emails).toHaveLength(0);
    const acct = await as(ACCT).remind(body([mine])).expect(200);
    expect(acct.body.skipped.map((x: Loose) => x.reason)).not.toContain('Not found.');
  });

  it('sends one email to everyone and one push per person for all their receipts, and skips with reasons', async () => {
    const ids = [exp.missing, exp.missing2, exp.approved, exp.voided, exp.remindedToday, oid()];
    const res = await as(ACCT).remind(body(ids, { message: 'Please upload these today' })).expect(200);
    expect(res.body.sent).toEqual({ people: 1, receipts: 2 });
    expect(res.body.skipped).toEqual([
      { id: exp.approved, merchant: 'Office Depot', reason: 'It’s already approved.' },
      { id: exp.voided, merchant: 'Lyft', reason: 'It was voided.' },
      { id: exp.remindedToday, merchant: 'Subway', reason: 'A reminder was already sent today.' },
      { id: ids[5], merchant: '', reason: 'Not found.' }
    ]);
    expect(res.body.noEmail).toEqual([]);
    expect(res.body.noPhone).toEqual([]);
    await flush();
    expect(emails).toHaveLength(1);
    expect(emails[0]!.to).toBe('maria@x.test');
    expect(emails[0]!.cc).toBe('ann@x.test');
    expect(emails[0]!.subject).toBe('Pending CC Receipts on 11-18-2026');
    expect(emails[0]!.html).toContain('Hi Maria,');
    expect(emails[0]!.html).toContain('Ann Count sent you a reminder.');
    expect(emails[0]!.html).toContain('<strong style="font-weight:700;color:#0f172a">2 CC Receipts</strong> still pending from 11-18-2026.');
    expect(emails[0]!.html).toContain('Please upload these today');
    expect(pushes).toEqual([{ ids: [P.rep], title: 'Receipt reminder', body: '2 charges need a receipt (from Ann Count)' }]);
  });

  it('leaves out the people taken out, and says who got it and how', async () => {
    const res = await as(ACCT).remind(body([exp.waiting], { to: { holder: true, managers: true }, exclude: [P.mgr] })).expect(200);
    expect(res.body.sent).toEqual({ people: 1, receipts: 1 });
    expect(res.body.reached).toEqual([{ id: P.rep, name: 'Maria Lopez', label: 'Cardholder', email: true, phone: true }]);
    expect(res.body.copied).toBe(true);
    await flush();
    expect(emails.map((m) => m.to)).toEqual(['maria@x.test']);
    const saved = (await CardExpense.findById(exp.waiting).lean()) as Loose;
    expect(saved.history[1].changes).toBe('to Maria Lopez · email + phone');
  });

  it('skips a receipt when everyone in the groups was taken out', async () => {
    const res = await as(ACCT).remind(body([exp.waiting], { to: { managers: true }, exclude: [P.mgr] })).expect(200);
    expect(res.body.sent).toEqual({ people: 0, receipts: 0 });
    expect(res.body.skipped[0].reason).toBe('Everyone in the groups you picked was taken out.');
    expect(res.body.reached).toEqual([]);
    expect(emails).toHaveLength(0);
    const saved = (await CardExpense.findById(exp.waiting).lean()) as Loose;
    expect(saved.reminders ?? {}).toEqual({});
  });

  it('sends to someone added by hand, with the groups', async () => {
    const res = await as(ACCT).remind(body([exp.waiting], { to: { holder: true }, extra: [P.admin] })).expect(200);
    expect(res.body.sent).toEqual({ people: 2, receipts: 1 });
    expect(res.body.reached.map((r: Loose) => r.id).sort()).toEqual([P.rep, P.admin].sort());
    await flush();
    expect(emails).toHaveLength(1); // one email to both, not one each: the Admin has to approve it, the cardholder is copied
    expect(emails[0]!.to).toBe('ada@x.test');
    expect(emails[0]!.cc).toEqual(['maria@x.test', 'ann@x.test']);
    expect(emails[0]!.subject).toBe('Maria Lopez · Pending CC Receipts on 11-18-2026');
  });

  it('sends to only the people added when no group is ticked', async () => {
    const res = await as(ACCT).remind(body([exp.waiting], { to: {}, extra: [P.admin] })).expect(200);
    expect(res.body.sent).toEqual({ people: 1, receipts: 1 });
    await flush();
    expect(emails.map((m) => m.to)).toEqual(['ada@x.test']);
  });

  it('a manager can only add their own team; others are dropped, and never the sender or the shared admin', async () => {
    const shared = oid();
    await User.collection.insertOne({ _id: new mongoose.Types.ObjectId(shared), username: 'admin', displayName: 'Admin', role: 'admin', isActive: true, password: 'x'.repeat(10), email: 'shared@x.test', assignedLocations: ['*'] });
    const res = await as(ACCT).remind(body([exp.waiting], { to: {}, extra: [shared, P.acct] })).expect(200);
    expect(res.body.sent).toEqual({ people: 0, receipts: 0 });
    emails.length = 0;
    const mgr = await as(MGR).remind(body([exp.missing], { to: { holder: true }, extra: [P.rep2, P.mgr] })).expect(200);
    expect(mgr.body.reached.map((r: Loose) => r.id)).toEqual([P.rep]);
    await flush();
    expect(emails.map((m) => m.to)).toEqual(['maria@x.test']);
  });

  it('checks the people added', async () => {
    const res = await as(ACCT).remind(body([exp.waiting], { extra: 'nope' })).expect(400);
    expect(Object.keys(res.body.problems)).toContain('extra');
  });

  it('writes the history line and the once-a-day stamp without moving updatedAt', async () => {
    await as(ACCT).remind(body([exp.waiting], { to: { holder: true, managers: true }, push: false, message: 'Thanks' })).expect(200);
    const saved = (await CardExpense.findById(exp.waiting).lean()) as Loose;
    expect(new Date(saved.updatedAt).getTime()).toBe(OLD.getTime());
    expect(saved.reminders).toEqual({ lastDay: '2026-11-23', lastAt: NOW.toISOString(), lastBy: P.acct, lastByName: 'Ann Count' });
    expect(saved.history).toHaveLength(2);
    expect(saved.history[1]).toMatchObject({ by: 'Ann Count', action: 'sent a reminder', changes: 'to Maria Lopez, Dana Whitfield · email · “Thanks”' });
    // A second try the same day is skipped and sends nothing.
    emails.length = 0;
    const again = await as(ACCT).remind(body([exp.waiting])).expect(200);
    expect(again.body.sent).toEqual({ people: 0, receipts: 0 });
    expect(again.body.skipped[0].reason).toBe('A reminder was already sent today.');
    await flush();
    expect(emails).toHaveLength(0);
  });

  it('reminds whoever still has to approve a waiting receipt, never the sender', async () => {
    const res = await as(ACCT).remind(body([exp.waiting], { to: { approvers: true } })).expect(200);
    expect(res.body.sent).toEqual({ people: 1, receipts: 1 }); // Accounting (the sender) and the Admin → only the Admin
    expect(res.body.noPhone).toEqual(['Ada Min']);
    await flush();
    expect(emails.map((e) => e.to)).toEqual(['ada@x.test']);
  });

  it('a manager reminds about their team only; who has no email or phone is named', async () => {
    const res = await as(MGR).remind(body([exp.missing, exp.kent], { to: { holder: true, accounting: true } })).expect(200);
    expect(res.body.skipped).toEqual([{ id: exp.kent, merchant: 'Arco', reason: 'Not on your team.' }]);
    expect(res.body.sent).toEqual({ people: 2, receipts: 1 });
    expect(res.body.noPhone).toEqual(['Ann Count']);
    // Ray has neither an email address nor a phone: nothing can reach him, so it isn't "sent" and isn't stamped.
    const acctRes = await as(ACCT).remind(body([exp.kent])).expect(200);
    expect(acctRes.body.sent).toEqual({ people: 0, receipts: 0 });
    expect(acctRes.body.skipped[0].reason).toMatch(/Ray Ortiz has no email address or phone with the app/);
    expect(acctRes.body.noContact).toEqual(['Ray Ortiz']);
    expect(((await CardExpense.findById(exp.kent).lean()) as Loose).reminders ?? {}).toEqual({});
  });

  it('a receipt with nobody to remind is skipped, not stamped', async () => {
    const res = await as(ACCT).remind(body([exp.missing], { to: { managers: true }, email: true, push: false, ids: [exp.kent] })).expect(200);
    expect(res.body.skipped).toEqual([{ id: exp.kent, merchant: 'Arco', reason: 'Nobody to remind.' }]);
    expect(((await CardExpense.findById(exp.kent).lean()) as Loose).reminders ?? {}).toEqual({});
  });
  it('says so when the sender is the only person in the groups picked', async () => {
    const res = await as(ACCT).remind(body([exp.missing], { to: { accounting: true } })).expect(200);
    expect(res.body.sent).toEqual({ people: 0, receipts: 0 });
    expect(res.body.skipped[0].reason).toMatch(/only person in the groups you picked/);
    expect(((await CardExpense.findById(exp.missing).lean()) as Loose).reminders ?? {}).toEqual({});
  });
});

describe('what the answer says happened', () => {
  it('a send that gets through nowhere is not "reminded": the day is freed and a line says so', async () => {
    failEmail = true;
    const res = await as(ACCT).remind(body([exp.missing], { push: false, to: { managers: true } })).expect(200);
    expect(res.body.sent).toEqual({ people: 0, receipts: 0 });
    expect(res.body.skipped[0].reason).toMatch(/could not be sent/);
    const saved = (await CardExpense.findById(exp.missing).lean()) as Loose;
    expect(saved.reminders.lastDay).toBe('');
    expect(saved.history.at(-1)).toMatchObject({ action: 'reminder not delivered' });
    failEmail = false;
    const again = await as(ACCT).remind(body([exp.missing], { push: false, to: { managers: true } })).expect(200);
    expect(again.body.sent).toEqual({ people: 1, receipts: 1 });
  });
});

describe('POST /expenses/remind/preview', () => {
  const preview = (user: Loose, ids: string[]) => request(app).post('/api/card-receipts/expenses/remind/preview').set('x-test-user', JSON.stringify(user)).send({ ids });

  it('needs the switch and a receipt', async () => {
    await preview(NOSWITCH, [exp.missing]).expect(403);
    await preview(ACCT, []).expect(400);
  });

  it('leaves out receipts the send would skip, and says why', async () => {
    const res = await preview(ACCT, [exp.missing, exp.approved, exp.remindedToday]).expect(200);
    expect(res.body.skipped.map((x: Loose) => x.reason)).toEqual(['It’s already approved.', 'A reminder was already sent today.']);
    expect(res.body.groups.holder.names).toEqual(['Maria Lopez']);
    const mgrRes = await preview(MGR, [exp.kent]).expect(200);
    expect(mgrRes.body.skipped[0].reason).toBe('Not on your team.');
    expect(mgrRes.body.groups.holder.names).toEqual([]);
  });

  it('names who each group means and marks the sender, who is never named', async () => {
    const res = await preview(ACCT, [exp.missing]).expect(200);
    expect(res.body.groups.holder).toEqual({ names: ['Maria Lopez'], ids: [P.rep], self: false });
    expect(res.body.groups.managers.names).toEqual(['Dana Whitfield']);
    expect(res.body.groups.accounting).toEqual({ names: [], ids: [], self: true });
    expect(res.body.groups.admins.names).toEqual(['Ada Min']);
    expect(res.body.contact[P.admin]).toEqual({ email: true, phone: false });
    expect(res.body.contact[P.rep]).toEqual({ email: true, phone: true });
  });
});

// The automatic Missing-receipt reminders switch (owner, 2026-11-25): only Accounting and Admins see or change it.
describe('the automatic reminders switch is for whoever gives the Accounting approval', () => {
  const ADMIN = { id: P.admin, displayName: 'Ada Min', role: 'admin', permissions: [...switchesFor('admin')] as string[] };
  const MANAGE_CARDS_ONLY = { id: P.rep, displayName: 'Maria Lopez', role: 'sales_rep', permissions: ['manage_company_cards'] };
  const get = (user: Loose) => request(app).get('/api/card-receipts/auto-reminders').set('x-test-user', JSON.stringify(user));
  const put = (user: Loose, on: unknown) => request(app).put('/api/card-receipts/auto-reminders').set('x-test-user', JSON.stringify(user)).send({ on });

  it('a role with the Accounting approval reads it and turns it on, another turns it off — no Reminders switch is ticked', async () => {
    const on = await put({ ...ACCT, permissions: switchesFor('accounting') }, true).expect(200);
    expect(on.body).toEqual({ on: true });
    expect((await get(ADMIN).expect(200)).body).toEqual({ on: true });
    expect((await put(ADMIN, false).expect(200)).body).toEqual({ on: false });
    expect((await get({ ...ACCT, permissions: switchesFor('accounting') }).expect(200)).body).toEqual({ on: false });
  });

  it('a manager, a rep and a login that only holds Manage cards are refused, for reading and for changing it', async () => {
    for (const who of [MGR, MANAGE_CARDS_ONLY, { ...MANAGE_CARDS_ONLY, role: 'director' }]) {
      await get(who).expect(403);
      await put(who, true).expect(403);
    }
    expect((await get(ADMIN).expect(200)).body).toEqual({ on: false });
  });

  it('refuses a value that is not true or false', async () => {
    await put(ADMIN, 'yes').expect(400);
  });
});

describe('GET /expenses/remind/people', () => {
  const people = (user: Loose) => request(app).get('/api/card-receipts/expenses/remind/people').set('x-test-user', JSON.stringify(user));
  it('needs the switch', async () => {
    await people(NOSWITCH).expect(403);
  });
  it('lists who may be added with how each can be reached, never the sender or the shared admin', async () => {
    await User.collection.insertOne({ _id: new mongoose.Types.ObjectId(), username: 'admin', displayName: 'Admin', role: 'admin', isActive: true, password: 'x'.repeat(10), email: 'shared@x.test' });
    const res = await people(ACCT).expect(200);
    expect(res.body.people.map((p: Loose) => p.name)).toEqual(['Ada Min', 'Dana Whitfield', 'Maria Lopez', 'Ray Ortiz']);
    expect(res.body.people.find((p: Loose) => p.name === 'Maria Lopez')).toMatchObject({ role: 'sales_rep', branch: 'Seattle', email: true, phone: true });
    expect(res.body.people.find((p: Loose) => p.name === 'Ray Ortiz')).toMatchObject({ email: false, phone: false });
  });
  it('a manager sees their team only', async () => {
    const res = await people(MGR).expect(200);
    expect(res.body.people.map((p: Loose) => p.name)).toEqual(['Maria Lopez']);
  });
});

describe('the last corners of the reminder routes', () => {
  const post = (path: string, user: Loose, payload: Loose) => request(app).post(`/api/card-receipts/expenses/${path}`).set('x-test-user', JSON.stringify(user)).send(payload);

  it('a sender known only by _id, and one nobody has on file, still send; the mail is from their own address', async () => {
    const byUnderscore = { _id: P.acct, displayName: 'Ann Count', role: 'accounting', permissions: [...switchesFor('accounting'), REMIND] };
    await post('remind', byUnderscore, body([exp.missing], { push: false })).expect(200);
    const stranger = { id: oid(), displayName: 'Visitor', role: 'accounting', email: 'visitor@x.test', permissions: [...switchesFor('accounting'), REMIND] };
    await post('remind', stranger, body([exp.missing2], { push: false })).expect(200);
    await flush();
    expect(emails.map((m) => m.cc)).toEqual(['ann@x.test', 'visitor@x.test']);
  });

  it('names what is missing when only mail, or only the phone, was asked for', async () => {
    const mailOnly = await post('remind', ACCT, body([exp.kent], { push: false })).expect(200);
    expect(mailOnly.body.skipped[0].reason).toMatch(/no email address, so/);
    const phoneOnly = await post('remind', ACCT, body([exp.kent], { email: false })).expect(200);
    expect(phoneOnly.body.skipped[0].reason).toMatch(/no phone with the app, so/);
  });

  it('a phone-only reminder lists nobody without an email', async () => {
    const res = await post('remind', ACCT, body([exp.missing], { email: false })).expect(200);
    expect(res.body.noEmail).toEqual([]);
  });

  it('a send that throws is reported as not sent', async () => {
    throwEmail = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await post('remind', ACCT, body([exp.missing], { push: false })).expect(200);
    expect(res.body.sent).toEqual({ people: 0, receipts: 0 });
    expect(res.body.skipped[0].reason).toMatch(/could not be sent/);
  });

  it('the preview and the people list refuse a login with no permissions at all, and the preview needs a list of ids', async () => {
    await post('remind/preview', {}, { ids: [exp.missing] }).expect(403);
    await request(app).get('/api/card-receipts/expenses/remind/people').set('x-test-user', '{}').expect(403);
    await post('remind/preview', ACCT, { ids: 'nope' }).expect(400);
  });

  it('the preview says an unknown receipt is not found and names a receipt it would skip', async () => {
    const res = await post('remind/preview', ACCT, { ids: [oid(), exp.approved] }).expect(200);
    expect(res.body.skipped.map((s: Loose) => s.reason)).toEqual(['Not found.', 'It’s already approved.']);
    expect(res.body.skipped[0].merchant).toBe('');
  });

  it('copes with receipts that have no merchant, a sender with no address, and people with no role or branch', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const blank = { userId: P.rep, holderName: 'Maria Lopez', cardLabel: 'MARU92069', location: 'Seattle', date: '2026-11-18', month: '2026-11', cents: 6120, category: '', receiptUrl: '', status: 'missing', approval: null, voidedAt: null, history: [], createdAt: OLD, updatedAt: OLD };
    const ids = { today: oid(), kent: oid(), plain: oid(), fails: oid() };
    await CardExpense.collection.insertMany([
      { ...blank, _id: new mongoose.Types.ObjectId(ids.today), reminders: { lastDay: '2026-11-23' } },
      { ...blank, _id: new mongoose.Types.ObjectId(ids.kent), userId: P.rep2, holderName: 'Ray Ortiz', location: 'Kent' },
      { ...blank, _id: new mongoose.Types.ObjectId(ids.plain), cents: 7000 },
      { ...blank, _id: new mongoose.Types.ObjectId(ids.fails), cents: 7100 }
    ]);
    const stranger = { id: oid(), displayName: 'Visitor', role: 'accounting', permissions: [...switchesFor('accounting'), REMIND] };
    const res = await post('remind', stranger, body([ids.today, ids.kent], { push: false })).expect(200);
    expect(res.body.skipped.map((s: Loose) => s.merchant)).toEqual(['', '']);
    await post('remind', stranger, body([ids.plain], { push: false })).expect(200);
    throwEmail = true;
    const bad = await post('remind', ACCT, body([ids.fails], { push: false })).expect(200);
    expect(bad.body.skipped[0].merchant).toBe('');
    throwEmail = false;
    await User.collection.insertOne({ _id: new mongoose.Types.ObjectId(), username: 'bare', password: 'x'.repeat(10), isActive: true });
    const people = await request(app).get('/api/card-receipts/expenses/remind/people').set('x-test-user', JSON.stringify(ACCT));
    expect(people.status).toBe(200);
    const prev = await post('remind/preview', ACCT, { ids: [ids.today, ids.kent, ids.plain], to: { holder: true, accounting: true } });
    expect(prev.status).toBe(200);
  });
});
