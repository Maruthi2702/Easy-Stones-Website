/**
 * An upload's own file (2026-12-17): kept privately at a real upload when the file store is S3, offered back through
 * GET /uploads/:id/file to people who may export, and never leaked (the view says `hasFile`, never the key).
 */
import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import { utils, write } from 'xlsx';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import type { Db } from '../db/copy/plan.ts';
import type { FileStore } from '../services/fileStore.ts';
import { switchesFor } from '../testing/receiptSwitches.ts';

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../services/statementNotice.ts', () => ({
  notifyNewMissingReceipts: async () => ({ people: 0, emails: 0, pushes: 0 }),
  notifyChangedCharges: async () => ({ people: 0, emails: 0, pushes: 0 })
}));
vi.mock('../db/appDb.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../db/appDb.ts')>()),
  appDb: async () => state.db,
  areaOn: () => 'postgres'
}));
vi.mock('../db/staff/index.ts', () => ({
  rolesList: async () => (await import('../testing/receiptSwitches.ts')).SEEDED_ROLES,
  findUsers: async () => [],
  userById: async () => null,
  findRole: async () => null,
  userExists: async () => false
}));

const { default: createCardReceiptStatementsRouter } = await import('./cardReceiptStatements.ts');
const { cardStatementImports } = await import('../db/schema/cardStatements.ts');

const HEADER = ['Date', 'Receipt', 'Description', 'Card Member', 'Account #', 'Amount', 'Extended Details', 'Appears On Your Statement As', 'Address', 'City/State', 'Zip Code', 'Country', 'Reference', 'Category'];
const row = ['11/05/2026', '', 'JINYA RAMEN BAR', 'MARUTHI PONUGUPATI', '-92069', 50.4, '', 'JINYA RAMEN BAR', '', 'SEATTLE WA', '98101', 'UNITED STATES', 'ref-1', 'Restaurant-Restaurant'];
const FILE = (() => {
  const wb = utils.book_new();
  utils.book_append_sheet(wb, utils.aoa_to_sheet([['Transaction Details', 'Business Platinum Card® / Nov 1, 2026 to Nov 10, 2026'], [], HEADER, row]), 'Transaction Details');
  return write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
})();

const ACCOUNTANT = { id: 'a'.repeat(24), displayName: 'Ann Count', role: 'accounting', permissions: [...switchesFor('accounting'), 'check_amex_statements'] };
const EXPORTER = { ...ACCOUNTANT, permissions: ['check_amex_statements', 'export_card_receipts'] };
const NOBODY = { id: 'b'.repeat(24), displayName: 'Rep', role: 'sales_rep', permissions: ['use_card_receipts'] };
let who: Record<string, unknown> = EXPORTER;

const kept = new Map<string, Buffer>();
const store = { backend: 's3' as 'cloudinary' | 's3', failPut: false, failGet: false, puts: [] as string[] };
const fake: FileStore = {
  get: async (key: string) => {
    if (store.failGet) throw new Error('boom');
    return kept.has(key) ? { body: kept.get(key)!, contentType: 'application/octet-stream', metadata: {} } : null;
  },
  put: async (buffer, { key }) => {
    if (store.failPut) throw new Error('S3 is down');
    store.puts.push(key); kept.set(key, buffer);
    return { url: `https://cdn.test/${key}`, id: `s3:${key}` };
  },
  remove: async () => true,
  get backend() { return store.backend; }
} as FileStore;

let client: PGlite, db: Db, app: express.Express;
beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  state.db = db;
  app = express();
  app.use(express.json());
  const authenticate: express.RequestHandler = (req, _res, next) => { (req as unknown as { user: unknown }).user = who; next(); };
  app.use('/api/card-receipts/statements', createCardReceiptStatementsRouter({ authenticate, fileStore: () => fake }));
}, 60_000);
afterAll(async () => { await client?.close(); });
beforeEach(() => { who = EXPORTER; store.backend = 's3'; store.failPut = false; store.failGet = false; store.puts = []; kept.clear(); });

