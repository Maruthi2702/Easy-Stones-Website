/**
 * "Statement month" in the Period calendar (2026-12-11, owner; src/utils/statementScope.ts): Accounting and Admin list the receipts one
 * bank's statement answers, whatever their own day, on Expenses and Waiting for me, and the Statements tab says whether the month
 * ties out. Through the real routers on an in-memory Postgres (PGlite).
 */
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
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
const SEATTLE = hex(1), MARU = hex(2), ACCT = hex(4), AMEX_CARD = hex(5), ENCORE_CARD = hex(6), LOOSE_CARD = hex(7);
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
const { default: createCardReceiptsRouter } = await import('./cardReceipts.ts');
const { cardStatementLines } = await import('../db/schema/cardStatements.ts');
const { cardExpenses, companyCards } = await import('../db/schema/cardsSuppliers.ts');
const { roles, users, locations } = await import('../db/schema/reference.ts');

const ACCOUNTING = { id: ACCT, displayName: 'Ann Count', role: 'accounting', location: 'Seattle', permissions: [...switchesFor('accounting'), 'use_card_receipts', 'view_all_card_receipts', 'approve_card_receipts', 'check_amex_statements'] };
const EXPORTER = { ...ACCOUNTING, permissions: [...ACCOUNTING.permissions, 'export_card_receipts'] };
const EXPORT_NO_STATEMENTS = { ...EXPORTER, permissions: EXPORTER.permissions.filter((p) => p !== 'check_amex_statements') };
const NO_STATEMENTS = { ...ACCOUNTING, permissions: ['use_card_receipts', 'view_all_card_receipts', 'approve_card_receipts'] };
let who: Record<string, unknown> = ACCOUNTING;

const R = { oct27: hex(10), nov05: hex(11), encore: hex(12), unmatched: hex(13), early: hex(14), voided: hex(15), encoreLoose: hex(16) };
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
    { id: AMEX_CARD, userId: MARU, label: 'MARU92069', lastDigits: '92069', issuer: 'amex' },
    { id: ENCORE_CARD, userId: MARU, label: 'MARU3992', lastDigits: '3992', issuer: 'encore' },
    { id: LOOSE_CARD, userId: null, label: 'NOON55555', lastDigits: '55555', issuer: 'amex' }
  ]);
  const receipt = (id: string, over: Record<string, unknown>) => ({
    id, userId: MARU, holderName: 'Maruthi Ponugupati', cardId: AMEX_CARD, cardLabel: 'MARU92069', locationId: SEATTLE, merchant: 'Shop', cents: 1000, status: 'waiting',
    receiptUrl: 'https://files.test/a.webp', ...over
  }) as typeof cardExpenses.$inferInsert;
  await db.insert(cardExpenses).values([
    // Dated in October, on Amex's November statement.
    receipt(R.oct27, { day: '2026-10-27', month: '2026-10', cents: 4000, merchant: 'Chevron' }),
    receipt(R.nov05, { day: '2026-11-05', month: '2026-11', cents: 5040, merchant: 'Jinya', status: 'approved' }),
    receipt(R.encore, { day: '2026-11-06', month: '2026-11', cents: 1200, merchant: 'Fuel', cardId: ENCORE_CARD, cardLabel: 'MARU3992' }),
    // No statement line answers these.
    receipt(R.unmatched, { day: '2026-11-12', month: '2026-11', cents: 2500, merchant: 'Hardware' }),
    receipt(R.early, { day: '2026-10-01', month: '2026-10', merchant: 'Before the check began' }),
    receipt(R.voided, { day: '2026-11-13', month: '2026-11', merchant: 'Voided', voidedAt: new Date('2026-11-14T00:00:00Z'), voidReason: 'duplicate' }),
    receipt(R.encoreLoose, { day: '2026-11-07', month: '2026-11', merchant: 'Encore receipt', cardId: ENCORE_CARD, cardLabel: 'MARU3992' })
  ]);
  const line = (reference: string, over: Record<string, unknown>) => ({
    reference, issuer: 'amex', day: '2026-11-05', description: 'SHOP', cardMember: 'MARUTHI PONUGUPATI', digits: '92069', cents: 1000, kind: 'charge', cardId: AMEX_CARD,
    statementMonth: '2026-11', firstImportId: 'x', lastImportId: 'x', ...over
  });
  await db.insert(cardStatementLines).values([
    line('a-oct27', { day: '2026-10-27', cents: 4000, expenseId: R.oct27 }),
    line('a-nov05', { cents: 5040, expenseId: R.nov05 }),
    line('a-pay', { day: '2026-11-20', description: 'ONLINE PAYMENT - THANK YOU', cents: -30000, kind: 'credit', digits: '', cardId: null }),
    line('a-loose', { day: '2026-11-09', cents: 3300, digits: '55555', cardId: LOOSE_CARD }),
    line('e-fuel', { issuer: 'encore', digits: '3992', cardId: ENCORE_CARD, cents: 1200, expenseId: R.encore, day: '2026-11-06' })
  ]);
  app = express();
  app.use(express.json());
  const authenticate: express.RequestHandler = (req, _res, next) => { (req as unknown as { user: unknown }).user = who; next(); };
  app.use('/api/card-receipts/statements', createCardReceiptStatementsRouter({ authenticate }));
  app.use('/api/card-receipts', createCardReceiptsRouter({ authenticate, processBase64Image: async () => 'https://files.test/x.webp' }));
}, 60_000);
afterAll(async () => { await client?.close(); });

