/**
 * The Amex check through its real router and the Credit Card Receipts router, on an in-memory
 * Postgres (PGlite). Staff reads are stubbed: Users have their own tests.
 */
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import { utils, write } from 'xlsx';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import type { Db } from '../db/copy/plan.ts';
import { switchesFor } from '../testing/receiptSwitches.ts';

const state = vi.hoisted(() => ({ db: null as unknown, notified: [] as unknown[][] }));
// The holders' notice has its own tests; here only what the upload hands it matters.
vi.mock('../services/statementNotice.ts', () => ({
  notifyNewMissingReceipts: async (fresh: unknown[]) => { state.notified.push(fresh); return { people: 0, emails: 0, pushes: 0 }; }
}));
vi.mock('../db/appDb.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../db/appDb.ts')>()),
  appDb: async () => state.db,
  areaOn: () => 'postgres'
}));

const hex = (n: number) => n.toString(16).padStart(24, '0');
const SEATTLE = hex(1), MARU = hex(2), SRINI = hex(3), ACCT = hex(4), MARU_CARD = hex(5), UPLOADED = hex(6), ADA = hex(7), ADA_CARD = hex(8);
const PEOPLE = [
  { _id: MARU, username: 'maruthi', displayName: 'Maruthi Ponugupati', role: 'sales_rep', location: 'Seattle', isActive: true },
  { _id: SRINI, username: 'srini', displayName: 'Srini Manam', role: 'sales_rep', location: 'Seattle', isActive: true },
  { _id: ACCT, username: 'ann', displayName: 'Ann Count', role: 'accounting', location: 'Seattle', isActive: true },
  { _id: ADA, username: 'ada', displayName: 'Ada Min', role: 'admin', location: 'Seattle', isActive: true }
];
vi.mock('../db/staff/index.ts', () => ({
  rolesList: async () => (await import('../testing/receiptSwitches.ts')).SEEDED_ROLES,
  findUsers: async () => PEOPLE,
  userById: async (id: unknown) => PEOPLE.find((p) => p._id === String(id)) ?? null,
  findRole: async () => null,
  userExists: async ({ _id }: { _id: string }) => PEOPLE.some((p) => p._id === _id)
}));

const { default: createCardReceiptStatementsRouter } = await import('./cardReceiptStatements.ts');
const { default: createCardReceiptsRouter } = await import('./cardReceipts.ts');
const { cardStatementLines, cardStatementImports } = await import('../db/schema/cardStatements.ts');
const { cardExpenses, companyCards, cardExpenseHistory } = await import('../db/schema/cardsSuppliers.ts');
const { roles, users, locations } = await import('../db/schema/reference.ts');

const ACCOUNTANT = { id: ACCT, displayName: 'Ann Count', role: 'accounting', permissions: [...switchesFor('accounting'), 'check_amex_statements'] };
const MARUTHI = { id: MARU, displayName: 'Maruthi Ponugupati', role: 'sales_rep', location: 'Seattle', permissions: ['use_card_receipts'] };
let who: Record<string, unknown> = ACCOUNTANT;

const HEADER = ['Date', 'Receipt', 'Description', 'Card Member', 'Account #', 'Amount', 'Extended Details', 'Appears On Your Statement As', 'Address', 'City/State', 'Zip Code', 'Country', 'Reference', 'Category'];
const line = (date: string, desc: string, amount: number, ref: string, account = '-92069', member = 'MARUTHI PONUGUPATI', category = 'Restaurant-Restaurant') =>
  [date, '', desc, member, account, amount, '', desc, '', 'SEATTLE WA', '98101', 'UNITED STATES', ref, category];
const FILE_ROWS = [
  line('11/05/2026', 'JINYA RAMEN BAR', 50.4, 'ref-matched'),
  line('11/06/2026', 'CHEVRON 0207730', 12, 'ref-missing'),
  line('10/20/2026', 'SHELL OIL', 9.99, 'ref-old'),
  line('11/07/2026', 'OFFICE DEPOT', 25, 'ref-nocard', '-93018', 'SRINI MANAM'),
  line('11/08/2026', 'ONLINE PAYMENT - THANK YOU', -500, 'ref-credit', '-97001', 'SREEKANTH MANAM', ''),
  line('11/09/2026', 'Interest Charge on Pay Over Time Purchases', 34.48, 'ref-fee', '-97001', 'SREEKANTH MANAM', 'Fees & Adjustments-Fees & Adjustments')
];
const xlsx = (rows: unknown[][]) => {
  const wb = utils.book_new();
  utils.book_append_sheet(wb, utils.aoa_to_sheet([['Transaction Details', 'Business Platinum Card® / Nov 1, 2026 to Nov 10, 2026'], [], HEADER, ...rows]), 'Transaction Details');
  return write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
};

let client: PGlite, db: Db, app: express.Express;
let uploadedAt = 0;

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  state.db = db;
  await db.insert(roles).values([{ id: hex(50), name: 'sales_rep', displayName: 'Sales rep' }, { id: hex(51), name: 'accounting', displayName: 'Accounting', permissions: switchesFor('accounting') }, { id: hex(52), name: 'admin', displayName: 'Admin', permissions: switchesFor('admin') }]);
  await db.insert(locations).values({ id: SEATTLE, name: 'Seattle' });
  await db.insert(users).values(PEOPLE.map((p) => ({ id: p._id, username: p.username, displayName: p.displayName, passwordHash: 'x', role: p.role, homeLocationId: SEATTLE })));
  await db.insert(companyCards).values({ id: MARU_CARD, userId: MARU, label: 'MARU92069', lastDigits: '92069' });
  // Maruthi uploaded the ramen bill a day before Amex dated it, tip included.
  await db.insert(cardExpenses).values({ id: UPLOADED, userId: MARU, holderName: 'Maruthi Ponugupati', cardId: MARU_CARD, cardLabel: 'MARU92069', locationId: SEATTLE,
    day: '2026-11-04', month: '2026-11', merchant: 'Jinya', cents: 5040, status: 'waiting', receiptUrl: 'https://files.test/a.webp' });
  app = express();
  app.use(express.json());
  const authenticate: express.RequestHandler = (req, _res, next) => { (req as unknown as { user: unknown }).user = who; next(); };
  app.use('/api/card-receipts/statements', createCardReceiptStatementsRouter({ authenticate }));
  app.use('/api/card-receipts', createCardReceiptsRouter({ authenticate, processBase64Image: async () => 'https://files.test/x.webp' }));
}, 60_000);
afterAll(async () => { await client?.close(); });