const upload = (path: 'import' | 'preview', name = 'Amex activity Nov.xlsx') =>
  request(app).post(`/api/card-receipts/statements/${path}`).field('statementMonth', '2026-11').attach('file', FILE, name);
const download = (id: string) => request(app).get(`/api/card-receipts/statements/uploads/${id}/file`).buffer(true).parse((res, cb) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
});

describe('keeping the uploaded file', () => {
  it('a preview keeps nothing', async () => {
    const res = await upload('preview');
    expect(res.status).toBe(200);
    expect(res.body.fileKept).toBe(false);
    expect(store.puts).toEqual([]);
  });

  it('a real upload keeps the file privately and the view says so without the key', async () => {
    const res = await upload('import');
    expect(res.status).toBe(200);
    expect(res.body.fileKept).toBe(true);
    const [saved] = await db.select().from(cardStatementImports).where(eq(cardStatementImports.id, res.body.importId));
    expect(saved?.fileKey).toBe(`private/CardStatements/${res.body.importId}.xlsx`);
    expect(store.puts).toEqual([saved!.fileKey]);
    expect(kept.get(saved!.fileKey!)!.equals(FILE)).toBe(true);

    const view = await request(app).get('/api/card-receipts/statements?month=2026-11');
    const mine = view.body.monthImports.find((i: { id: string }) => i.id === res.body.importId);
    expect(mine.hasFile).toBe(true);
    expect(JSON.stringify(view.body)).not.toContain('private/CardStatements');
    expect(mine).not.toHaveProperty('fileKey');
  });

  it('keeps nothing when the store is not S3 (a "private" file elsewhere would be public)', async () => {
    store.backend = 'cloudinary';
    const res = await upload('import');
    expect(res.status).toBe(200);
    expect(res.body.fileKept).toBe(false);
    expect(store.puts).toEqual([]);
    expect((await download(res.body.importId)).status).toBe(404);
  });

  it('an upload still stands when its copy can’t be saved', async () => {
    store.failPut = true;
    const res = await upload('import');
    expect(res.status).toBe(200);
    expect(res.body.fileKept).toBe(false);
    expect(res.body.lines).toBe(1);
    const view = await request(app).get('/api/card-receipts/statements?month=2026-11');
    expect(view.body.monthImports.find((i: { id: string }) => i.id === res.body.importId).hasFile).toBe(false);
  });
});

describe('downloading it', () => {
  it('gives back exactly the uploaded bytes, named as uploaded', async () => {
    const up = await upload('import', 'Amex activity Nov.xlsx');
    const res = await download(up.body.importId);
    expect(res.status).toBe(200);
    expect((res.body as Buffer).equals(FILE)).toBe(true);
    expect(res.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="Amex activity Nov\.xlsx"/);
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('needs an Export switch as well as the Amex check', async () => {
    const up = await upload('import');
    who = ACCOUNTANT;
    expect((await download(up.body.importId)).status).toBe(403);
    who = NOBODY;
    expect((await download(up.body.importId)).status).toBe(403);
  });

  it('answers 404 for an upload with no kept copy, an unknown id and a malformed one', async () => {
    const up = await upload('import');
    await db.update(cardStatementImports).set({ fileKey: null }).where(eq(cardStatementImports.id, up.body.importId));
    expect((await download(up.body.importId)).status).toBe(404);
    expect((await download('nope')).status).toBe(404);
    expect((await request(app).get('/api/card-receipts/statements/uploads/..%2F..%2Fx/file')).status).toBe(404);
  });

  it('answers 404 when the stored object has gone', async () => {
    const up = await upload('import');
    kept.clear();
    expect((await download(up.body.importId)).status).toBe(404);
  });

  it('answers 500 with a plain message when the store fails', async () => {
    const up = await upload('import');
    store.failGet = true;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(app).get(`/api/card-receipts/statements/uploads/${up.body.importId}/file`);
    expect(res.status).toBe(500);
    expect(res.body.message).toBe('Could not download the file.');
    quiet.mockRestore();
  });
});
