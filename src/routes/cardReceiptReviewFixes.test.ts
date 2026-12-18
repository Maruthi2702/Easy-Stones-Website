import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import type { Db } from '../db/copy/plan.ts';
import { CARD_RECEIPTS as P } from '../utils/cardReceipts.ts';
import { companyCards, cardExpenses, cardExpenseHistory, cardExpenseDeletions, receiptCategories, cardReceiptAudits } from '../db/schema/cardsSuppliers.ts';
import { cardStatementLines } from '../db/schema/cardStatements.ts';
import { users, roles, locations } from '../db/schema/reference.ts';
import { switchesFor } from '../testing/receiptSwitches.ts';

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../db/appDb.ts', async (original) => ({
  ...(await original<typeof import('../db/appDb.ts')>()),
  appDb: async () => state.db,
  areaOn: () => 'postgres'
}));
const hex = (n: number) => n.toString(16).padStart(24, '0');
const REP = hex(1), ACCOUNTANT = hex(2), ADMIN = hex(3), DIRECTOR = hex(4), BRANCH = hex(5), AMEX = hex(10), ENCORE = hex(11);
const people = [
  { _id: REP, username: 'rep', displayName: 'Holder', role: 'sales_rep', location: 'Seattle' },
  { _id: ACCOUNTANT, username: 'accountant', displayName: 'Accounting', role: 'accounting', location: 'Seattle' },
  { _id: ADMIN, username: 'named-admin', displayName: 'Admin holder', role: 'admin', location: 'Seattle' },
  { _id: DIRECTOR, username: 'director', displayName: 'Director', role: 'director', location: 'Seattle' }
];
vi.mock('../db/staff/index.ts', () => ({
  rolesList: async () => (await import('../testing/receiptSwitches.ts')).SEEDED_ROLES,
  findUsers: async () => people,
  userById: async (id: string) => people.find(p => p._id === id) ?? null,
  userExists: async ({ _id }: { _id: string }) => people.some(p => p._id === _id)
}));
const { default: createReceiptsRouter } = await import('../routes/cardReceipts.ts');
const { default: createStatementsRouter } = await import('../routes/cardReceiptStatements.ts');
const receipts = await import('../db/cardReceipts/index.ts');
const statements = await import('../db/cardStatements/index.ts');
const audits = await import('../db/cardReceipts/audits.ts');
let client: PGlite, db: Db, app: express.Express;
const person = (id: string, permissions: string[]) => { const p = people.find(x => x._id === id); return { ...p, id, permissions: [...switchesFor(p?.role), ...permissions] }; };
const holder = person(REP, [P.USE]);
const actor = { id: ACCOUNTANT, name: 'Accounting' };
const body = { id: hex(100), date: '2026-11-05', merchant: 'Shop', total: '10.00', category: 'fuel', receiptUrl: '', lostReason: 'Printer failed' };
const call = (who: object) => ({
  get: (path: string) => request(app).get('/api/card-receipts' + path).set('x-test-user', JSON.stringify(who)),
  post: (path: string, value: object) => request(app).post('/api/card-receipts' + path).set('x-test-user', JSON.stringify(who)).send(value),
  put: (path: string, value: object) => request(app).put('/api/card-receipts' + path).set('x-test-user', JSON.stringify(who)).send(value),
  delete: (path: string, value: object) => request(app).delete('/api/card-receipts' + path).set('x-test-user', JSON.stringify(who)).send(value)
});
const seedCharge = () => db.insert(cardStatementLines).values({ reference: 'R1', issuer: 'amex', day: body.date, digits: '12345', cents: 1000, kind: 'charge', cardId: AMEX, statementMonth: '2026-11', firstImportId: 'test', lastImportId: 'test' });
const linkSaved = () => statements.claimUpload({ id: body.id, cardId: AMEX, date: body.date, cents: 1000 }, actor);
beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  state.db = db;
  await db.insert(roles).values(people.map((p, i) => ({ id: hex(30 + i), name: p.role, displayName: p.role, permissions: switchesFor(p.role) })));
  await db.insert(locations).values({ id: BRANCH, name: 'Seattle' });
  await db.insert(users).values(people.map(p => ({ id: p._id, username: p.username, displayName: p.displayName, role: p.role, passwordHash: 'test', homeLocationId: BRANCH })));
  app = express();
  app.use(express.json());
  const authenticate: express.RequestHandler = (req, _res, next) => { Object.assign(req, { user: JSON.parse(String(req.headers['x-test-user'])) }); next(); };
  app.use('/api/card-receipts/statements', createStatementsRouter({ authenticate }));
  app.use('/api/card-receipts', createReceiptsRouter({ authenticate, processBase64Image: async data => data }));
});
afterAll(async () => { await client?.close(); });
beforeEach(async () => {
  vi.restoreAllMocks();
  await db.delete(cardStatementLines);
  await db.delete(cardExpenseDeletions);
  await db.delete(cardExpenseHistory);
  await db.delete(cardExpenses);
  await db.delete(companyCards);
  await db.delete(receiptCategories);
  await db.delete(cardReceiptAudits);
  await db.insert(companyCards).values([
    { id: AMEX, userId: REP, label: 'REP12345', lastDigits: '12345', issuer: 'amex' },
    { id: ENCORE, userId: REP, label: 'REP6789', lastDigits: '6789', issuer: 'encore' }
  ]);
  await db.insert(receiptCategories).values({ id: hex(40), name: 'fuel', label: 'Fuel' });
});