// A real upload needs the month the person picked (2026-12-16); these tests all upload November's file to November.
const post = (path: string, rows = FILE_ROWS, cards?: unknown) => {
  const r = request(app).post(`/api/card-receipts/statements/${path}`).field('statementMonth', '2026-11').attach('file', xlsx(rows), 'amex.xlsx');
  return cards ? r.field('cards', JSON.stringify(cards)) : r;
};
const placeholders = () => db.select().from(cardExpenses).where(eq(cardExpenses.status, 'missing'));

describe('the Amex check', () => {
  it('needs the Amex check switch', async () => {
    who = MARUTHI;
    expect((await request(app).get('/api/card-receipts/statements?month=2026-11')).status).toBe(403);
    who = ACCOUNTANT;
  });

  it('refuses a file that isn’t Amex’s export, with the reason', async () => {
    const res = await request(app).post('/api/card-receipts/statements/preview')
      .attach('file', (() => { const wb = utils.book_new(); utils.book_append_sheet(wb, utils.aoa_to_sheet([['Name', 'Total']]), 'S'); return write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer; })(), 'x.xlsx');
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/isn’t Amex’s activity export/);
  });

  it('previews what an upload would do and keeps nothing', async () => {
    const res = await post('preview');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ preview: true, lines: 6, added: 6, known: 0, charges: 4, chargesCents: 5040 + 1200 + 999 + 2500 + 3448 });
    expect(res.body.counts).toMatchObject({ matched: { count: 1 }, missing: { count: 1 }, before_start: { count: 1 }, no_card: { count: 1 }, no_receipt: { count: 2 } });
    expect(res.body.unknownCards).toEqual([expect.objectContaining({ digits: '93018', cardMember: 'SRINI MANAM', charges: 1, suggestedUserId: SRINI })]);
    expect(await db.select().from(cardStatementLines)).toHaveLength(0);
    expect(await db.select().from(cardStatementImports)).toHaveLength(0);
    expect(await placeholders()).toHaveLength(0);
  });

  it('a preview with a card picked shows its effect, still keeping nothing', async () => {
    who = { ...ACCOUNTANT, permissions: ['check_amex_statements', 'manage_company_cards'] };
    const res = await post('preview', FILE_ROWS, [{ digits: '93018', userId: SRINI }]);
    expect(res.body.counts).toMatchObject({ missing: { count: 2 }, no_card: { count: 0 } });
    expect(await db.select().from(companyCards)).toHaveLength(1);
    who = ACCOUNTANT;
  });

  it('imports: matches the upload, makes one Missing receipt row, leaves the rest', async () => {
    uploadedAt = (await db.select().from(cardExpenses).where(eq(cardExpenses.id, UPLOADED)))[0]!.updatedAt.getTime();
    const res = await post('import');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ added: 6, check: { linked: 1, created: 1, retired: 0 } });
    // The new Missing row's holder is told (the answer never carries who; a preview tells nobody).
    expect(res.body.newlyMissing).toBeUndefined();
    expect(state.notified).toHaveLength(1);
    expect(state.notified[0]).toEqual([expect.objectContaining({ userId: MARU, cents: expect.any(Number) })]);
    const rows = await db.select().from(cardStatementLines);
    const by = Object.fromEntries(rows.map((r) => [r.reference, r]));
    expect(by['ref-matched']).toMatchObject({ expenseId: UPLOADED, cardId: MARU_CARD, kind: 'charge' });
    expect(by['ref-credit']).toMatchObject({ kind: 'credit', expenseId: null });
    expect(by['ref-fee']).toMatchObject({ kind: 'fee', expenseId: null });
    expect(by['ref-old']).toMatchObject({ cardId: MARU_CARD, expenseId: null });
    expect(by['ref-nocard']).toMatchObject({ cardId: null, expenseId: null });
    const [missing] = await placeholders();
    expect(missing).toMatchObject({ userId: MARU, holderName: 'Maruthi Ponugupati', cardId: MARU_CARD, cardLabel: 'MARU92069', locationId: SEATTLE,
      day: '2026-11-06', month: '2026-11', merchant: 'CHEVRON 0207730', cents: 1200, category: null, receiptUrl: '' });
    expect(by['ref-missing']!.expenseId).toBe(missing!.id);
    const history = await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, missing!.id));
    expect(history).toEqual([expect.objectContaining({ action: 'added', by: 'Ann Count', changes: 'Missing receipt: Amex charge ref-missing' })]);
    // A receipt saved before the statement says so itself: one history line, and its updatedAt is untouched.
    const uploadedHistory = await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, UPLOADED));
    expect(uploadedHistory).toEqual([expect.objectContaining({ action: 'matched', by: 'Ann Count', changes: 'Matched to Amex charge ref-matched (statement day 11-05-2026) from the statement upload' })]);
    const [uploaded] = await db.select().from(cardExpenses).where(eq(cardExpenses.id, UPLOADED));
    expect(uploaded!.updatedAt.getTime()).toBe(uploadedAt);
    who = ACCOUNTANT;
  });

  it('uploading the same file again adds nothing', async () => {
    const res = await post('import');
    expect(res.body).toMatchObject({ added: 0, known: 6, check: { linked: 0, created: 0, retired: 0 } });
    expect(await db.select().from(cardStatementLines)).toHaveLength(6);
    expect(await placeholders()).toHaveLength(1);
    expect(await db.select().from(cardStatementImports)).toHaveLength(2);
  });

  it('review S6: the Amex check alone can read a file but not set up a card', async () => {
    who = ACCOUNTANT; // only check_amex_statements
    const before = await db.select().from(companyCards);
    const res = await request(app).post('/api/card-receipts/statements/cards').send({ digits: '93018', userId: SRINI });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/manages company cards/);
    const picked = await post('preview', FILE_ROWS, [{ digits: '93018', userId: SRINI }]);
    expect(picked.status).toBe(403);
    expect(await db.select().from(companyCards)).toHaveLength(before.length);
  });

  it('sets up a card from the Statements tab and asks its holder for the receipt', async () => {
    who = { ...ACCOUNTANT, permissions: ['check_amex_statements', 'manage_company_cards'] };
    const res = await request(app).post('/api/card-receipts/statements/cards').send({ digits: '93018', userId: SRINI });
    expect(res.status).toBe(200);
    expect(res.body.check).toMatchObject({ cardsFound: 1, created: 1 });
    const [card] = await db.select().from(companyCards).where(eq(companyCards.userId, SRINI));
    expect(card).toMatchObject({ label: 'SRIN93018', lastDigits: '93018', active: true, issuer: 'amex' });
    expect((await placeholders()).map((p) => p.userId).sort()).toEqual([MARU, SRINI].sort());
    // One card per person, and one card per digits.
    expect((await request(app).post('/api/card-receipts/statements/cards').send({ digits: '93018', userId: ACCT })).status).toBe(409);
    expect((await request(app).post('/api/card-receipts/statements/cards').send({ digits: '11111', userId: MARU })).body.message).toMatch(/already has card MARU92069/);
  });

  it('a receipt uploaded the normal way takes the Missing receipt row’s place', async () => {
    who = MARUTHI;
    const [before] = (await placeholders()).filter((p) => p.userId === MARU);
    // The holder can't clear their own Missing receipt row (Accounting can: Void any receipt).
    const voided = await request(app).post(`/api/card-receipts/expenses/${before!.id}/void`).send({ reason: 'not mine' });
    expect(voided.status).toBe(409);
    expect(voided.body.message).toMatch(/removed by Accounting/);
    // The same day and total as the Missing receipt row: not a repeat — it answers the charge.
    const id = hex(99);
    const res = await request(app).post('/api/card-receipts/expenses').send({ id, date: '2026-11-06', merchant: 'Chevron', total: '12.00', category: 'parking', lostReason: 'Lost it at the counter, no copy' });
    expect(res.status).toBe(201);
    expect(res.body.replacedMissing).toBe(before!.id);
    // The receipt saved after the statement gets the same line (by the person who saved it).
    expect(await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, id))).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'matched', by: 'Maruthi Ponugupati', changes: 'Matched to Amex charge ref-missing on the statement' })]));
    const [line] = await db.select().from(cardStatementLines).where(eq(cardStatementLines.reference, 'ref-missing'));
    expect(line!.expenseId).toBe(id);
    const [gone] = await db.select().from(cardExpenses).where(eq(cardExpenses.id, before!.id));
    expect(gone).toMatchObject({ voidReason: 'Receipt uploaded', voidedBy: 'Maruthi Ponugupati' });
    // A second receipt of the same total has no charge left to answer.
    const again = await request(app).post('/api/card-receipts/expenses').send({ id: hex(100), date: '2026-11-06', merchant: 'Chevron', total: '12.00', category: 'parking', lostReason: 'Lost it at the counter, no copy', confirmRepeat: true });
    expect(again.body.replacedMissing).toBeUndefined();
    // The Expenses list says which receipts a statement line answers (green rows) and which none does yet (amber rows).
    const listed: { id: string; onStatement: boolean | null }[] = (await request(app).get('/api/card-receipts/expenses?month=2026-11')).body.expenses;
    expect(listed.find((e) => e.id === id)).toMatchObject({ onStatement: true });
    expect(listed.find((e) => e.id === hex(100))).toMatchObject({ onStatement: false });
    expect(res.body.expense.onStatement).toBe(true);
    who = ACCOUNTANT;
  });

  it('shows the month’s lines with their status, the receipts still missing and the uploads', async () => {
    const res = await request(app).get('/api/card-receipts/statements?month=2026-11');
    expect(res.status).toBe(200);
    const status = Object.fromEntries(res.body.lines.map((l: { reference: string; status: string }) => [l.reference, l.status]));
    // Every line of the file is on its statement month (2026-12-11), the Oct 20 one too: it posted on this statement.
    expect(status).toEqual({ 'ref-matched': 'matched', 'ref-missing': 'matched', 'ref-nocard': 'missing', 'ref-credit': 'no_receipt', 'ref-fee': 'no_receipt', 'ref-old': 'before_start' });
    expect(res.body.lines.find((l: { reference: string }) => l.reference === 'ref-nocard')).toMatchObject({ cardLabel: 'SRIN93018', holderName: 'Srini Manam' });
    // The Status column (statementStage.ts) comes with every line: a missing one counts its days, a matched one its approvals.
    const stage = Object.fromEntries(res.body.lines.map((l: { reference: string; stage: { tone: string; label: string } }) => [l.reference, l.stage]));
    expect(stage['ref-nocard']).toMatchObject({ tone: 'miss', label: expect.stringMatching(/^No receipt · /) });
    expect(stage['ref-matched']).toMatchObject({ tone: expect.stringMatching(/^(wait|ok|back)$/) });
    expect(stage['ref-credit']).toEqual({ tone: 'none', label: 'No receipt needed', detail: '' });
    for (const l of res.body.lines) expect(typeof l.branch).toBe('string');
    expect(res.body.missingNow).toEqual({ count: 1, cents: 2500 });
    // The pill counts this statement month only: all of it is on 2026-11, and a month with no lines of its own has none (the all-months total stays).
    expect(res.body.missingMonthByBank.amex).toEqual({ count: 1, cents: 2500 });
    const other = (await request(app).get('/api/card-receipts/statements?month=2026-12')).body;
    expect(other.missingMonthByBank.amex).toEqual({ count: 0, cents: 0 });
    expect(other.missingByBank.amex).toEqual({ count: 1, cents: 2500 });
    // 97001 has only the payment and the interest: nothing to set up.
    expect(res.body.unknownCards).toEqual([]);
    expect(res.body.imports).toHaveLength(2);
    expect(res.body.monthImports).toHaveLength(2);
    expect(res.body.monthImports[0]).toMatchObject({ statementMonth: '2026-11', periodFrom: '2026-11-01', periodTo: '2026-11-10' });
    const october = await request(app).get('/api/card-receipts/statements?month=2026-10');
    expect(october.body.lines).toEqual([]);
  });

  it('a later upload swaps a Missing receipt row for an upload saved since', async () => {
    // Srini's receipt arrives through some path that didn't claim the charge (here: straight into the table).
    const [ph] = (await placeholders()).filter((p) => p.userId === SRINI);
    const [card] = await db.select().from(companyCards).where(eq(companyCards.userId, SRINI));
    await db.insert(cardExpenses).values({ id: hex(200), userId: SRINI, holderName: 'Srini Manam', cardId: card!.id, cardLabel: card!.label, locationId: SEATTLE,
      day: '2026-11-09', month: '2026-11', merchant: 'Office Depot', cents: 2500, status: 'draft' });
    const res = await post('import');
    expect(res.body.check).toMatchObject({ linked: 1, retired: 1, created: 0 });
    const [line] = await db.select().from(cardStatementLines).where(eq(cardStatementLines.reference, 'ref-nocard'));
    expect(line!.expenseId).toBe(hex(200));
    const [old] = await db.select().from(cardExpenses).where(eq(cardExpenses.id, ph!.id));
    expect(old!.voidedAt).not.toBeNull();
  });
});

