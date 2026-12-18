/**
 * Statements by statement month (2026-12-11, owner; src/utils/statementMonth.ts): an upload names the bank statement its lines
 * are on, every line of the file is stored with it whatever its own day, the Statements tab and its download list a statement
 * month's lines, and a line already on another month moves only when the person says so. Through the real router on an
 * in-memory Postgres (PGlite).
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
import { statementExportRows, statementTotals } from '../utils/statementMonth.ts';
import { switchesFor } from '../testing/receiptSwitches.ts';

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../services/statementNotice.ts', () => ({ notifyNewMissingReceipts: async () => ({ people: 0, emails: 0, pushes: 0 }) }));
vi.mock('../db/appDb.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../db/appDb.ts')>()),
  appDb: async () => state.db,
  areaOn: () => 'postgres'
}));

const hex = (n: number) => n.toString(16).padStart(24, '0');
const SEATTLE = hex(1), MARU = hex(2), ACCT = hex(4), MARU_CARD = hex(5), RECEIPT = hex(6);
const PEOPLE = [
  { _id: MARU, username: 'maruthi', displayName: 'Maruthi Ponugupati', role: 'sales_rep', location: 'Seattle', isActive: true },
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
const { cardStatementLines, cardStatementImports } = await import('../db/schema/cardStatements.ts');
const { cardExpenses, companyCards, receiptCategories } = await import('../db/schema/cardsSuppliers.ts');
const { roles, users, locations } = await import('../db/schema/reference.ts');

const CHECKER = { id: ACCT, displayName: 'Ann Count', role: 'accounting', permissions: [...switchesFor('accounting'), 'check_amex_statements'] };
const EXPORTER = { ...CHECKER, permissions: ['check_amex_statements', 'export_card_receipts'] };
let who: Record<string, unknown> = CHECKER;

const HEADER = ['Date', 'Receipt', 'Description', 'Card Member', 'Account #', 'Amount', 'Extended Details', 'Appears On Your Statement As', 'Address', 'City/State', 'Zip Code', 'Country', 'Reference', 'Category'];
const line = (date: string, desc: string, amount: number, ref: string, account = '-92069', member = 'MARUTHI PONUGUPATI', category = 'Restaurant-Restaurant') =>
  [date, '', desc, member, account, amount, '', desc, '', 'SEATTLE WA', '98101', 'UNITED STATES', ref, category];
/** Amex's Oct 30 – Nov 27 statement: two lines dated before it began (Amex posted them in this period), a payment and the interest. */
const NOVEMBER = [
  line('10/27/2026', 'CHEVRON 0207730', 40, 'ref-oct27'),
  line('11/05/2026', 'JINYA RAMEN BAR', 50.4, 'ref-nov05'),
  line('11/20/2026', 'ONLINE PAYMENT - THANK YOU', -300, 'ref-pay', '-97001', 'SREEKANTH MANAM', ''),
  line('11/22/2026', 'SPRING CREEK IRVING', -5, 'ref-refund'),
  line('11/27/2026', 'Interest Charge on Pay Over Time Purchases', 12.34, 'ref-int', '-97001', 'SREEKANTH MANAM', 'Fees & Adjustments-Fees & Adjustments')
];
const SUMMARY = [
  ['Transaction Summary', 'Business Platinum Card® / Oct 30, 2026 to Nov 27, 2026', '', ''], [], ['SUMMARY', '', '', ''],
  ['', 'Pay in Full', 'Pay Over Time', 'Total'],
  ['Previous Balance', 100, 200, 300],
  ['Payments & Credits', '', '', -305],
  ['Charges', 90.4, 0, 90.4],
  ['Interest Charges', '', '', 12.34],
  ['Statement Balance', '', '', 97.74], [], ['ACTIVITY BY CARD', '', '', ''], ['Card Member', 'Payments & Credits', 'Charges', 'Total']
];
const xlsx = (rows: unknown[][], period = 'Oct 30, 2026 to Nov 27, 2026', summary: unknown[][] | null = SUMMARY) => {
  const wb = utils.book_new();
  utils.book_append_sheet(wb, utils.aoa_to_sheet([['Transaction Details', `Business Platinum Card® / ${period}`], [], HEADER, ...rows]), 'Transaction Details');
  if (summary) utils.book_append_sheet(wb, utils.aoa_to_sheet(summary), 'Transaction Summary');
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
  await db.insert(companyCards).values({ id: MARU_CARD, userId: MARU, label: 'MARU92069', lastDigits: '92069' });
  await db.insert(receiptCategories).values({ id: hex(70), name: 'meals', label: 'Meals', subcategories: [] });
  await db.insert(cardExpenses).values({ id: RECEIPT, userId: MARU, holderName: 'Maruthi Ponugupati', cardId: MARU_CARD, cardLabel: 'MARU92069', locationId: SEATTLE,
    day: '2026-11-05', month: '2026-11', merchant: 'Jinya', cents: 5040, status: 'approved', category: 'meals', note: 'Lunch with Acme',
    receiptUrl: '/api/card-receipts/files/a.jpg', approvedById: ACCT, approvedByName: 'Ann Count', approvedAt: new Date('2026-11-06T18:00:00Z') });
  app = express();
  app.use(express.json());
  const authenticate: express.RequestHandler = (req, _res, next) => { (req as unknown as { user: unknown }).user = who; next(); };
  app.use('/api/card-receipts/statements', createCardReceiptStatementsRouter({ authenticate }));
}, 60_000);
afterAll(async () => { await client?.close(); });