describe('statement matching racing with receipt mutations', () => {
  it('control: an already matched receipt rejects a holder void', async () => {
    await call(holder).post('/expenses', body).expect(201);
    await seedCharge(); await linkSaved();
    await call(holder).post(`/expenses/${body.id}/void`, { reason: 'Wrong purchase' }).expect(409);
  });
  it('a match committed after the route check must still block voiding', async () => {
    await call(holder).post('/expenses', body).expect(201);
    await seedCharge();
    const real = receipts.changeExpense;
    vi.spyOn(receipts, 'changeExpense').mockImplementationOnce(async (...args) => { await linkSaved(); return real(...args); });
    const result = await call(holder).post(`/expenses/${body.id}/void`, { reason: 'Wrong purchase' });
    expect(result.status, 'A new match adds history without changing updatedAt; the stale check currently lets the void through').toBe(409);
  });
  it('a match committed after the route check must still block deletion', async () => {
    await call(holder).post('/expenses', body).expect(201);
    await seedCharge();
    const real = receipts.deleteExpense;
    vi.spyOn(receipts, 'deleteExpense').mockImplementationOnce(async (...args) => { await linkSaved(); return real(...args); });
    const result = await call(person(ACCOUNTANT, [P.DELETE])).delete(`/expenses/${body.id}`, { reason: 'Wrong purchase' });
    const [line] = await db.select().from(cardStatementLines);
    expect(line.expenseId).toBe(body.id);
    expect(result.status, 'Currently deletes the matched expense and leaves the statement pointing to the deleted ID').toBe(409);
  });
  it('a match committed after the route check must still block changing its bank card', async () => {
    await call(holder).post('/expenses', body).expect(201);
    await seedCharge();
    const real = receipts.changeExpense;
    vi.spyOn(receipts, 'changeExpense').mockImplementationOnce(async (...args) => { await linkSaved(); return real(...args); });
    const result = await call(holder).put(`/expenses/${body.id}`, { ...body, cardId: ENCORE });
    expect(result.status, 'keepsMatch currently guards date and cents only, leaving an Amex line linked to an Encore expense').toBe(409);
  });
});

it('without the Statements or Cards switch the tab and its data are refused, whatever else the login holds', async () => {
  const director = person(DIRECTOR, [P.VIEW_ALL, P.EXPORT]);
  await call(director).get('/statements/export?month=2026-11&bank=amex').expect(403);
  await call(director).get('/statements?month=2026-11').expect(403);
  await call(director).get('/cards').expect(403);
});

it('a director given the Statements switch sees the bank lines but none of an Admin receipt\u2019s details, in the export or the list', async () => {
  const adminCard = hex(12);
  await db.insert(companyCards).values({ id: adminCard, userId: ADMIN, label: 'ADMIN54321', lastDigits: '54321', issuer: 'amex' });
  await db.insert(cardExpenses).values({ id: body.id, userId: ADMIN, holderName: 'Admin holder', cardId: adminCard, cardLabel: 'ADMIN54321', day: body.date, month: '2026-11', merchant: 'Private admin purchase', cents: 1000, status: 'waiting', note: 'Private admin receipt note', category: 'fuel' });
  await seedCharge();
  await db.update(cardStatementLines).set({ cardId: adminCard, digits: '54321', expenseId: body.id }).where(eq(cardStatementLines.reference, 'R1'));
  const director = person(DIRECTOR, [P.STATEMENTS, P.EXPORT]);
  const exported = (await call(director).get('/statements/export?month=2026-11&bank=amex').expect(200)).body.lines;
  expect(exported).toHaveLength(1);
  expect(exported[0]).toMatchObject({ reference: 'R1', cents: 1000, note: '', category: '', receiptLink: '', approvedBy: '', statusLabel: '' });
  expect(JSON.stringify(exported)).not.toContain('Private admin receipt note');
  const listed = (await call(director).get('/statements?month=2026-11').expect(200)).body.lines.find((l: { reference: string }) => l.reference === 'R1');
  expect(listed.stage).toEqual({ tone: 'none', label: 'Admin receipt', detail: '' });
});

it('control: Accounting still gets an Admin receipt\u2019s details in the statement export', async () => {
  const adminCard = hex(12);
  await db.insert(companyCards).values({ id: adminCard, userId: ADMIN, label: 'ADMIN54321', lastDigits: '54321', issuer: 'amex' });
  await db.insert(cardExpenses).values({ id: body.id, userId: ADMIN, holderName: 'Admin holder', cardId: adminCard, cardLabel: 'ADMIN54321', day: body.date, month: '2026-11', merchant: 'Private admin purchase', cents: 1000, status: 'waiting', note: 'Private admin receipt note', category: 'fuel' });
  await seedCharge();
  await db.update(cardStatementLines).set({ cardId: adminCard, digits: '54321', expenseId: body.id }).where(eq(cardStatementLines.reference, 'R1'));
  const accounting = await call(person(ACCOUNTANT, [P.STATEMENTS, P.EXPORT])).get('/statements/export?month=2026-11&bank=amex').expect(200);
  expect(JSON.stringify(accounting.body)).toContain('Private admin receipt note');
});