describe('approving a month from before the check started', () => {
  it('previews, then gives each charge on a set-up card an Approved expense, and runs twice safely', async () => {
    const { approveMonthWithoutReceipts } = await import('../db/cardStatements/index.ts');
    const by = { id: 'amex-month-approve', name: 'Amex backfill' };
    const preview = await approveMonthWithoutReceipts('2026-10', by, { preview: true }, db);
    expect(preview).toEqual({ charges: 1, toAdd: 1, cents: 999, cardNotSetUp: 0, added: 0 });
    expect(await db.select().from(cardExpenses).where(eq(cardExpenses.merchant, 'Shell Oil'))).toHaveLength(0);

    const done = await approveMonthWithoutReceipts('2026-10', by, {}, db);
    expect(done).toMatchObject({ toAdd: 1, added: 1 });
    const [row] = await db.select().from(cardExpenses).where(eq(cardExpenses.day, '2026-10-20'));
    expect(row).toMatchObject({ userId: MARU, cardId: MARU_CARD, cents: 999, status: 'approved', month: '2026-10', approvedByName: 'Amex backfill' });
    const [line] = await db.select().from(cardStatementLines).where(eq(cardStatementLines.reference, 'ref-old'));
    expect(line!.expenseId).toBe(row!.id);

    const november = await request(app).get('/api/card-receipts/statements?month=2026-11');
    expect(november.body.lines).toEqual(expect.arrayContaining([expect.objectContaining({ reference: 'ref-old', status: 'matched' })]));
    expect(await approveMonthWithoutReceipts('2026-10', by, {}, db)).toMatchObject({ toAdd: 0, added: 0 });
  });

  it('a card with no holder yet shows its charges as Missing receipt but asks no one, until a login is assigned', async () => {
    const orphan = hex(300);
    await db.insert(companyCards).values({ id: orphan, userId: null, label: 'THIV95555', lastDigits: '95555' });
    const before = (await placeholders()).length;
    const rows = [line('11/12/2026', 'FUEL STOP', 40, 'ref-orphan', '-95555', 'THIVIKRAM VALLURU')];
    const res = await post('import', rows);
    expect(res.status).toBe(200);
    expect(res.body.counts).toMatchObject({ missing: { count: 1, cents: 4000 }, no_card: { count: 0 } });
    expect(res.body.unknownCards).toEqual([]);
    // The upload names the card nobody holds, so it isn't missed (it is set up, so it isn't an unknown card).
    expect(res.body.unheldCards).toEqual([expect.objectContaining({ issuer: 'amex', cardId: orphan, label: 'THIV95555', charges: 1, cents: 4000 })]);
    expect(await placeholders()).toHaveLength(before);
    const [l] = await db.select().from(cardStatementLines).where(eq(cardStatementLines.reference, 'ref-orphan'));
    expect(l).toMatchObject({ cardId: orphan, expenseId: null });
    const view = await request(app).get('/api/card-receipts/statements?month=2026-11');
    expect(view.body.lines.find((x: { reference: string }) => x.reference === 'ref-orphan')).toMatchObject({ status: 'missing', cardLabel: 'THIV95555', holderName: '' });
    expect(view.body.missingNow).toMatchObject({ count: 1, cents: 4000 });
    expect(view.body.unheldCards).toEqual([expect.objectContaining({ cardId: orphan, label: 'THIV95555', charges: 1, cents: 4000 })]);

    // Assigning the card to a login (Cards → Edit) asks that person for the receipt.
    who = { ...ACCOUNTANT, permissions: ['check_amex_statements', 'manage_company_cards'] };
    const assign = await request(app).put(`/api/card-receipts/cards/${orphan}`).send({ userId: ACCT });
    expect(assign.status).toBe(200);
    expect(assign.body.card).toMatchObject({ userId: ACCT, label: 'THIV95555' });
    const made = (await placeholders()).filter((p) => p.userId === ACCT);
    expect(made).toEqual([expect.objectContaining({ day: '2026-11-12', cents: 4000, cardLabel: 'THIV95555', merchant: 'FUEL STOP' })]);
    // Once it has a holder it is no longer flagged.
    expect((await request(app).get('/api/card-receipts/statements?month=2026-11')).body.unheldCards).toEqual([]);
    // An unassigned card can be deactivated without a holder.
    const loose = hex(301);
    await db.insert(companyCards).values({ id: loose, userId: null, label: 'LOOS95556', lastDigits: '95556' });
    expect((await request(app).put(`/api/card-receipts/cards/${loose}`).send({ active: false })).body.card).toMatchObject({ userId: '', active: false });
    who = ACCOUNTANT;
  });

  it('a replaced card (new digits, same name) deactivates the old one only when confirmed by someone who manages cards', async () => {
    await post('import', [line('11/12/2026', 'NEW CARD SHOP', 25, 'ref-new', '-77777', 'MARUTHI PONUGUPATI')]);
    const setUp = (body: object) => request(app).post('/api/card-receipts/statements/cards').send(body);
    // This login can't manage cards (S6): refused before anything is looked at.
    expect((await setUp({ digits: '77777', userId: MARU, replace: true })).status).toBe(403);
    who = { ...ACCOUNTANT, permissions: ['check_amex_statements', 'manage_company_cards'] };
    // Not confirmed: still refused, nothing changes.
    expect((await setUp({ digits: '77777', userId: MARU })).body.message).toMatch(/Confirm the replacement/);
    // A different name on the new digits is not a replacement.
    await post('import', [line('11/12/2026', 'OTHER', 25, 'ref-other', '-88888', 'SOMEBODY ELSE')]);
    expect((await setUp({ digits: '88888', userId: MARU, replace: true })).body.message).toMatch(/already has card MARU92069/);
    expect((await setUp({ digits: '77777', userId: MARU, replace: true })).status).toBe(200);
    const cards = await db.select().from(companyCards).where(eq(companyCards.userId, MARU));
    expect(cards.filter((c) => c.active).map((c) => c.lastDigits)).toEqual(['77777']);
    expect(cards.find((c) => c.lastDigits === '92069')?.active).toBe(false);
    who = ACCOUNTANT;
  });

  it('the Cards list carries the name Amex prints (from the statements), and a typed name is kept on the card', async () => {
    who = { ...ACCOUNTANT, permissions: ['check_amex_statements', 'manage_company_cards'] };
    const res = await request(app).get('/api/card-receipts/cards');
    expect(res.status).toBe(200);
    const by = Object.fromEntries(res.body.cards.map((c: { label: string; statementName: string; amexName: string }) => [c.label, c]));
    expect(by.MARU92069).toMatchObject({ statementName: 'MARUTHI PONUGUPATI', amexName: '' });
    expect(by.SRIN93018.statementName).toBe('SRINI MANAM');
    expect(by.THIV95555.statementName).toBe('THIVIKRAM VALLURU');
    // Typing a name saves it (upper case, single-spaced) and the statement's name is still offered beside it.
    const saved = await request(app).put(`/api/card-receipts/cards/${by.THIV95555._id}`).send({ amexName: '  thivikram   valluru  ' });
    expect(saved.status).toBe(200);
    expect(saved.body.card.amexName).toBe('THIVIKRAM VALLURU');
    const again = await request(app).get('/api/card-receipts/cards');
    expect(again.body.cards.find((c: { label: string }) => c.label === 'THIV95555')).toMatchObject({ amexName: 'THIVIKRAM VALLURU', statementName: 'THIVIKRAM VALLURU' });
    // It can be cleared again.
    expect((await request(app).put(`/api/card-receipts/cards/${by.THIV95555._id}`).send({ amexName: '' })).body.card.amexName).toBe('');
    who = ACCOUNTANT;
  });
});