const post = (path: string, file: Buffer, fields: Record<string, string> = {}) => {
  let r = request(app).post(`/api/card-receipts/statements/${path}`).attach('file', file, 'activity.xlsx');
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  return r;
};
const monthsOf = async () => Object.fromEntries((await db.select().from(cardStatementLines)).map((l) => [l.reference, l.statementMonth]));

describe('an upload names its statement month', () => {
  it('previews with no month picked: the days its lines are dated, what the file adds up to and Amex’s own summary', async () => {
    const res = await post('preview', xlsx(NOVEMBER));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ moved: [], dates: { from: '2026-10-27' }, early: { count: 1, from: '2026-10-27', to: '2026-10-27' } });
    expect(res.body.dates.to >= '2026-11-05').toBe(true);
    // Nothing is suggested from the file any more: the person picks the month.
    expect(res.body).not.toHaveProperty('defaultMonth');
    expect(res.body).not.toHaveProperty('cycle');
    expect(res.body.totals).toMatchObject({ charges: { count: 2, cents: 9040 }, interest: { count: 1, cents: 1234 }, credits: { count: 1, cents: -500 },
      payments: { count: 1, cents: -30000 }, total: { count: 5, cents: -20226 }, pnl: { count: 4, cents: 9774 } });
    expect(res.body.summaryCheck).toMatchObject({ matches: true });
    expect(res.body.summaryCheck.rows.map((r: { key: string; ok: boolean }) => [r.key, r.ok])).toEqual([['charges', true], ['interest', true], ['paymentsCredits', true]]);
    expect(await db.select().from(cardStatementLines)).toHaveLength(0);
  });

  it('a summary that disagrees says so; a file without one is checked against nothing', async () => {
    const off = SUMMARY.map((r) => (r[0] === 'Charges' ? ['Charges', 0, 0, 99.99] : r));
    expect((await post('preview', xlsx(NOVEMBER, undefined, off))).body.summaryCheck).toMatchObject({ matches: false });
    expect((await post('preview', xlsx(NOVEMBER, undefined, null))).body.summaryCheck).toBeNull();
  });

  it('refuses a statement month that isn’t one', async () => {
    expect((await post('preview', xlsx(NOVEMBER), { statementMonth: '2026-13' })).status).toBe(400);
  });

  it('refuses a real upload with no month picked, changing nothing; the preview needs none', async () => {
    const res = await post('import', xlsx(NOVEMBER));
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Pick the statement month.');
    expect(await db.select().from(cardStatementLines)).toHaveLength(0);
    expect(await db.select().from(cardStatementImports)).toHaveLength(0);
  });

  it('stores every line of the file on the month picked, the Oct 27 one too, and lists them under November only', async () => {
    const res = await post('import', xlsx(NOVEMBER), { statementMonth: '2026-11' });
    expect(res.status).toBe(200);
    expect(res.body.moved).toEqual([]);
    expect(await monthsOf()).toEqual({ 'ref-oct27': '2026-11', 'ref-nov05': '2026-11', 'ref-pay': '2026-11', 'ref-refund': '2026-11', 'ref-int': '2026-11' });
    const [upload] = await db.select().from(cardStatementImports);
    expect(upload).toMatchObject({ statementMonth: '2026-11', periodFrom: '2026-10-30', periodTo: '2026-11-27' });
    expect(upload!.summary).toMatchObject({ bank: { charges: 9040, interest: 1234, paymentsCredits: -30500 }, totals: { pnl: { cents: 9774 } } });

    const view = (await request(app).get('/api/card-receipts/statements?month=2026-11')).body;
    expect(view.lines.map((l: { reference: string }) => l.reference).sort()).toEqual(['ref-int', 'ref-nov05', 'ref-oct27', 'ref-pay', 'ref-refund']);
    expect(view.monthImports).toEqual([expect.objectContaining({ statementMonth: '2026-11', summary: expect.objectContaining({ bank: expect.any(Object) }) })]);
    expect((await request(app).get('/api/card-receipts/statements?month=2026-10')).body.lines).toEqual([]);
  });

  it('a line uploaded before statement months existed is still listed by its own day', async () => {
    await db.insert(cardStatementLines).values({ reference: 'ref-legacy', issuer: 'amex', day: '2026-10-15', description: 'OLD LINE', digits: '92069', cents: 100,
      kind: 'charge', firstImportId: 'x', lastImportId: 'x', statementMonth: null });
    const october = (await request(app).get('/api/card-receipts/statements?month=2026-10')).body;
    expect(october.lines.map((l: { reference: string }) => l.reference)).toEqual(['ref-legacy']);
    await db.delete(cardStatementLines).where(eq(cardStatementLines.reference, 'ref-legacy'));
  });
});

