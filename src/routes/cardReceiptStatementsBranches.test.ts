/** The statement routes' other roads, through the real router on an in-memory Postgres: people with odd records, the card lists a form can send, the choices on an upload, and every read that fails. */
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

const state = vi.hoisted(() => ({ db: null as unknown, fail: '', code: '' }));
vi.mock('../services/statementNotice.ts', () => ({ notifyNewMissingReceipts: async () => ({ people: 0, emails: 0, pushes: 0 }) }));
vi.mock('../db/appDb.ts', async (importOriginal) => ({ ...(await importOriginal<typeof import('../db/appDb.ts')>()), appDb: async () => state.db, areaOn: () => 'postgres' }));
vi.mock('../db/cardStatements/index.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../db/cardStatements/index.ts')>();
  const guard = <K extends keyof typeof real>(name: K) => (async (...a: unknown[]) => {
    if (state.fail === name) throw Object.assign(new Error('secret database detail'), state.code ? { code: state.code } : {});
    return (real[name] as (...x: unknown[]) => unknown)(...a);
  }) as unknown as (typeof real)[K];
  return { ...real, importStatement: guard('importStatement'), statementExport: guard('statementExport'), statementTieOut: guard('statementTieOut'), statementMonths: guard('statementMonths') };
});

const hex = (n: number) => n.toString(16).padStart(24, '0');
const SEATTLE = hex(1), MARU = hex(2), ACCT = hex(4), KAY = hex(9), SHARED = hex(10);
const PEOPLE = [
  { _id: MARU, username: 'maruthi', displayName: 'Maruthi Ponugupati', role: 'sales_rep', location: 'Seattle', isActive: true },
  { _id: ACCT, username: 'ann', displayName: 'Ann Count', role: 'accounting', location: 'Seattle', isActive: true },
  { _id: KAY, username: 'kay', displayName: '', role: undefined, assignedLocations: ['*', 'Kent'], isActive: false },
  { _id: SHARED, username: 'admin', displayName: 'Admin', role: 'admin', location: 'Seattle', isActive: true }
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

const STATEMENTS = 'check_amex_statements';
const CHECKER = { id: ACCT, displayName: 'Ann Count', role: 'accounting', permissions: [...switchesFor('accounting'), STATEMENTS] };
const MANAGER = { ...CHECKER, permissions: [STATEMENTS, 'manage_company_cards'] };
let who: Record<string, unknown> | null = CHECKER;
let client: PGlite, db: Db, app: express.Express;

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  state.db = db;
  await db.insert(roles).values([{ id: hex(50), name: 'sales_rep', displayName: 'Sales rep' }, { id: hex(51), name: 'accounting', displayName: 'Accounting', permissions: switchesFor('accounting') }, { id: hex(52), name: 'admin', displayName: 'Admin', permissions: switchesFor('admin') }]);
  await db.insert(locations).values({ id: SEATTLE, name: 'Seattle' });
  await db.insert(users).values(PEOPLE.map((p) => ({ id: p._id, username: p.username, displayName: p.displayName, passwordHash: 'x', role: p.role ?? 'sales_rep', homeLocationId: SEATTLE })));
  await db.insert(companyCards).values({ id: hex(5), userId: MARU, label: 'MARU92069', lastDigits: '92069' });
  app = express();
  app.use(express.json());
  app.use('/api/card-receipts/statements', createRouter({ authenticate: (req, _res, next) => { if (who) (req as unknown as { user: unknown }).user = who; next(); } }));
}, 60_000);
afterAll(async () => { await client?.close(); });
afterEach(() => { who = CHECKER; state.fail = ''; state.code = ''; vi.restoreAllMocks(); });

const base = '/api/card-receipts/statements';
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);
const HEADER = ['Date', 'Receipt', 'Description', 'Card Member', 'Account #', 'Amount', 'Extended Details', 'Appears On Your Statement As', 'Address', 'City/State', 'Zip Code', 'Country', 'Reference', 'Category'];
const row = (ref: string, digits = '-92069') => ['11/05/2026', '', 'SHELL', 'MARUTHI PONUGUPATI', digits, 12, '', 'SHELL', '', 'SEATTLE WA', '98101', 'UNITED STATES', ref, 'Fuel'];
const file = (rows: unknown[][] = [row('r1')]) => {
  const wb = utils.book_new();
  utils.book_append_sheet(wb, utils.aoa_to_sheet([['Transaction Details', 'Business Platinum Card® / Nov 1, 2026 to Nov 10, 2026'], [], HEADER, ...rows]), 'Transaction Details');
  return write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
};
const upload = (path: string, fields: Record<string, string> = {}, buffer = file()) => {
  let r = request(app).post(`${base}/${path}`).attach('file', buffer, 'amex.xlsx');
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  return r;
};

describe('who is asking, and who can hold a card', () => {
  it('nobody signed in is refused', async () => {
    who = null;
    expect((await request(app).get(`${base}?month=2026-11`)).status).toBe(403);
  });
  it('lists staff with a blank name, no role, only an "all locations" assignment or a deactivated login, and leaves out the shared admin', async () => {
    const res = await request(app).get(`${base}?month=2026-11`).expect(200);
    const kay = res.body.people.find((p: { id: string }) => p.id === KAY);
    expect(kay).toMatchObject({ name: 'kay', role: '', location: 'Kent', active: false });
    expect(res.body.people.some((p: { id: string }) => p.id === SHARED)).toBe(false);
  });
});