describe('an Admin’s own charge', () => {
  const ADMIN = { id: ADA, displayName: 'Ada Min', role: 'admin', location: 'Seattle', permissions: [...switchesFor('admin'), 'use_card_receipts'] };
  it('waits for Accounting instead of Missing receipt, and the receipt the Admin uploads later replaces it', async () => {
    await db.insert(companyCards).values({ id: ADA_CARD, userId: ADA, label: 'ADAM66666', lastDigits: '66666' });
    const missingBefore = (await request(app).get('/api/card-receipts/statements?month=2026-11')).body.missingNow;
    const res = await post('import', [line('11/14/2026', 'DELTA AIR LINES', 480, 'ref-admin', '-66666', 'ADA MIN'), line('11/15/2026', 'HERTZ', 90, 'ref-admin-2', '-66666', 'ADA MIN')]);
    expect(res.body.check).toMatchObject({ created: 2 });
    const rows = await db.select().from(cardExpenses).where(eq(cardExpenses.userId, ADA));
    expect(rows.map((r) => [r.merchant, r.status]).sort()).toEqual([['DELTA AIR LINES', 'waiting'], ['HERTZ', 'waiting']]);
    const delta = rows.find((r) => r.merchant === 'DELTA AIR LINES')!;
    const history = await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, delta.id));
    expect(history[0]!.changes).toBe('An Admin’s charge: waiting for Accounting (Amex charge ref-admin)');
    // Not counted as a missing receipt.
    expect((await request(app).get('/api/card-receipts/statements?month=2026-11')).body.missingNow).toEqual(missingBefore);
    // Accounting sees it waiting; what it needs before approval is its category.
    who = { ...ACCOUNTANT, permissions: [...switchesFor('accounting'), 'approve_card_receipts'] };
    const waiting = (await request(app).get('/api/card-receipts/expenses?scope=waiting')).body.expenses.find((e: { id: string }) => e.id === delta.id);
    expect(waiting).toMatchObject({ holderKind: 'admin', waitingReason: 'accounting', actions: { fillDetails: true } });
    // A charge already approved is never replaced.
    const hertz = rows.find((r) => r.merchant === 'HERTZ')!;
    await db.update(cardExpenses).set({ status: 'approved', approvedById: ACCT, approvedByName: 'Ann Count', approvedAt: new Date() }).where(eq(cardExpenses.id, hertz.id));
    // The Admin uploads the receipt the usual way: the same day and total is not a repeat, it takes the waiting row's place.
    who = ADMIN;
    const up = await request(app).post('/api/card-receipts/expenses').send({ id: hex(400), date: '2026-11-14', merchant: 'Delta', total: '480.00', category: 'parking', lostReason: 'Lost it at the counter, no copy' });
    expect(up.status).toBe(201);
    expect(up.body.replacedMissing).toBe(delta.id);
    const [gone] = await db.select().from(cardExpenses).where(eq(cardExpenses.id, delta.id));
    expect(gone).toMatchObject({ voidReason: 'Receipt uploaded' });
    const [l] = await db.select().from(cardStatementLines).where(eq(cardStatementLines.reference, 'ref-admin'));
    expect(l!.expenseId).toBe(hex(400));
    const again = await request(app).post('/api/card-receipts/expenses').send({ id: hex(401), date: '2026-11-15', merchant: 'Hertz', total: '90.00', category: 'parking', lostReason: 'Lost it at the counter, no copy', confirmRepeat: true });
    expect(again.status).toBe(201);
    expect(again.body.replacedMissing).toBeUndefined();
    const [kept] = await db.select().from(cardStatementLines).where(eq(cardStatementLines.reference, 'ref-admin-2'));
    expect(kept!.expenseId).toBe(hertz.id);
    who = ACCOUNTANT;
  });
});

