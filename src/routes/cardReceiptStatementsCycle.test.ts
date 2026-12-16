/**
 * Encore's Statement Cycle (2026-12-11): the closing day of the bank statement each row is on fills the statement month, warns
 * when the month picked is another, and puts each line of a file spanning several statements on its own — through the real
 * router on an in-memory Postgres (PGlite). Staff reads are stubbed.
 */
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { utils, write } from 'xlsx';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import type { Db } from '../db/copy/plan.ts';

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../db/appDb.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../db/appDb.ts')>()),
  appDb: async () => state.db,
  areaOn: () => 'postgres'
}));

const hex = (n: number) => n.toString(16).padStart(24, '0');
const SEATTLE = hex(1), ACCT = hex(4);
const PEOPLE = [{ _id: ACCT, username: 'ann', displayName: 'Ann Count', role: 'accounting', location: 'Seattle', isActive: true }];
vi.mock('../db/staff/index.ts', () => ({
  findUsers: async () => PEOPLE,
  userById: async (id: unknown) => PEOPLE.find((p) => p._id === String(id)) ?? null,
  findRole: async () => null,
  userExists: async ({ _id }: { _id: string }) => PEOPLE.some((p) => p._id === _id)
}));

const { default: createCardReceiptStatementsRouter } = await import('./cardReceiptStatements.ts');
const { cardStatementLines, cardStatementImports } = await import('../db/schema/cardStatements.ts');
const { roles, users, locations } = await import('../db/schema/reference.ts');

const ACCOUNTANT = { id: ACCT, displayName: 'Ann Count', role: 'accounting', permissions: ['check_amex_statements', 'manage_company_cards'] };

const HEADER = ['Posted', 'Occurred', 'Merchant Name', 'Merchant City', 'Merchant State', 'Merchant Zip Code', 'Merchant Country', 'Originating Account Name', 'Originating Account Number',
  'MCC/SIC Code', 'MCC Description', 'Original Amount', 'Original Currency Code', 'Currency Desc', 'Conversion Rate', 'Billed Amount', 'Memo', 'Debit Credit', 'Reference Number', 'Statement Cycle', 'Account Name', 'Account Number'];
const line = (occurred: string, merchant: string, amount: number, ref: string, cycle: unknown) =>
  [occurred, occurred, merchant, 'SEATTLE', 'WA', '98101', 'USA', 'SOME ONE', '448462******1111', '5812', 'EATING PLACES', amount, 'USD', '', '1', amount, 'FALSE', 'D', ref, cycle, 'TEST CORP', '448462******9799'];
const xlsx = (rows: unknown[][]) => {
  const wb = utils.book_new();
  utils.book_append_sheet(wb, utils.aoa_to_sheet([HEADER, ...rows]), 'Sheet1');
  return write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
};
// One file over two Encore statements: two lines on October's (closing Oct 16), three on November's (closing Nov 16, an Excel day number).
const TWO = [
  line('10/14/26', 'CAFE A', 10, 'C-a', '10/16/26'),
  line('10/15/26', 'CAFE B', 11, 'C-b', '10/16/26'),
  line('10/20/26', 'CAFE C', 12, 'C-c', 46342),
  line('11/02/26', 'CAFE D', 13, 'C-d', 46342),
  line('11/15/26', 'CAFE E', 14, 'C-e', 46342)
];
const ONE = [line('11/20/26', 'CAFE F', 15, 'C-f', '12/16/26'), line('12/01/26', 'CAFE G', 16, 'C-g', '12/16/26')];

let client: PGlite, db: Db, app: express.Express;
beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  state.db = db;
  await db.insert(roles).values([{ id: hex(51), name: 'accounting', displayName: 'Accounting' }]);
  await db.insert(locations).values({ id: SEATTLE, name: 'Seattle' });
  await db.insert(users).values(PEOPLE.map((p) => ({ id: p._id, username: p.username, displayName: p.displayName, passwordHash: 'x', role: p.role, homeLocationId: SEATTLE })));
  app = express();
  app.use(express.json());
  const authenticate: express.RequestHandler = (req, _res, next) => { (req as unknown as { user: unknown }).user = ACCOUNTANT; next(); };
  app.use('/api/card-receipts/statements', createCardReceiptStatementsRouter({ authenticate }));
}, 60_000);
afterAll(async () => { await client?.close(); });