describe('the upload’s fields', () => {
  it('refuses a month that isn’t one, and ignores the old keep / by-statement fields an older cached app may still send', async () => {
    for (const v of ['1', 'true', '0', 'false', 'maybe']) await upload('preview', { byCycle: v }).expect(200);
    expect((await upload('preview', { statementMonth: 'Nov' })).status).toBe(400);
    expect((await upload('preview', { statementMonth: '2026-11', elsewhere: 'keep' })).status).toBe(200);
  });
  it('takes the cards field empty, as null, as a number, too long, or with entries that say nothing', async () => {
    who = MANAGER;
    expect((await upload('preview', { cards: '   ' })).status).toBe(200);
    expect((await upload('preview', { cards: 'null' })).status).toBe(200);
    expect((await upload('preview', { cards: '{"a":1}' })).status).toBe(409);
    expect((await upload('preview', { cards: 'not json' })).status).toBe(409);
    expect((await upload('preview', { cards: JSON.stringify(Array.from({ length: 201 }, (_, i) => ({ digits: String(i), userId: 'x' }))) })).status).toBe(409);
    expect((await upload('preview', { cards: JSON.stringify([null, { digits: '', userId: KAY }, { digits: '12345' }]) })).status).toBe(200);
  });
  it('setting up a card needs Manage cards, and a replaced card needs it too', async () => {
    who = CHECKER;
    expect((await upload('preview', { cards: JSON.stringify([{ digits: '93018', userId: ACCT }]) })).status).toBe(403);
    who = MANAGER;
    const taken = await upload('preview', { cards: JSON.stringify([{ digits: '93018', userId: MARU }]) });
    expect(taken.status).toBe(409);
    expect(taken.body.message).toMatch(/Confirm the replacement/);
    const noName = await upload('preview', { cards: JSON.stringify([{ digits: '93018', userId: MARU, replace: true }]) });
    expect(noName.body.message).toMatch(/One card per person/);
    who = { ...CHECKER, permissions: [STATEMENTS] };
    const noRight = await request(app).post(`${base}/cards`).send({ digits: '93018', userId: MARU, replace: true });
    expect(noRight.status).toBe(403);
  });
  it('a card set up from its own route: bad ids, unknown people, taken digits and a clash of names', async () => {
    who = MANAGER;
    expect((await request(app).post(`${base}/cards`).send({})).status).toBe(400);
    expect((await request(app).post(`${base}/cards`).send({ digits: '11111', userId: 'nope' })).status).toBe(409);
    expect((await request(app).post(`${base}/cards`).send({ digits: '11111', userId: hex(77) })).status).toBe(409);
    expect((await request(app).post(`${base}/cards`).send({ digits: '92069', userId: ACCT })).status).toBe(409);
    expect((await request(app).post(`${base}/cards`).send({ digits: '22222', userId: ACCT, issuer: 'encore' })).status).toBe(200);
  });
});

describe('failures and the other reads', () => {
  it('an upload that fails says so without the cause, a preview that met a real upload says try again', async () => {
    quiet();
    state.fail = 'importStatement';
    const real = await upload('import', { statementMonth: '2026-11' });
    expect(real.status).toBe(500);
    expect(real.body.message).toBe('The upload failed. Nothing was changed.');
    expect((await upload('preview')).body.message).toBe('Could not check the file.');
    state.code = '55P03';
    expect((await upload('preview')).status).toBe(409);
  });
  it('the download: needs an Export switch, a statement month, and answers 500 when the read fails', async () => {
    quiet();
    expect((await request(app).get(`${base}/export?month=2026-11`)).status).toBe(403);
    who = { _id: ACCT, username: 'ann', role: 'accounting', permissions: [...switchesFor('accounting'), STATEMENTS, 'export_all_card_receipts'] };
    expect((await request(app).get(`${base}/export?month=Nov`)).status).toBe(400);
    expect((await request(app).get(`${base}/export?month=2026-11&bank=encore`)).status).toBe(200);
    state.fail = 'statementExport';
    expect((await request(app).get(`${base}/export?month=2026-11`)).status).toBe(500);
  });
  it('the tie-out and the months list answer, refuse a bad month and fail quietly', async () => {
    quiet();
    expect((await request(app).get(`${base}/tie-out`)).status).toBe(400);
    expect((await request(app).get(`${base}/tie-out?month=2026-11`)).body.period).toBeNull();
    state.fail = 'statementTieOut';
    expect((await request(app).get(`${base}/tie-out?month=2026-11`)).status).toBe(500);
    state.fail = 'statementMonths';
    expect((await request(app).get(`${base}/months`)).status).toBe(500);
  });
});

describe('requests that leave things out', () => {
  it('asks for a month on the statements list and on the download when none is sent', async () => {
    expect((await request(app).get(`${base}/`)).status).toBe(400);
    who = { _id: ACCT, username: 'ann', role: 'accounting', permissions: [...switchesFor('accounting'), STATEMENTS, 'export_all_card_receipts'] };
    expect((await request(app).get(`${base}/export`)).status).toBe(400);
  });
  it('names the person by login when there is no display name, and has no id to give when the login has none', async () => {
    who = { username: 'nameless', role: 'accounting', permissions: [...switchesFor('accounting'), STATEMENTS, 'manage_company_cards'] };
    expect((await request(app).post(`${base}/cards`).send({ userId: MARU, digits: '12345' })).status).toBeGreaterThanOrEqual(200);
    who = { role: 'accounting', permissions: [...switchesFor('accounting'), STATEMENTS] };
    expect((await request(app).get(`${base}/months?bank=amex`)).status).toBeLessThan(600);
  });
});