describe('review B1 / B2: the To-do list and a receipt that is close but not exact', () => {
  const NEAR = hex(500), OCT_DRAFT = hex(501), VOIDED = hex(502);
  const SRINI_USER = { id: SRINI, displayName: 'Srini Manam', role: 'sales_rep', location: 'Seattle', permissions: ['use_card_receipts'] };
  let missingId = '';

  it('a charge a few cents off an approved receipt still gets a Missing receipt row (the automatic match stays exact)', async () => {
    await db.insert(cardExpenses).values([
      // Maruthi uploaded $45.00 the day before; the restaurant charged $45.18 (tip changed). Approved already.
      { id: NEAR, userId: MARU, holderName: 'Maruthi Ponugupati', cardId: MARU_CARD, cardLabel: 'MARU92069', locationId: SEATTLE, day: '2026-11-20', month: '2026-11',
        merchant: 'Sushi Kai', cents: 4500, status: 'approved', receiptUrl: 'https://files.test/s.webp', approvedById: ACCT, approvedByName: 'Ann Count', approvedAt: new Date() },
      { id: OCT_DRAFT, userId: MARU, holderName: 'Maruthi Ponugupati', cardId: MARU_CARD, cardLabel: 'MARU92069', locationId: SEATTLE, day: '2026-10-15', month: '2026-10',
        merchant: 'Home Depot', cents: 1999, status: 'draft' },
      { id: VOIDED, userId: MARU, holderName: 'Maruthi Ponugupati', cardId: MARU_CARD, cardLabel: 'MARU92069', locationId: SEATTLE, day: '2026-10-16', month: '2026-10',
        merchant: 'Lowe’s', cents: 999, status: 'draft', voidedAt: new Date(), voidedBy: 'Maruthi', voidReason: 'duplicate' }
    ]);
    const res = await post('import', [line('11/21/2026', 'SUSHI KAI', 45.18, 'ref-near')]);
    expect(res.body.check).toMatchObject({ created: 1, linked: 0 });
    const [l] = await db.select().from(cardStatementLines).where(eq(cardStatementLines.reference, 'ref-near'));
    missingId = l!.expenseId!;
    expect(missingId).toBeTruthy();
  });

  it('To-do lists the holder’s Missing / Draft / Sent back from every month, never a voided one or someone else’s', async () => {
    who = MARUTHI;
    const res = await request(app).get('/api/card-receipts/expenses?scope=todo');
    expect(res.status).toBe(200);
    const ids = res.body.expenses.map((e: { id: string }) => e.id);
    expect(ids).toContain(missingId);
    expect(ids).toContain(OCT_DRAFT);
    expect(ids).not.toContain(VOIDED);
    expect(ids).not.toContain(NEAR);
    expect(res.body.expenses.every((e: { userId: string; status: string }) => e.userId === MARU && ['missing', 'draft', 'sent_back'].includes(e.status))).toBe(true);
    who = ACCOUNTANT;
  });

  it('offers the close receipt on the Missing receipt row, only to its holder', async () => {
    who = MARUTHI;
    const res = await request(app).get(`/api/card-receipts/expenses/${missingId}/near-receipts`);
    expect(res.status).toBe(200);
    expect(res.body.charge).toMatchObject({ reference: 'ref-near', cents: 4518, date: '2026-11-21' });
    expect(res.body.receipts).toEqual([expect.objectContaining({ id: NEAR, cents: 4500, merchant: 'Sushi Kai', status: 'approved', hasReceipt: true })]);
    who = SRINI_USER;
    expect((await request(app).get(`/api/card-receipts/expenses/${missingId}/near-receipts`)).status).toBe(404);
    expect((await request(app).post(`/api/card-receipts/expenses/${missingId}/use-receipt`).send({ receiptId: NEAR })).status).toBe(404);
    who = ACCOUNTANT;
  });

  it('"This is my receipt" links the charge, takes the bank’s total, clears the approval and voids the Missing row', async () => {
    who = MARUTHI;
    // A receipt that isn't close is refused and changes nothing.
    const far = await request(app).post(`/api/card-receipts/expenses/${missingId}/use-receipt`).send({ receiptId: OCT_DRAFT });
    expect(far.status).toBe(409);
    const res = await request(app).post(`/api/card-receipts/expenses/${missingId}/use-receipt`).send({ receiptId: NEAR });
    expect(res.status).toBe(200);
    expect(res.body.replacedMissing).toBe(missingId);
    expect(res.body.expense).toMatchObject({ id: NEAR, cents: 4518, date: '2026-11-21', status: 'waiting', approval: null });
    const [l] = await db.select().from(cardStatementLines).where(eq(cardStatementLines.reference, 'ref-near'));
    expect(l!.expenseId).toBe(NEAR);
    const [gone] = await db.select().from(cardExpenses).where(eq(cardExpenses.id, missingId));
    expect(gone).toMatchObject({ voidReason: 'Receipt uploaded', voidedBy: 'Maruthi Ponugupati' });
    const history = await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, NEAR));
    expect(history.at(-1)!.changes).toBe('Matched by hand to Amex charge ref-near · total $45.00 → $45.18 · date 11-20-2026 → 11-21-2026 · approvals cleared');
    // Done once: the row is no charge's stand-in any more, and the receipt answers a charge now (its total stands).
    expect((await request(app).post(`/api/card-receipts/expenses/${missingId}/use-receipt`).send({ receiptId: NEAR })).status).toBe(409);
    expect((await request(app).get(`/api/card-receipts/expenses?scope=todo`)).body.expenses.map((e: { id: string }) => e.id)).not.toContain(missingId);
    who = ACCOUNTANT;
  });
});

