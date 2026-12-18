/**
 * Download receipts for audit through the real routes (src/routes/cardReceipts.ts) on an in-memory Postgres: who may,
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

const state = vi.hoisted(() => ({ db: null as unknown, started: [] as string[] }));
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
  auditsAvailable: () => true,
  receiptFileSizes: async () => new Map([[keyOf(20), 1000], [keyOf(21), 2000], [keyOf(22), 500], [keyOf(23), 700]]),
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

describe('Download receipts for audit', () => {
  it('is only for Accounting and Admins holding Export all', async () => {
    who = { id: DIRECTOR, role: 'director', permissions: [...switchesFor('director'), EXPORT_ALL, 'view_all_card_receipts'] };
    expect((await request(app).post('/api/card-receipts/audits/preview').send(YEAR)).status).toBe(403);
    who = { id: ACCT, role: 'accounting', permissions: [...switchesFor('accounting'), 'export_card_receipts'] };
    expect((await request(app).get('/api/card-receipts/audits')).status).toBe(403);
    who = ACCOUNTANT;
  });

  it('counts every cardholder’s receipts in the period, voided ones only when asked, one bank when picked', async () => {
    const all = await request(app).post('/api/card-receipts/audits/preview').send(YEAR);
    expect(all.status).toBe(200);
    expect(all.body).toEqual({ receipts: 4, files: 4, bytes: 4200, noFile: 1, parts: 1 });
    expect((await request(app).post('/api/card-receipts/audits/preview').send({ ...YEAR, includeVoided: true })).body.receipts).toBe(5);
    expect((await request(app).post('/api/card-receipts/audits/preview').send({ ...YEAR, bank: 'encore' })).body).toMatchObject({ receipts: 1, files: 1, bytes: 700 });
    expect((await request(app).post('/api/card-receipts/audits/preview').send({ ...YEAR, to: '2025-01-01' })).status).toBe(400);
  });

  it('saves a request, starts it, and hands a link only to the person who asked once its ZIP is written', async () => {
    const res = await request(app).post('/api/card-receipts/audits').send(YEAR);
    expect(res.status).toBe(201);
    const id = res.body.audit.id as string;
    expect(state.started).toEqual([id]);
    expect(res.body.audit).toMatchObject({ status: 'queued', totalFiles: 4, parts: [{ n: 1, name: 'receipts-2026-amex-encore.zip', done: false }] });
    expect((await request(app).get('/api/card-receipts/audits')).body.audits.map((a: { id: string }) => a.id)).toEqual([id]);

    expect((await request(app).get(`/api/card-receipts/audits/${id}/parts/1/link`)).status).toBe(409);
    const record = (await audits.getAudit(id))!;
    await audits.partDone(id, record.parts.map((p) => ({ ...p, doneAt: new Date().toISOString(), zipBytes: 4300 })), new Date(), 24 * 3600_000);
    const link = await request(app).get(`/api/card-receipts/audits/${id}/parts/1/link`);
    expect(link.status).toBe(200);
    expect(link.body).toEqual({ url: `https://bucket.s3.test/private/exports/receipt-audits/${id}/receipts-2026-amex-encore.zip?signed`, name: 'receipts-2026-amex-encore.zip' });

    who = { id: ADMIN, role: 'admin', permissions: [...switchesFor('admin'), EXPORT_ALL] };
    expect((await request(app).get(`/api/card-receipts/audits/${id}/parts/1/link`)).status).toBe(404);
    expect((await request(app).get(`/api/card-receipts/audits/${id}`)).status).toBe(404);
    who = ACCOUNTANT;
  });

  it('refuses a period with no receipts', async () => {
    const res = await request(app).post('/api/card-receipts/audits').send({ ...YEAR, from: '2024-01-01', to: '2024-12-31' });
    expect(res.status).toBe(400);
  });
});