const list = async (query: string) => {
  const res = await request(app).get(`/api/card-receipts/expenses?${query}`);
  return { status: res.status, ids: ((res.body.expenses ?? []) as { id: string }[]).map((e) => e.id), body: res.body };
};

describe('Expenses by statement month', () => {
  it('lists the receipts a bank’s statement answers whatever their own day, newest first', async () => {
    const r = await list('scope=all&statementMonth=2026-11&bank=amex');
    expect(r.status).toBe(200);
    expect(r.ids).toEqual([R.nov05, R.oct27]);
  });
  it('with no bank lists both banks’ receipts together, and a bank narrows it', async () => {
    expect((await list('scope=all&statementMonth=2026-11')).ids).toEqual([R.encore, R.nov05, R.oct27]);
    expect((await list('scope=all&statementMonth=none')).ids).toEqual([R.unmatched, R.encoreLoose]);
  });
  it('is one bank when a bank is named', async () => {
    expect((await list('scope=all&statementMonth=2026-11&bank=encore')).ids).toEqual([R.encore]);
  });
  it('is empty for a month with no upload', async () => {
    expect((await list('scope=all&statementMonth=2026-10&bank=amex')).ids).toEqual([]);
  });
  it('“not on a statement yet” is the bank’s receipts from its start day that no line answers, voided ones left out', async () => {
    expect((await list('scope=all&statementMonth=none&bank=amex')).ids).toEqual([R.unmatched]);
    expect((await list('scope=all&statementMonth=none&bank=encore')).ids).toEqual([R.encoreLoose]);
  });
  it('without a pick the month list is unchanged', async () => {
    const r = await list('scope=all&month=2026-11');
    expect(r.ids).toContain(R.unmatched);
    expect(r.ids).not.toContain(R.oct27);
  });
});

describe('Waiting for me by statement month', () => {
  it('narrows what waits for the caller to that statement', async () => {
    expect((await list('scope=waiting')).ids.sort()).toEqual([R.oct27, R.unmatched, R.encore, R.encoreLoose, R.early].sort());
    expect((await list('scope=waiting&statementMonth=2026-11&bank=amex')).ids).toEqual([R.oct27]);
    expect((await list('scope=waiting&statementMonth=none&bank=amex')).ids).toEqual([R.unmatched]);
  });
});

describe('who may ask, and what is refused', () => {
  it('needs the Amex check switch', async () => {
    who = NO_STATEMENTS;
    expect((await list('scope=all&statementMonth=2026-11&bank=amex')).status).toBe(403);
    expect((await list('scope=waiting&statementMonth=2026-11&bank=amex')).status).toBe(403);
    expect((await list('scope=all&month=2026-11')).status).toBe(200);
    who = ACCOUNTING;
  });
  it('needs a real month and a real bank, and takes no bank as both banks', async () => {
    expect((await list('scope=all&statementMonth=2026-11')).status).toBe(200);
    expect((await list('scope=all&bank=amex')).status).toBe(400);
    expect((await list('scope=all&statementMonth=2026-11&bank=visa')).status).toBe(400);
    expect((await list('scope=all&statementMonth=2026-13&bank=amex')).status).toBe(400);
  });
});