describe('review B9: a refunded charge needs no receipt', () => {
  it('turns a Missing receipt row into a refunded-charge row when the refund arrives (the charge and its refund stay rows, netting to zero), and asks for none when both come together', async () => {
    who = ACCOUNTANT;
    const first = await post('import', [line('11/22/2026', 'BEST BUY', 200, 'ref-bb', '-92069')]);
    expect(first.body.check).toMatchObject({ created: 1 });
    const [bb] = await db.select().from(cardStatementLines).where(eq(cardStatementLines.reference, 'ref-bb'));
    const missingId = bb!.expenseId!;
    // The refund comes in a later file.
    const second = await post('import', [line('11/23/2026', 'BEST BUY', -200, 'ref-bb-refund', '-92069')]);
    // Since 2026-11-25 the refunded charge is not voided: its row becomes a Waiting-for-Accounting row, and the refund is a row too.
    expect(second.body.check).toMatchObject({ retired: 0, created: 0, statementRows: 2 });
    const [kept] = await db.select().from(cardExpenses).where(eq(cardExpenses.id, missingId));
    expect(kept).toMatchObject({ status: 'waiting', statementKind: 'refunded_charge', voidedAt: null, cents: 20000 });
    const [refundLine] = await db.select().from(cardStatementLines).where(eq(cardStatementLines.reference, 'ref-bb-refund'));
    const [refundRow] = await db.select().from(cardExpenses).where(eq(cardExpenses.id, refundLine!.expenseId!));
    expect(refundRow).toMatchObject({ status: 'waiting', statementKind: 'refund', cents: -20000 });
    const view = (await request(app).get('/api/card-receipts/statements?month=2026-11')).body;
    // The charge now has a row of its own (waiting for Accounting), so Statements reads it like Expenses does (2026-12-12), and so does the refund.
    const chargeLine = view.lines.find((x: { reference: string }) => x.reference === 'ref-bb');
    expect(chargeLine).toMatchObject({ status: 'matched', expenseStatus: 'waiting' });
    expect(chargeLine.stage).toMatchObject({ label: 'Waiting for Accounting' });
    expect(view.lines.find((x: { reference: string }) => x.reference === 'ref-bb-refund')).toMatchObject({ status: 'matched', expenseStatus: 'waiting' });
    // Charge and refund in one file: no Missing row is ever made; both are rows, waiting for Accounting.
    const together = await post('import', [line('11/24/2026', 'LOWES', 80, 'ref-lw', '-92069'), line('11/25/2026', 'LOWES', -80, 'ref-lw-refund', '-92069')]);
    expect(together.body.check).toMatchObject({ created: 0, statementRows: 2 });
    // An ordinary charge on the card is still asked for.
    const plain = await post('import', [line('11/26/2026', 'SHELL OIL', 41.5, 'ref-sh', '-92069')]);
    expect(plain.body.check).toMatchObject({ created: 1 });
  });
});