it('the Statements list hides who approved an Admin receipt from a viewer the rule would not show it to, not from Accounting', async () => {
  const adminCard = hex(12);
  await db.insert(companyCards).values({ id: adminCard, userId: ADMIN, label: 'ADMIN54321', lastDigits: '54321', issuer: 'amex' });
  await db.insert(cardExpenses).values({ id: body.id, userId: ADMIN, holderName: 'Admin holder', cardId: adminCard, cardLabel: 'ADMIN54321', day: body.date, month: '2026-11', merchant: 'Private admin purchase', cents: 1000, status: 'waiting', receiptUrl: 'x', note: 'n', category: 'fuel', approvedById: ACCOUNTANT, approvedByName: 'Accounting', approvedAt: new Date() });
  await seedCharge();
  await db.update(cardStatementLines).set({ cardId: adminCard, digits: '54321', expenseId: body.id }).where(eq(cardStatementLines.reference, 'R1'));
  const lineFor = async (viewer: { id: string; permissions: string[] }) => (await statements.statementView('2026-11', { viewer })).lines.find(l => l.reference === 'R1')!;
  expect((await lineFor({ id: DIRECTOR, permissions: switchesFor('director') })).stage).toEqual({ tone: 'none', label: 'Admin receipt', detail: '' });
  expect((await lineFor({ id: ACCOUNTANT, permissions: switchesFor('accounting') })).stage.label).not.toBe('Admin receipt');
});

it('an expired audit worker must not release the replacement worker lease', async () => {
  const id = hex(200), start = new Date('2026-12-12T10:00:00Z');
  await audits.createAudit({ id, requestedBy: ACCOUNTANT, requestedByName: 'Accounting', from: '2026-01-01', to: '2026-12-31', bank: '', includeVoided: false, plan: { entries: [], rows: [], receipts: 1, noFile: 0 }, parts: [{ n: 1, name: 'test.zip', key: 'test', files: 1, bytes: 1, zipBytes: 0, doneAt: null }], totalFiles: 1, totalBytes: 1 });
  const a = await audits.claimAuditLease(id, start, 1000); // Worker A.
  const b = await audits.claimAuditLease(id, new Date(start.getTime() + 1001), 1000); // Worker B, after A's lease ran out.
  expect(a).not.toBeNull(); expect(b).not.toBeNull(); expect(b).not.toBe(a);
  expect(await audits.releaseAudit(id, new Date(start.getTime() + 1002), '', a!)).toBe(false); // Worker A wakes up late.
  expect(await audits.partDone(id, [], new Date(start.getTime() + 1002), 1, a!)).toBe(false);
  expect(await audits.failAudit(id, new Date(start.getTime() + 1002), 'late', a!)).toBe(false);
  expect(await audits.renewAudit(id, a!, new Date(start.getTime() + 1002), 1000)).toBe(false);
  expect(await audits.claimAudit(id, new Date(start.getTime() + 1003), 1000), 'Worker C must not steal the lease that B still holds').toBe(false);
});

it('a marked $200 staff charge with Accounting approval must show that the second approval is due', async () => {
  await db.insert(cardExpenses).values({ id: body.id, userId: REP, holderName: 'Holder', cardId: AMEX, cardLabel: 'REP12345', locationId: BRANCH, day: body.date, month: '2026-11', merchant: 'Shop', cents: 20000, status: 'missing' });
  await seedCharge();
  await db.update(cardStatementLines).set({ cents: 20000, expenseId: body.id }).where(eq(cardStatementLines.reference, 'R1'));
  const accounting = person(ACCOUNTANT, [P.APPROVE, P.MARK_NO_RECEIPT, P.STATEMENTS]);
  const reasons = (await call(accounting).get('/no-receipt-reasons').expect(200)).body.reasons as { name: string; needsDetail: boolean }[];
  const reason = reasons.find(r => !r.needsDetail)!;
  await call(accounting).post(`/expenses/${body.id}/no-receipt`, { reason: reason.name, detail: '', category: 'fuel', subcategory: '', customerId: '', note: '' }).expect(200);
  const approved = await call(accounting).post(`/expenses/${body.id}/approve`, { comment: 'Reviewed' }).expect(200);
  expect(approved.body.expense).toMatchObject({ status: 'waiting', approval: { by: ACCOUNTANT }, needsSecond: true });
  const view = (await call(accounting).get('/statements?month=2026-11').expect(200)).body;
  const line = view.lines.find((l: { reference: string }) => l.reference === 'R1');
  expect(line.stage.label, 'Currently says Waiting for Accounting / Admin charge, although this is a staff charge already approved by Accounting').toBe('Waiting for Manager or Admin');
});
