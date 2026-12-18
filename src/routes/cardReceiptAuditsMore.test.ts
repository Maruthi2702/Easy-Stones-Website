/**
 * The corners of the audit routes the main audit test doesn't reach (src/routes/cardReceipts.ts). Fixture as there. Download receipts for audit through the real routes (src/routes/cardReceipts.ts) on an in-memory Postgres: who may,
 * what the preview counts, a request saved and started, and a download link only for the person who asked, only once
 * its ZIP is written. S3 is faked (the sizes listing, the start, the link).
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

const state = vi.hoisted(() => ({ db: null as unknown, started: [] as string[], available: true, sizesFail: false, auditFns: {} as Record<string, (...a: unknown[]) => unknown> }));
vi.mock('../db/cardReceipts/audits.ts', async (orig) => {
  const real = await orig<Record<string, unknown>>();
  return Object.fromEntries(Object.entries(real).map(([k, v]) => [k, typeof v === 'function' ? (...a: unknown[]) => (state.auditFns[k] ? state.auditFns[k]!(...a) : (v as (...x: unknown[]) => unknown)(...a)) : v]));
});
vi.mock('../db/appDb.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../db/appDb.ts')>()),
  appDb: async () => state.db,
  areaOn: () => 'postgres'
}));

const hex = (n: number) => n.toString(16).padStart(24, '0');
const SEATTLE = hex(1), MARU = hex(2), ADMIN = hex(3), ACCT = hex(4), DIRECTOR = hex(7), AMEX_CARD = hex(5), ADMIN_CARD = hex(6);
const fileOf = (n: number) => `/api/card-receipts/files/img_1732000000000_${hex(n)}.jpg`;
const keyOf = (n: number) => `private/CardReceipts/img_1732000000000_${hex(n)}.jpg`;
const PEOPLE = [
  { _id: MARU, username: 'maruthi', displayName: 'Maruthi Ponugupati', role: 'sales_rep', location: 'Seattle', isActive: true },
  { _id: ADMIN, username: 'krish', displayName: 'Krish', role: 'admin', location: 'Seattle', isActive: true },
  { _id: ACCT, username: 'ann', displayName: 'Ann Count', role: 'accounting', location: 'Seattle', isActive: true },
  { _id: DIRECTOR, username: 'dee', displayName: 'Dee Rector', role: 'director', location: 'Seattle', isActive: true }
];
vi.mock('../db/staff/index.ts', () => ({
  rolesList: async () => (await import('../testing/receiptSwitches.ts')).SEEDED_ROLES,
  findUsers: async () => PEOPLE,
  userById: async (id: unknown) => PEOPLE.find((p) => p._id === String(id)) ?? null,
  findRole: async () => null,
  userExists: async ({ _id }: { _id: string }) => PEOPLE.some((p) => p._id === _id)
}));
vi.mock('../services/receiptAudit.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/receiptAudit.ts')>()),
  auditsAvailable: () => state.available,
  receiptFileSizes: async () => { if (state.sizesFail) throw new Error('s3 down'); return new Map([[keyOf(20), 1000], [keyOf(21), 2000], [keyOf(22), 500], [keyOf(23), 700]]); },
  startAudit: (id: string) => { state.started.push(id); },
  auditDownloadLink: async (key: string) => `https://bucket.s3.test/${key}?signed`
}));

const { default: createCardReceiptsRouter } = await import('./cardReceipts.ts');
const { cardExpenses, companyCards } = await import('../db/schema/cardsSuppliers.ts');
const { roles, users, locations } = await import('../db/schema/reference.ts');
const audits = await import('../db/cardReceipts/audits.ts');

const EXPORT_ALL = 'export_all_card_receipts';
const ACCOUNTANT = { id: ACCT, displayName: 'Ann Count', role: 'accounting', permissions: [...switchesFor('accounting'), EXPORT_ALL, 'view_all_card_receipts'] };
let who: Record<string, unknown> = ACCOUNTANT;
let client: PGlite, db: Db, app: express.Express;

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  state.db = db;
  await db.insert(roles).values(['sales_rep', 'admin', 'accounting', 'director'].map((name, i) => ({ id: hex(50 + i), name, displayName: name })));
  await db.insert(locations).values({ id: SEATTLE, name: 'Seattle' });
  await db.insert(users).values(PEOPLE.map((p) => ({ id: p._id, username: p.username, displayName: p.displayName, passwordHash: 'x', role: p.role, homeLocationId: SEATTLE })));
  await db.insert(companyCards).values([
    { id: AMEX_CARD, userId: MARU, label: 'MARU92069', lastDigits: '92069', issuer: 'amex' },
    { id: ADMIN_CARD, userId: ADMIN, label: 'KRIS40211', lastDigits: '40211', issuer: 'encore' }
  ]);
  const receipt = (n: number, over: Record<string, unknown> = {}) => ({
    id: hex(n), userId: MARU, holderName: 'Maruthi Ponugupati', cardId: AMEX_CARD, cardLabel: 'MARU92069', locationId: SEATTLE,
    day: '2026-11-05', month: '2026-11', merchant: `Shop ${n}`, cents: 1000 * n, status: 'approved', receiptUrl: fileOf(n), ...over
  });
  await db.insert(cardExpenses).values([
    receipt(20),
    receipt(21, { moreReceipts: [{ url: fileOf(22), hash: '' }] }),
    // An Admin's own receipt, on Encore: the accounting side sees it.
    receipt(23, { userId: ADMIN, holderName: 'Krish', cardId: ADMIN_CARD, cardLabel: 'KRIS40211' }),
    receipt(24, { receiptUrl: '', lostReason: 'left at site' }),
    receipt(25, { voidedAt: new Date('2026-11-06T00:00:00Z'), voidedBy: 'Ann', voidReason: 'twice' }),
    // Outside the period.
    receipt(26, { day: '2025-12-31', month: '2025-12' })
  ]);
  app = express();
  app.use(express.json());
  const authenticate: express.RequestHandler = (req, _res, next) => { (req as unknown as { user: unknown }).user = who; next(); };
  app.use('/api/card-receipts', createCardReceiptsRouter({ authenticate, processBase64Image: async () => 'https://files.test/x.webp' }));
}, 60_000);
afterAll(async () => { await client?.close(); });

const YEAR = { from: '2026-01-01', to: '2026-12-31', bank: '', includeVoided: false };
const quiet = () => { vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}); };

describe('audit routes: the corners', () => {
  it('says so when the file store cannot keep audits', async () => {
    state.available = false;
    expect((await request(app).post('/api/card-receipts/audits/preview').send(YEAR)).status).toBe(503);
    expect((await request(app).get('/api/card-receipts/audits')).status).toBe(503);
    state.available = true;
  });

  it('asks for a period when none, or a bad one, is sent', async () => {
    expect((await request(app).post('/api/card-receipts/audits/preview').send({})).status).toBe(400);
    expect((await request(app).post('/api/card-receipts/audits').send({ from: 'x', to: 'y' })).status).toBe(400);
  });

  it('answers 500 when the sizes cannot be listed, and keeps a message under 500 as it is', async () => {
    quiet();
    state.sizesFail = true;
    const res = await request(app).post('/api/card-receipts/audits/preview').send(YEAR);
    expect(res.status).toBe(500);
    expect(res.body.message).toMatch(/Could not prepare/);
    expect((await request(app).post('/api/card-receipts/audits').send(YEAR)).status).toBe(500);
    state.sizesFail = false;
  });

  it('logs a start with a bank and voided receipts, and shows a failed one\'s error', async () => {
    quiet();
    const res = await request(app).post('/api/card-receipts/audits').send({ ...YEAR, bank: 'amex', includeVoided: true });
    expect(res.status).toBe(201);
    const id = res.body.audit.id as string;
    expect(res.body.audit.error).toBe('');
    await audits.failAudit(id, new Date(), 'S3 said no');
    expect((await request(app).get(`/api/card-receipts/audits/${id}`)).body.audit).toMatchObject({ status: 'failed', error: 'S3 said no' });
  });

  it('404s a bad id and answers 500 when the record cannot be read', async () => {
    quiet();
    expect((await request(app).get('/api/card-receipts/audits/nope')).status).toBe(404);
    expect((await request(app).get('/api/card-receipts/audits/nope/parts/1/link')).status).toBe(404);
    state.auditFns.getAudit = async () => { throw new Error('down'); };
    expect((await request(app).get(`/api/card-receipts/audits/${hex(99)}`)).status).toBe(500);
    expect((await request(app).get(`/api/card-receipts/audits/${hex(99)}/parts/1/link`)).status).toBe(500);
    state.auditFns.recentAudits = async () => { throw new Error('down'); };
    expect((await request(app).get('/api/card-receipts/audits')).status).toBe(500);
    state.auditFns = {};
  });

  it('refuses a link to an expired download, and to a ZIP number it does not have', async () => {
    quiet();
    const res = await request(app).post('/api/card-receipts/audits').send(YEAR);
    const id = res.body.audit.id as string;
    expect((await request(app).get(`/api/card-receipts/audits/${id}/parts/9/link`)).status).toBe(409);
    const record = (await audits.getAudit(id))!;
    state.auditFns.getAudit = async () => ({ ...record, status: 'expired' });
    expect((await request(app).get(`/api/card-receipts/audits/${id}/parts/1/link`)).status).toBe(410);
    state.auditFns = {};
  });
});