describe('a person removes a Missing receipt row (2026-11-25)', () => {
  const SRINI_USER = { id: SRINI, displayName: 'Srini Manam', role: 'sales_rep', location: 'Seattle', permissions: ['use_card_receipts'] };
  const ACCT_VOID = { ...ACCOUNTANT, permissions: ['check_amex_statements', 'void_any_card_receipt'] };
  const ACCT_DELETE = { ...ACCOUNTANT, permissions: ['check_amex_statements', 'delete_card_receipts'] };
  const rowOf = async (reference: string) => {
    const [l] = await db.select().from(cardStatementLines).where(eq(cardStatementLines.reference, reference));
    return l!;
  };
  const statusOf = async (reference: string) =>
    (await request(app).get('/api/card-receipts/statements?month=2026-11')).body.lines.find((x: { reference: string }) => x.reference === reference);

  it('Void any receipt voids it, and the next upload makes no new row; the charge reads Removed', async () => {
    who = ACCOUNTANT;
    const file = [line('11/14/2026', 'DISMISS ME', 18, 'ref-dismiss', '-93018', 'SRINI MANAM')];
    expect((await post('import', file)).body.check).toMatchObject({ created: 1 });
    const missing = (await rowOf('ref-dismiss')).expenseId!;
    // The holder can't clear their own Missing row; Accounting (Void any receipt) can.
    who = SRINI_USER;
    const holder = await request(app).post(`/api/card-receipts/expenses/${missing}/void`).send({ reason: 'not mine' });
    expect(holder.status).toBe(409);
    expect(holder.body.message).toMatch(/removed by Accounting/);
    who = ACCT_VOID;
    const res = await request(app).post(`/api/card-receipts/expenses/${missing}/void`).send({ reason: 'Not a business charge' });
    expect(res.status).toBe(200);
    expect(res.body.expense.voided).toBeTruthy();
    // Uploading again — the same file, or one that re-reads every waiting charge — leaves it alone.
    who = ACCOUNTANT;
    expect((await post('import', file)).body.check).toMatchObject({ created: 0, linked: 0 });
    expect((await post('import', [line('11/16/2026', 'ANOTHER', 5, 'ref-another', '-93018', 'SRINI MANAM')])).body.check).toMatchObject({ created: 1 });
    expect((await rowOf('ref-dismiss')).expenseId).toBe(missing);
    expect(await statusOf('ref-dismiss')).toMatchObject({ status: 'dismissed', stage: { label: 'Removed' } });
  });

  it('Delete receipts deletes it, keeps a copy, and the check never makes it again', async () => {
    who = ACCOUNTANT;
    const file = [line('11/15/2026', 'DELETE ME', 22, 'ref-delete', '-93018', 'SRINI MANAM')];
    expect((await post('import', file)).body.check).toMatchObject({ created: 1 });
    const missing = (await rowOf('ref-delete')).expenseId!;
    who = ACCT_DELETE;
    const res = await request(app).delete(`/api/card-receipts/expenses/${missing}`).send({ reason: 'Duplicate of another charge' });
    expect(res.status).toBe(200);
    expect(await db.select().from(cardExpenses).where(eq(cardExpenses.id, missing))).toHaveLength(0);
    who = ACCOUNTANT;
    const before = (await placeholders()).length;
    expect((await post('import', file)).body.check).toMatchObject({ created: 0 });
    expect((await placeholders()).length).toBe(before);
    expect(await statusOf('ref-delete')).toMatchObject({ status: 'dismissed' });
  });

  it('a receipt matched to a charge still can’t be voided or deleted', async () => {
    who = { ...ACCOUNTANT, permissions: ['check_amex_statements', 'void_any_card_receipt', 'delete_card_receipts'] };
    const matched = (await rowOf('ref-matched')).expenseId!;
    expect((await request(app).post(`/api/card-receipts/expenses/${matched}/void`).send({ reason: 'x' })).status).toBe(409);
    expect((await request(app).delete(`/api/card-receipts/expenses/${matched}`).send({ reason: 'a long enough reason' })).status).toBe(409);
    who = ACCOUNTANT;
  });
});