const post = (path: string, rows: unknown[][], fields: Record<string, string> = {}) => {
  let r = request(app).post(`/api/card-receipts/statements/${path}`).field('issuer', 'encore');
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  return r.attach('file', xlsx(rows), 'encore.xlsx');
};
const monthsOf = async () => Object.fromEntries((await db.select().from(cardStatementLines)).map((l) => [l.reference.replace(/^ENC-/, '').split('-').slice(0, 2).join('-'), l.statementMonth]));

describe('Encore’s Statement Cycle', () => {
  it('a file on one statement starts on that statement’s month, and says so when another is picked (a warning, not a block)', async () => {
    const res = await post('preview', ONE);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ statementMonth: '2026-12', defaultMonth: '2026-12', byCycle: false, cycle: { mismatch: 0, unknown: 0, cycles: [{ day: '2026-12-16', count: 2 }] } });
    const picked = await post('preview', ONE, { statementMonth: '2026-11' });
    expect(picked.status).toBe(200);
    expect(picked.body).toMatchObject({ statementMonth: '2026-11', defaultMonth: '2026-12', cycle: { mismatch: 2 } });
  });

  it('a file over several statements puts each line on its own, unless told to put them all on one', async () => {
    const preview = await post('preview', TWO);
    expect(preview.body).toMatchObject({ statementMonth: '2026-11', byCycle: true, cycle: { mismatch: 0, cycles: [{ month: '2026-10', count: 2 }, { month: '2026-11', count: 3 }] } });
    const all = await post('preview', TWO, { byCycle: '0' });
    expect(all.body).toMatchObject({ statementMonth: '2026-11', byCycle: false, cycle: { mismatch: 2 } });

    const res = await post('import', TWO);
    expect(res.status).toBe(200);
    expect(await monthsOf()).toEqual({ 'C-a': '2026-10', 'C-b': '2026-10', 'C-c': '2026-11', 'C-d': '2026-11', 'C-e': '2026-11' });
    const [upload] = await db.select().from(cardStatementImports);
    expect(upload).toMatchObject({ statementMonth: '2026-11' });
    expect(upload!.summary).toMatchObject({ byCycle: true, cycles: [{ month: '2026-10' }, { month: '2026-11' }] });
  });

  it('the same file again on its own statements changes nothing; all on November asks first about October’s two', async () => {
    const again = await post('import', TWO);
    expect(again.status).toBe(200);
    expect(again.body.elsewhere).toEqual([]);
    const allNov = await post('import', TWO, { byCycle: '0', statementMonth: '2026-11' });
    expect(allNov.status).toBe(409);
    expect(allNov.body).toMatchObject({ code: 'month_conflict', elsewhere: [{ month: '2026-10', count: 2 }] });
    const moved = await post('import', TWO, { byCycle: '0', statementMonth: '2026-11', elsewhere: 'move' });
    expect(moved.status).toBe(200);
    expect(Object.values(await monthsOf())).toEqual(['2026-11', '2026-11', '2026-11', '2026-11', '2026-11']);
  });

  it('the month picker gives a statement its own days, not the whole file’s range', async () => {
    // One file over November's statement (closing Nov 16) and December's, uploaded on November.
    const SPAN = [line('11/02/26', 'CAFE H', 20, 'D-a', '11/16/26'), line('12/10/26', 'CAFE I', 21, 'D-b', '12/16/26')];
    expect((await post('import', SPAN, { statementMonth: '2026-11', byCycle: '1' })).status).toBe(200);
    const { body } = await request(app).get('/api/card-receipts/statements/months?bank=encore');
    expect(body.months.find((m: { month: string }) => m.month === '2026-11')).toMatchObject({ from: '2026-10-14', to: '2026-11-16' });
    expect(body.months.find((m: { month: string }) => m.month === '2026-12')).toMatchObject({ from: '2026-12-10', to: '2026-12-10' });
  });
});