describe('the last upload decides a line’s month', () => {
  const DECEMBER = [...NOVEMBER, line('12/02/2026', 'OFFICE DEPOT', 25, 'ref-dec02')];

  it('a preview says how many would move, and changes nothing', async () => {
    const preview = await post('preview', xlsx(DECEMBER, 'Nov 28, 2026 to Dec 27, 2026'), { statementMonth: '2026-12' });
    expect(preview.body).toMatchObject({ moved: [{ month: '2026-11', count: 5 }] });
    expect(await db.select().from(cardStatementLines)).toHaveLength(5);
    expect(new Set(Object.values(await monthsOf()))).toEqual(new Set(['2026-11']));
  });

  it('every line of the file goes on the month picked, the ones on another month moved and counted — no question asked', async () => {
    const res = await post('import', xlsx(DECEMBER, 'Nov 28, 2026 to Dec 27, 2026'), { statementMonth: '2026-12' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ statementMonth: '2026-12', moved: [{ month: '2026-11', count: 5 }] });
    expect(new Set(Object.values(await monthsOf()))).toEqual(new Set(['2026-12']));
    const uploads = await db.select().from(cardStatementImports);
    expect(uploads.at(-1)!.summary).toMatchObject({ moved: [{ month: '2026-11', count: 5 }] });
  });

  it('an older cached app that still sends keep or a per-statement choice gets the same answer: the month picked', async () => {
    const res = await post('import', xlsx(DECEMBER, 'Nov 28, 2026 to Dec 27, 2026'), { statementMonth: '2026-12', elsewhere: 'keep', byCycle: '1' });
    expect(res.status).toBe(200);
    expect(res.body.moved).toEqual([]);
    expect(new Set(Object.values(await monthsOf()))).toEqual(new Set(['2026-12']));
  });
  it('and back, the same way: the person picks November for the November file', async () => {
    const res = await post('import', xlsx(NOVEMBER), { statementMonth: '2026-11' });
    expect(res.status).toBe(200);
    expect(res.body.moved).toEqual([{ month: '2026-12', count: 5 }]);
    expect((await monthsOf())['ref-oct27']).toBe('2026-11');
  });
});

describe('the statement’s download', () => {
  it('needs an Export switch beside the Amex check', async () => {
    who = CHECKER;
    expect((await request(app).get('/api/card-receipts/statements/export?month=2026-11&bank=amex')).status).toBe(403);
  });

  it('lists every line of the bank’s statement month with its receipt, card payments included', async () => {
    who = EXPORTER;
    const res = await request(app).get('/api/card-receipts/statements/export?month=2026-11&bank=amex');
    expect(res.status).toBe(200);
    const lines = res.body.lines as Parameters<typeof statementExportRows>[0];
    expect(lines.map((l) => l.reference)).toEqual(['ref-oct27', 'ref-nov05', 'ref-pay', 'ref-refund', 'ref-int']);
    expect(lines.find((l) => l.reference === 'ref-nov05')).toMatchObject({ statementMonth: '2026-11', category: 'Meals', note: 'Lunch with Acme', receipt: 'Yes',
      approvedBy: 'Ann Count', approvedOn: '2026-11-06', location: 'Seattle', cardLabel: 'MARU92069', receiptLink: '/api/card-receipts/files/a.jpg' });
    const rows = statementExportRows(lines);
    expect(rows.find((r) => r.Reference === 'ref-pay')).toMatchObject({ 'Entry type': 'Payment', Category: 'Not in the P&L', 'Spent Amount': -300 });
    expect(rows.find((r) => r.Reference === 'ref-oct27')).toMatchObject({ Statement: '2026-11', 'Transaction Date': '10-27-2026' });
    expect(statementTotals(lines).total.cents).toBe(-20226);
    expect((await request(app).get('/api/card-receipts/statements/export?month=2026-11&bank=encore')).body.lines).toEqual([]);
    expect((await request(app).get('/api/card-receipts/statements/export?month=nov')).status).toBe(400);
    who = CHECKER;
  });
});
