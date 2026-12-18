/**
 * "Charge changed, please verify" (2026-12-17, src/utils/chargeChange.ts): a later upload that changes a charge a real receipt
 * answers keeps the receipt linked and flags it; its cardholder (or Accounting) accepts the bank's figures or says it isn't that
 * charge. Through the real statements router and the receipts router on an in-memory Postgres (PGlite).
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
vi.mock('../services/statementNotice.ts', () => ({
  notifyNewMissingReceipts: async () => ({ people: 0, emails: 0, pushes: 0 }),
  notifyChangedCharges: async (changed: unknown[]) => { state.notified.push(changed); return { people: 0, emails: 0, pushes: 0 }; }
}));
vi.mock('../db/appDb.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../db/appDb.ts')>()),
  appDb: async () => state.db,
  areaOn: () => 'postgres'
}));

const hex = (n: number) => n.toString(16).padStart(24, '0');
const SEATTLE = hex(1), MARU = hex(2), SRINI = hex(3), ACCT = hex(4), MARU_CARD = hex(5), SRINI_CARD = hex(6);
const PEOPLE = [
  { _id: MARU, username: 'maruthi', displayName: 'Maruthi Ponugupati', role: 'sales_rep', location: 'Seattle', isActive: true },
  { _id: SRINI, username: 'srini', displayName: 'Srini Manam', role: 'sales_rep', location: 'Seattle', isActive: true },
  { _id: ACCT, username: 'ann', displayName: 'Ann Count', role: 'accounting', location: 'Seattle', isActive: true }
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
const { cardStatementLines } = await import('../db/schema/cardStatements.ts');
const { cardExpenses, companyCards, receiptCategories } = await import('../db/schema/cardsSuppliers.ts');
const { roles, users, locations } = await import('../db/schema/reference.ts');

const ACCOUNTANT = { id: ACCT, displayName: 'Ann Count', role: 'accounting', permissions: [...switchesFor('accounting'), 'check_amex_statements', 'use_card_receipts', 'edit_any_card_receipt'] };
const MARUTHI = { id: MARU, displayName: 'Maruthi Ponugupati', role: 'sales_rep', location: 'Seattle', permissions: ['use_card_receipts'] };
const SRINIVAS = { id: SRINI, displayName: 'Srini Manam', role: 'sales_rep', location: 'Seattle', permissions: ['use_card_receipts'] };
let who: Record<string, unknown> = ACCOUNTANT;

const HEADER = ['Date', 'Receipt', 'Description', 'Card Member', 'Account #', 'Amount', 'Extended Details', 'Appears On Your Statement As', 'Address', 'City/State', 'Zip Code', 'Country', 'Reference', 'Category'];
const line = (date: string, desc: string, amount: number, ref: string, account = '-92069', member = 'MARUTHI PONUGUPATI') =>
  [date, '', desc, member, account, amount, '', desc, '', 'SEATTLE WA', '98101', 'UNITED STATES', ref, 'Restaurant-Restaurant'];
const xlsx = (rows: unknown[][]) => {
  const wb = utils.book_new();
  utils.book_append_sheet(wb, utils.aoa_to_sheet([['Transaction Details', 'Business Platinum Card® / Nov 1, 2026 to Nov 30, 2026'], [], HEADER, ...rows]), 'Transaction Details');
  return write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
};

let client: PGlite, db: Db, app: express.Express;

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  state.db = db;
  await db.insert(roles).values([{ id: hex(50), name: 'sales_rep', displayName: 'Sales rep' }, { id: hex(51), name: 'accounting', displayName: 'Accounting', permissions: switchesFor('accounting') }]);
  await db.insert(locations).values({ id: SEATTLE, name: 'Seattle' });
  await db.insert(users).values(PEOPLE.map((p) => ({ id: p._id, username: p.username, displayName: p.displayName, passwordHash: 'x', role: p.role, homeLocationId: SEATTLE })));
  await db.insert(companyCards).values([
    { id: MARU_CARD, userId: MARU, label: 'MARU92069', lastDigits: '92069' },
    { id: SRINI_CARD, userId: SRINI, label: 'SRIN93018', lastDigits: '93018' }
  ]);
  await db.insert(receiptCategories).values({ id: hex(70), name: 'meals', label: 'Meals', subcategories: [] });
  app = express();
  app.use(express.json());
  const authenticate: express.RequestHandler = (req, _res, next) => { (req as unknown as { user: unknown }).user = who; next(); };
  app.use('/api/card-receipts/statements', createCardReceiptStatementsRouter({ authenticate }));
  app.use('/api/card-receipts', createCardReceiptsRouter({ authenticate, processBase64Image: async () => 'https://files.test/x.webp' }));
}, 60_000);
afterAll(async () => { await client?.close(); });

const upload = (path: 'preview' | 'import', rows: unknown[][]) =>
  request(app).post(`/api/card-receipts/statements/${path}`).field('statementMonth', '2026-11').attach('file', xlsx(rows), 'amex.xlsx');
const receipt = async (id: string) => (await db.select().from(cardExpenses).where(eq(cardExpenses.id, id)))[0]!;
const lineOf = async (reference: string) => (await db.select().from(cardStatementLines).where(eq(cardStatementLines.reference, reference)))[0]!;
const historyOf = async (id: string) => {
  const { cardExpenseHistory } = await import('../db/schema/cardsSuppliers.ts');
  return (await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, id))).sort((a, b) => a.position - b.position).map((h) => h.changes ?? '');
};
const approved = (id: string, merchant: string, day: string, cents: number) => db.insert(cardExpenses).values({
  id, userId: MARU, holderName: 'Maruthi Ponugupati', cardId: MARU_CARD, cardLabel: 'MARU92069', locationId: SEATTLE, day, month: day.slice(0, 7), merchant, cents,
  status: 'approved', category: 'meals', note: 'Lunch', receiptUrl: `https://files.test/${id}.webp`, approvedById: ACCT, approvedByName: 'Ann Count', approvedAt: new Date('2026-11-06T18:00:00Z')
});
const waiting = (id: string, merchant: string, day: string, cents: number) => db.insert(cardExpenses).values({
  id, userId: MARU, holderName: 'Maruthi Ponugupati', cardId: MARU_CARD, cardLabel: 'MARU92069', locationId: SEATTLE, day, month: day.slice(0, 7), merchant, cents,
  status: 'waiting', category: 'meals', note: 'Lunch', receiptUrl: `https://files.test/${id}.webp`
});

describe('a receipt whose charge changed in a later upload', () => {
  const RA = hex(100);

  it('stays linked and is flagged, with nothing made behind the holder’s back', async () => {
    await approved(RA, 'Jinya', '2026-11-04', 5040);
    expect((await upload('import', [line('11/05/2026', 'JINYA RAMEN BAR', 50.4, 'ref-a')])).status).toBe(200);
    expect((await lineOf('ref-a')).expenseId).toBe(RA);
    state.notified.length = 0;

    // The preview says what the file would do and changes nothing.
    const preview = await upload('preview', [line('11/05/2026', 'JINYA RAMEN BAR', 55.4, 'ref-a')]);
    expect(preview.status).toBe(200);
    expect(preview.body.changedCount).toBe(1);
    expect(preview.body.changed[0]).toMatchObject({ reference: 'ref-a', outcome: 'verify', expenseId: RA, userId: MARU, merchant: 'Jinya',
      receipt: { date: '2026-11-04', cents: 5040 }, now: { date: '2026-11-05', cents: 5540 } });
    expect((await receipt(RA)).chargeChange).toBeNull();
    expect((await lineOf('ref-a')).cents).toBe(5040);

    const res = await upload('import', [line('11/05/2026', 'JINYA RAMEN BAR', 55.4, 'ref-a')]);
    expect(res.status).toBe(200);
    expect(res.body.changedCount).toBe(1);
    expect((await lineOf('ref-a'))).toMatchObject({ expenseId: RA, cents: 5540 });
    const flagged = await receipt(RA);
    expect(flagged).toMatchObject({ status: 'approved', cents: 5040 });
    expect(flagged.chargeChange).toMatchObject({ reference: 'ref-a', issuer: 'amex', by: 'Ann Count', was: { date: '2026-11-05', cents: 5040 }, now: { date: '2026-11-05', cents: 5540 } });
    expect((await historyOf(RA)).at(-1)).toBe('Amex charge ref-a changed in a later upload: $50.40 on 11-05-2026 → $55.40 on 11-05-2026 — please verify');
    // No Missing receipt row was made beside the old receipt, and the holder is told (when the reminders switch is on).
    expect(await db.select().from(cardExpenses).where(eq(cardExpenses.status, 'missing'))).toHaveLength(0);
    expect(state.notified).toHaveLength(1);
    expect(state.notified[0]).toMatchObject([{ outcome: 'verify', userId: MARU, reference: 'ref-a' }]);
  });

  it('the same file again asks nothing new and writes nothing new', async () => {
    const before = (await historyOf(RA)).length;
    state.notified.length = 0;
    const again = await upload('import', [line('11/05/2026', 'JINYA RAMEN BAR', 55.4, 'ref-a')]);
    expect(again.body.changedCount).toBe(0);
    expect(await historyOf(RA)).toHaveLength(before);
    expect(state.notified).toHaveLength(0);
  });

  it('is on its holder’s To do whatever its status, and the screens are told who may decide', async () => {
    who = MARUTHI;
    const todo = (await request(app).get('/api/card-receipts/expenses?scope=todo')).body.expenses;
    const mine = todo.find((e: { id: string }) => e.id === RA);
    expect(mine).toMatchObject({ status: 'approved', chargeChange: { reference: 'ref-a', now: { cents: 5540 } }, actions: { verifyChange: true } });
    who = { ...ACCOUNTANT, permissions: [...(ACCOUNTANT.permissions as string[]), 'view_all_card_receipts'] };
    const asAccounting = (await request(app).get('/api/card-receipts/expenses?month=2026-11&scope=all')).body.expenses.find((e: { id: string }) => e.id === RA);
    expect(asAccounting.actions.verifyChange).toBe(true);
    who = ACCOUNTANT;
  });

  it('shows on the Statements tab as "Charge changed"', async () => {
    const res = await request(app).get('/api/card-receipts/statements?month=2026-11');
    const l = res.body.lines.find((x: { reference: string }) => x.reference === 'ref-a');
    expect(l.stage).toMatchObject({ label: 'Charge changed', tone: 'back', detail: 'Maruthi to verify' });
  });

  it('is not anyone else’s to decide', async () => {
    who = SRINIVAS;
    expect((await request(app).post(`/api/card-receipts/expenses/${RA}/charge-change/accept`).send({})).status).toBe(404);
    expect((await request(app).post(`/api/card-receipts/expenses/${RA}/charge-change/release`).send({})).status).toBe(404);
    who = { id: SRINI, displayName: 'Srini Manam', role: 'sales_rep', permissions: [] };
    expect((await request(app).post(`/api/card-receipts/expenses/${RA}/charge-change/accept`).send({})).status).toBe(403);
    expect((await receipt(RA)).chargeChange).not.toBeNull();
  });

  it('accepting takes the bank’s figures, takes back the approvals and keeps the link', async () => {
    who = MARUTHI;
    const res = await request(app).post(`/api/card-receipts/expenses/${RA}/charge-change/accept`).send({});
    expect(res.status).toBe(200);
    expect(res.body.clearedApprovals).toBe(true);
    expect(res.body.expense).toMatchObject({ cents: 5540, status: 'waiting', chargeChange: null, approval: null });
    const now = await receipt(RA);
    expect(now).toMatchObject({ cents: 5540, status: 'waiting', chargeChange: null, approvedById: null });
    expect((await historyOf(RA)).at(-1)).toBe('Accepted the bank’s change · total $50.40 → $55.40 · date 11-04-2026 → 11-05-2026 · approvals cleared (Amex charge ref-a)');
    expect((await lineOf('ref-a')).expenseId).toBe(RA);
    // Nothing is left to verify.
    const again = await request(app).post(`/api/card-receipts/expenses/${RA}/charge-change/accept`).send({});
    expect(again.status).toBe(409);
    who = ACCOUNTANT;
  });
});

describe('"Not this charge"', () => {
  const RB = hex(110);
  it('lets the receipt go and makes the charge a Missing receipt row again', async () => {
    await waiting(RB, 'Chevron', '2026-11-06', 1200);
    await upload('import', [line('11/06/2026', 'CHEVRON 0207730', 12, 'ref-b')]);
    expect((await lineOf('ref-b')).expenseId).toBe(RB);
    await upload('import', [line('11/06/2026', 'CHEVRON 0207730', 13, 'ref-b')]);
    expect((await receipt(RB)).chargeChange).not.toBeNull();

    who = ACCOUNTANT; // Accounting may edit any receipt, so may decide for the holder.
    const res = await request(app).post(`/api/card-receipts/expenses/${RB}/charge-change/release`).send({});
    expect(res.status).toBe(200);
    expect(res.body.expense).toMatchObject({ id: RB, cents: 1200, status: 'waiting', chargeChange: null });
    const l = await lineOf('ref-b');
    expect(l.expenseId).not.toBeNull();
    expect(l.expenseId).not.toBe(RB);
    expect(await receipt(l.expenseId!)).toMatchObject({ status: 'missing', cents: 1300, userId: MARU });
    expect((await historyOf(RB)).at(-1)).toBe('Not the Amex charge ref-b: the receipt was let go of it');
  });
});

describe('a later file that puts the charge back', () => {
  const RC = hex(120);
  it('clears the flag by itself', async () => {
    await waiting(RC, 'Starbucks', '2026-11-07', 2000);
    await upload('import', [line('11/07/2026', 'STARBUCKS', 20, 'ref-c')]);
    await upload('import', [line('11/07/2026', 'STARBUCKS', 21, 'ref-c')]);
    expect((await receipt(RC)).chargeChange).not.toBeNull();
    const back = await upload('import', [line('11/07/2026', 'STARBUCKS', 20, 'ref-c')]);
    expect(back.status).toBe(200);
    expect((await receipt(RC)).chargeChange).toBeNull();
    expect((await historyOf(RC)).at(-1)).toBe('Amex charge ref-c is back to matching this receipt');
    expect((await lineOf('ref-c')).expenseId).toBe(RC);
  });
});

describe('a day that moved too far, total unchanged', () => {
  const RD = hex(130);
  it('is flagged, and accepting it keeps the approvals', async () => {
    await approved(RD, 'Costco', '2026-11-08', 3000);
    await upload('import', [line('11/09/2026', 'COSTCO WHOLESALE', 30, 'ref-d')]);
    expect((await lineOf('ref-d')).expenseId).toBe(RD);
    // Within the check's three days: nothing to ask.
    await upload('import', [line('11/11/2026', 'COSTCO WHOLESALE', 30, 'ref-d')]);
    expect((await receipt(RD)).chargeChange).toBeNull();
    await upload('import', [line('11/20/2026', 'COSTCO WHOLESALE', 30, 'ref-d')]);
    expect((await receipt(RD)).chargeChange).toMatchObject({ now: { date: '2026-11-20', cents: 3000 } });
    who = MARUTHI;
    const res = await request(app).post(`/api/card-receipts/expenses/${RD}/charge-change/accept`).send({});
    expect(res.status).toBe(200);
    expect(res.body.clearedApprovals).toBe(false);
    expect(await receipt(RD)).toMatchObject({ day: '2026-11-20', month: '2026-11', cents: 3000, status: 'approved', approvedById: ACCT, chargeChange: null });
    who = ACCOUNTANT;
  });
});

describe('a charge that moved to another card', () => {
  const RE = hex(140);
  it('is let go with a line saying why, not left matched to the wrong card', async () => {
    await approved(RE, 'Shell', '2026-11-10', 4000);
    await upload('import', [line('11/10/2026', 'SHELL OIL', 40, 'ref-e')]);
    expect((await lineOf('ref-e')).expenseId).toBe(RE);
    const res = await upload('import', [line('11/10/2026', 'SHELL OIL', 40, 'ref-e', '-93018', 'SRINI MANAM')]);
    expect(res.status).toBe(200);
    expect(res.body.changed[0]).toMatchObject({ reference: 'ref-e', outcome: 'released' });
    expect((await receipt(RE))).toMatchObject({ status: 'approved', chargeChange: null });
    expect((await lineOf('ref-e')).expenseId).not.toBe(RE);
    expect((await historyOf(RE)).at(-1)).toBe('Amex charge ref-e moved to another card in a later upload, so it no longer answers this receipt');
  });
});