describe('a charge marked No receipt needed (2026-12-11)', () => {
  const MARKER = { ...ACCOUNTANT, permissions: [...switchesFor('accounting'), 'check_amex_statements', 'approve_card_receipts', 'mark_no_receipt'] };

  it('is a decision, not a stand-in: waiting for approval, and a later upload leaves it alone', async () => {
    who = ACCOUNTANT;
    const file = [line('11/17/2026', 'MONTHLY HOSTING', 22, 'ref-hosting', '-93018', 'SRINI MANAM')];
    expect((await post('import', file)).body.check).toMatchObject({ created: 1 });
    const [linked] = await db.select().from(cardStatementLines).where(eq(cardStatementLines.reference, 'ref-hosting'));
    const id = linked!.expenseId!;
    who = MARKER;
    const marked = await request(app).post(`/api/card-receipts/expenses/${id}/no-receipt`).send({ reason: 'recurring_subscription', detail: '', category: 'fuel' });
    expect(marked.status).toBe(200);
    expect(marked.body.expense).toMatchObject({ status: 'waiting', category: 'fuel', receiptUrl: '', noReceipt: { reason: 'recurring_subscription', byName: 'Ann Count' } });
    // The stored row carries it, and it is no longer a charge placeholder.
    const [stored] = await db.select().from(cardExpenses).where(eq(cardExpenses.id, id));
    expect(stored).toMatchObject({ status: 'waiting', noReceipt: expect.objectContaining({ reason: 'recurring_subscription', label: 'Recurring subscription' }) });
    // Uploading the statement again (or a newer one) changes nothing about it and makes no second row for the charge.
    who = ACCOUNTANT;
    const again = await post('import', file);
    expect(again.body.check).toMatchObject({ created: 0, linked: 0, retired: 0 });
    const [after] = await db.select().from(cardExpenses).where(eq(cardExpenses.id, id));
    expect(after).toMatchObject({ status: 'waiting', receiptUrl: '' });
    expect(after!.noReceipt).toEqual(stored!.noReceipt);
    expect((await db.select().from(cardStatementLines).where(eq(cardStatementLines.reference, 'ref-hosting')))[0]!.expenseId).toBe(id);
    // Accounting approves it like any receipt.
    who = MARKER;
    const approved = await request(app).post(`/api/card-receipts/expenses/${id}/approve`).send({});
    expect(approved.status).toBe(200);
    expect(approved.body.expense.status).toBe('approved');
    who = ACCOUNTANT;
  });
});
