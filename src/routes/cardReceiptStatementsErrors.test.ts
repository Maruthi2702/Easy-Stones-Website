/**
 * The statement routes' refusals and failures, through the real router on an in-memory Postgres: Credit Card Receipts not on
 * Postgres, a bad month, a file that is missing, too big or unreadable, a bad list of cards, a card that can't be set up, and a
 * read that fails (answers 500 and says so, never leaks the cause).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { utils, write } from 'xlsx';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import type { Db } from '../db/copy/plan.ts';
import { switchesFor } from '../testing/receiptSwitches.ts';

const state = vi.hoisted(() => ({ db: null as unknown, area: 'postgres', fail: '' }));
vi.mock('../services/statementNotice.ts', () => ({ notifyNewMissingReceipts: async () => ({ people: 0, emails: 0, pushes: 0 }) }));
vi.mock('../db/appDb.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../db/appDb.ts')>()),
  appDb: async () => state.db,
  areaOn: () => state.area
}));
vi.mock('../db/cardStatements/index.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../db/cardStatements/index.ts')>();
  const guard = <K extends keyof typeof real>(name: K) => (async (...a: unknown[]) => {
    if (state.fail === name) throw new Error('secret database detail');
    return (real[name] as (...x: unknown[]) => unknown)(...a);
  }) as unknown as (typeof real)[K];
  return { ...real, statementView: guard('statementView'), statementExport: guard('statementExport'), statementTieOut: guard('statementTieOut'), statementMonths: guard('statementMonths'), recheck: guard('recheck') };
});

const hex = (n: number) => n.toString(16).padStart(24, '0');
const SEATTLE = hex(1), MARU = hex(2), ACCT = hex(4), OTHER = hex(8), MARU_CARD = hex(5);
const PEOPLE = [
  { _id: MARU, username: 'maruthi', displayName: 'Maruthi Ponugupati', role: 'sales_rep', location: 'Seattle', isActive: true },
  { _id: ACCT, username: 'ann', displayName: 'Ann Count', role: 'accounting', location: 'Seattle', isActive: true },
  { _id: OTHER, username: 'zed', displayName: 'Zed Fox', role: 'sales_rep', location: 'Seattle', isActive: true }
];
vi.mock('../db/staff/index.ts', () => ({
  rolesList: async () => (await import('../testing/receiptSwitches.ts')).SEEDED_ROLES,
  findUsers: async () => PEOPLE,
  userById: async (id: unknown) => PEOPLE.find((p) => p._id === String(id)) ?? null,
  findRole: async () => null,
  userExists: async ({ _id }: { _id: string }) => PEOPLE.some((p) => p._id === _id)
}));

const { default: createRouter } = await import('./cardReceiptStatements.ts');
const { companyCards } = await import('../db/schema/cardsSuppliers.ts');
const { roles, users, locations } = await import('../db/schema/reference.ts');

const CHECKER = { id: ACCT, displayName: 'Ann Count', role: 'accounting', permissions: [...switchesFor('accounting'), 'check_amex_statements'] };
const MANAGER = { ...CHECKER, permissions: ['check_amex_statements', 'manage_company_cards'] };
const EXPORTER = { ...CHECKER, permissions: ['check_amex_statements', 'export_card_receipts'] };
let who: Record<string, unknown> = CHECKER;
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
  app = express();
  app.use(express.json());
  app.use('/api/card-receipts/statements', createRouter({ authenticate: (req, _res, next) => { (req as unknown as { user: unknown }).user = who; next(); } }));
}, 60_000);
afterAll(async () => { await client?.close(); });
afterEach(() => { who = CHECKER; state.area = 'postgres'; state.fail = ''; vi.restoreAllMocks(); });

const base = '/api/card-receipts/statements';
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);
const sheet = (rows: unknown[][]) => { const wb = utils.book_new(); utils.book_append_sheet(wb, utils.aoa_to_sheet(rows), 'Sheet1'); return write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer; };

describe('access and months', () => {
  it('needs the Amex check, and Credit Card Receipts on Postgres', async () => {
    who = { ...CHECKER, permissions: [] };
    expect((await request(app).get(`${base}?month=2026-11`)).status).toBe(403);
    who = CHECKER;
    state.area = 'mongo';
    const res = await request(app).get(`${base}?month=2026-11`);
    expect(res.status).toBe(503);
    expect(res.body.message).toMatch(/needs Credit Card Receipts on Postgres/);
  });

  it('refuses a month that is not YYYY-MM, on the page, the export and the tie-out', async () => {
    expect((await request(app).get(`${base}?month=nope`)).status).toBe(400);
    who = EXPORTER;
    expect((await request(app).get(`${base}/export?month=2026-13&bank=amex`)).body.message).toMatch(/statement month/);
    expect((await request(app).get(`${base}/tie-out?month=x&bank=amex`)).status).toBe(400);
  });

  it('the download needs an Export switch as well', async () => {
    expect((await request(app).get(`${base}/export?month=2026-11&bank=amex`)).status).toBe(403);
  });
});

describe('reads that fail say so and keep the cause to themselves', () => {
  it.each([
    ['statementView', () => request(app).get(`${base}?month=2026-11`), 'Could not load the Amex check.'],
    ['statementExport', () => { who = EXPORTER; return request(app).get(`${base}/export?month=2026-11&bank=amex`); }, 'Could not build the statement download.'],
    ['statementTieOut', () => request(app).get(`${base}/tie-out?month=2026-11&bank=amex`), 'Could not work out the statement’s tie-out.'],
    ['statementMonths', () => request(app).get(`${base}/months?bank=amex`), 'Could not list the statements.']
  ])('%s', async (name, call, message) => {
    quiet();
    state.fail = name;
    const res = await call();
    expect(res.status).toBe(500);
    expect(res.body.message).toBe(message);
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });

  it('the months list answers for a bank with nothing on it', async () => {
    const res = await request(app).get(`${base}/months?bank=encore`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ issuer: 'encore', months: [], notOnStatement: 0 });
  });
});

describe('uploads that are turned away', () => {
  it('asks for the file, by bank', async () => {
    expect((await request(app).post(`${base}/preview`).field('issuer', 'amex')).body.message).toBe('Choose Amex’s activity export (.xlsx).');
    expect((await request(app).post(`${base}/preview`).field('issuer', 'encore')).body.message).toBe('Choose Encore’s transactions export (.xlsx).');
  });

  it('turns away a file over 10 MB', async () => {
    const res = await request(app).post(`${base}/preview`).attach('file', Buffer.alloc(10 * 1024 * 1024 + 10), 'big.xlsx');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('That file is over 10 MB.');
  });

  it('turns away a second file as unreadable', async () => {
    const res = await request(app).post(`${base}/preview`).attach('file', Buffer.from('a'), 'a.xlsx').attach('file', Buffer.from('b'), 'b.xlsx');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('The file could not be read.');
  });

  it('turns away something that is not the bank\'s export', async () => {
    const res = await request(app).post(`${base}/preview`).attach('file', Buffer.from('not a workbook'), 'a.xlsx');
    expect(res.status).toBe(400);
    expect(typeof res.body.message).toBe('string');
    const wrong = await request(app).post(`${base}/import`).field('issuer', 'encore').attach('file', sheet([['nothing', 'useful']]), 'a.xlsx');
    expect(wrong.status).toBe(400);
  });
});

describe('cards picked with an upload, and set up on their own', () => {
  const upload = (cards: string) => request(app).post(`${base}/import`).field('cards', cards).attach('file', sheet([['x']]), 'a.xlsx');

  it('a list that is not JSON or not a list is refused before the file is read, or after it is found unreadable', async () => {
    // Either way the person is told, never a 500.
    for (const bad of ['{nope', '{"a":1}']) {
      const res = await upload(bad);
      expect([400, 409]).toContain(res.status);
    }
  });

  it('setting up a card needs a cardholder, and then Manage cards', async () => {
    expect((await request(app).post(`${base}/cards`).send({ digits: '12345' })).body.message).toBe('Choose the cardholder.');
    expect((await request(app).post(`${base}/cards`).send({ digits: '12345', userId: OTHER })).status).toBe(403);
  });

  it('refuses a cardholder id that is not an id, someone not on staff, and a card already set up', async () => {
    who = MANAGER;
    expect((await request(app).post(`${base}/cards`).send({ digits: '12345', userId: 'nope' })).body).toMatchObject({ message: 'Choose the cardholder again.', digits: '12345' });
    expect((await request(app).post(`${base}/cards`).send({ digits: '12345', userId: hex(99) })).body.message).toBe('That person isn’t on the staff list.');
    const dup = await request(app).post(`${base}/cards`).send({ digits: '92069', userId: OTHER });
    expect(dup.status).toBe(409);
    expect(dup.body.message).toMatch(/already set up/);
  });

  it('a person who already has a card needs the replacement confirmed, and a name that does not match stays refused', async () => {
    who = MANAGER;
    const plain = await request(app).post(`${base}/cards`).send({ digits: '55555', userId: MARU });
    expect(plain.status).toBe(409);
    expect(plain.body.message).toMatch(/already has card MARU92069\. Confirm the replacement/);
    const replace = await request(app).post(`${base}/cards`).send({ digits: '55555', userId: MARU, replace: true });
    expect(replace.status).toBe(409);
    expect(replace.body.message).toMatch(/One card per person/);
    who = CHECKER;
    // Without Manage cards the route itself says no before any of this.
    expect((await request(app).post(`${base}/cards`).send({ digits: '55555', userId: MARU, replace: true })).status).toBe(403);
  });

  it('sets up a new card for someone without one', async () => {
    who = MANAGER;
    const res = await request(app).post(`${base}/cards`).send({ digits: '77777', userId: OTHER });
    expect(res.status).toBe(200);
    expect(res.body.check).toBeTruthy();
  });

  it('a set-up that fails for another reason answers 500 and changes nothing', async () => {
    who = MANAGER;
    quiet();
    state.fail = 'recheck';
    const res = await request(app).post(`${base}/cards`).send({ digits: '88888', userId: ACCT });
    expect(res.status).toBe(500);
    expect(res.body.message).toBe('Could not set up the card. Nothing was changed.');
  });
});