describe('the tie-out', () => {
  it('counts the statement’s lines for the P&L, the ones an expense answers, the rest with why, and the card payments apart', async () => {
    const res = await request(app).get('/api/card-receipts/statements/tie-out?month=2026-11&bank=amex');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      period: { from: '2026-10-27', to: '2026-11-20' }, lines: 4, statement: { count: 3, cents: 12340 }, inList: { count: 2, cents: 9040 }, leftOut: { count: 1, cents: 3300 }, payments: { count: 1, cents: -30000 }, ties: false
    });
    expect(res.body.reasons).toEqual([expect.objectContaining({ status: 'missing', count: 1, cents: 3300, noHolder: true, text: expect.stringMatching(/nobody holds/) })]);
    // …and flagged, with the card, so accounting can assign it.
    expect(res.body.leftOutLines).toEqual([expect.objectContaining({ reference: 'a-loose', cents: 3300, cardId: LOOSE_CARD, cardLabel: 'NOON55555', action: 'assign' })]);
  });
  it('needs the Amex check and a real statement month', async () => {
    expect((await request(app).get('/api/card-receipts/statements/tie-out?month=nov')).status).toBe(400);
    who = NO_STATEMENTS;
    expect((await request(app).get('/api/card-receipts/statements/tie-out?month=2026-11&bank=amex')).status).toBe(403);
    who = ACCOUNTING;
  });
});

describe('the statements to pick', () => {
  it('lists one bank’s months newest first with their line counts, and how many receipts are on none yet', async () => {
    const res = await request(app).get('/api/card-receipts/statements/months?bank=amex');
    expect(res.status).toBe(200);
    expect(res.body.months).toEqual([expect.objectContaining({ month: '2026-11', lines: 4 })]);
    expect(res.body.notOnStatement).toBe(1);
    const encore = await request(app).get('/api/card-receipts/statements/months?bank=encore');
    expect(encore.body.months).toEqual([expect.objectContaining({ month: '2026-11', lines: 1 })]);
    expect(encore.body.notOnStatement).toBe(1);
  });
  it('with no bank lists both banks, each month saying what each bank has, and the receipts on none yet for both', async () => {
    const res = await request(app).get('/api/card-receipts/statements/months');
    expect(res.status).toBe(200);
    expect(res.body.months).toEqual([expect.objectContaining({ month: '2026-11', lines: 5, banks: [expect.objectContaining({ issuer: 'amex', lines: 4 }), expect.objectContaining({ issuer: 'encore', lines: 1 })] })]);
    expect(res.body.notOnStatement).toBe(2);
  });
  it('needs the Amex check', async () => {
    who = NO_STATEMENTS;
    expect((await request(app).get('/api/card-receipts/statements/months?bank=amex')).status).toBe(403);
    who = ACCOUNTING;
  });
});

describe('Export follows the statement', () => {
  const get = (q: string) => request(app).get(`/api/card-receipts/expenses/export?${q}`);
  const ids = (body: { expenses?: { id: string }[] }) => (body.expenses ?? []).map((e) => e.id).sort();
  it('exports what the statement answers, with a Statement month column', async () => {
    who = EXPORTER;
    const res = await get('statementMonth=2026-11&bank=amex');
    expect(res.status).toBe(200);
    expect(ids(res.body)).toEqual([R.nov05, R.oct27].sort());
    expect(res.body.expenses.map((e: { statementMonth: string }) => e.statementMonth)).toEqual(['2026-11', '2026-11']);
  });
  it('“not on a statement yet” has a blank Statement month', async () => {
    who = EXPORTER;
    const res = await get('statementMonth=none&bank=amex');
    expect(ids(res.body)).toEqual([R.unmatched]);
    expect(res.body.expenses[0].statementMonth).toBe('');
  });
  it('a month export carries the column for someone who may use statements', async () => {
    who = EXPORTER;
    const res = await get('month=2026-11&bank=amex');
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(res.body.expenses.map((e: { id: string; statementMonth: string }) => [e.id, e.statementMonth]));
    expect(byId[R.nov05]).toBe('2026-11');
    expect(byId[R.unmatched]).toBe('');
  });
  it('is refused without the Amex check, and nobody else’s file gets the column', async () => {
    who = EXPORT_NO_STATEMENTS;
    expect((await get('statementMonth=2026-11&bank=amex')).status).toBe(403);
    const month = await get('month=2026-11');
    expect(month.status).toBe(200);
    expect(month.body.expenses.every((e: Record<string, unknown>) => !('statementMonth' in e))).toBe(true);
  });
  it('needs a real month and a real bank with a statement; no bank is both banks', async () => {
    who = EXPORTER;
    expect((await get('statementMonth=2026-11')).status).toBe(200);
    expect((await get('statementMonth=2026-11&bank=visa')).status).toBe(400);
    expect((await get('statementMonth=2026-13&bank=amex')).status).toBe(400);
    who = ACCOUNTING;
  });
});
