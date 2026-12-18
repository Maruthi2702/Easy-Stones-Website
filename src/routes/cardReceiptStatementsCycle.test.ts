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
import { switchesFor } from '../testing/receiptSwitches.ts';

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
  rolesList: async () => (await import('../testing/receiptSwitches.ts')).SEEDED_ROLES,
  findUsers: async () => PEOPLE,
  userById: async (id: unknown) => PEOPLE.find((p) => p._id === String(id)) ?? null,
  findRole: async () => null,
  userExists: async ({ _id }: { _id: string }) => PEOPLE.some((p) => p._id === _id)
}));

const { default: createCardReceiptStatementsRouter } = await import('./cardReceiptStatements.ts');
const { cardStatementLines, cardStatementImports } = await import('../db/schema/cardStatements.ts');
const { roles, users, locations } = await import('../db/schema/reference.ts');

const ACCOUNTANT = { id: ACCT, displayName: 'Ann Count', role: 'accounting', permissions: [...switchesFor('accounting'), 'check_amex_statements', 'manage_company_cards'] };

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
  await db.insert(roles).values([{ id: hex(51), name: 'accounting', displayName: 'Accounting', permissions: switchesFor('accounting') }]);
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

describe('Encore’s Statement Cycle is kept for the badge, never used to pick the month', () => {
  it('a preview with no month picked suggests none and says nothing about the cycle', async () => {
    const res = await post('preview', ONE);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ dates: { from: expect.any(String) } });
    for (const gone of ['defaultMonth', 'cycle', 'byCycle']) expect(res.body).not.toHaveProperty(gone);
  });

  it('a real upload needs the month, and puts every line on it even when the file’s statement is another month', async () => {
    expect((await post('import', ONE)).status).toBe(400);
    // ONE's lines are on the statement closing Dec 16; the person picked November, so November it is — no warning, no block.
    const res = await post('import', ONE, { statementMonth: '2026-11' });
    expect(res.status).toBe(200);
    expect(Object.values(await monthsOf())).toEqual(['2026-11', '2026-11']);
  });

  it('a file over several statements goes wholly on the month picked, and its cycles are still saved for the Statements tab’s badge', async () => {
    const res = await post('import', TWO, { statementMonth: '2026-11' });
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('byCycle');
    const uploads = await db.select().from(cardStatementImports);
    const upload = uploads.at(-1)!;
    expect(upload).toMatchObject({ statementMonth: '2026-11' });
    expect(upload.summary).toMatchObject({ cycles: [{ month: '2026-10', count: 2 }, { month: '2026-11', count: 3 }] });
    expect(upload.summary).not.toHaveProperty('byCycle');
    expect(Object.values(await monthsOf()).every((m) => m === '2026-11')).toBe(true);
  });

  it('the same file again on the same month changes nothing and moves nothing', async () => {
    const again = await post('import', TWO, { statementMonth: '2026-11' });
    expect(again.status).toBe(200);
    expect(again.body.moved).toEqual([]);
    expect(again.body).toMatchObject({ added: 0, known: 5 });
  });

  it('the month picker shows the lines on a statement month, not the whole file’s range', async () => {
    // A file over November's and December's statements, uploaded on November; the person picks the month, nothing is worked out for them.
    const SPAN = [line('11/02/26', 'CAFE H', 20, 'D-a', '11/16/26'), line('12/10/26', 'CAFE I', 21, 'D-b', '12/16/26')];
    expect((await post('import', SPAN, { statementMonth: '2026-11' })).status).toBe(200);
    const { body } = await request(app).get('/api/card-receipts/statements/months?bank=encore');
    expect(body.months.find((m: { month: string }) => m.month === '2026-11')).toMatchObject({ from: '2026-10-14', to: '2026-12-10' });
  });
});
