import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDb, migrateDb, type OpenDb } from '../db/client.ts';
import { useAppDbForTests } from '../db/appDb.ts';
import { fuelSources } from '../db/schema/accounting.ts';
import { importReport } from '../fuelman/importReport.ts';
import { fixtureReport } from '../fuelman/testing/fixtures.ts';
import { clearCopied, copyToStore, fuelSourceCounts } from './fuelmanSourceMove.ts';
import type { FileStore } from './fileStore.ts';
import type { Db } from '../db/copy/plan.ts';

vi.setConfig({ testTimeout: 120000 });
let conn: OpenDb, db: Db;
const who = { id: 'finance', name: 'Finance' };
const kept = new Map<string, Buffer>();
const store = (over: Partial<FileStore> = {}) => ({
  backend: 's3',
  put: async (b: Buffer, o: { key: string }) => { kept.set(`${o.key}.pdf`, b); return { url: 'x', id: `s3:${o.key}.pdf` }; },
  get: async (k: string) => (kept.has(k) ? { body: kept.get(k)!, contentType: 'application/pdf', metadata: {} } : null),
  remove: async () => true, ...over
}) as unknown as FileStore;
const rows = () => conn.db.select().from(fuelSources);

beforeAll(async () => {
  process.env.DB_FUELMAN = 'postgres';
  conn = await openDb('pglite:memory');
  await migrateDb(conn.db, 'pglite:memory');
  useAppDbForTests(conn.db);
  db = conn.db as unknown as Db;
  // Three statements saved the old way: the bytes in the database row.
  for (const [i, month] of ['2026-01', '2026-02', '2026-03'].entries()) await importReport(fixtureReport(month, ['A']), Buffer.from(`%PDF-1.4 old ${i}`), `old${i}.pdf`, who, null);
});
afterAll(async () => { useAppDbForTests(null); delete process.env.DB_FUELMAN; await conn?.close(); });

describe('moving the old PDFs to S3', () => {
  it('counts what is where, and a dry look changes nothing', async () => {
    const c = await fuelSourceCounts(db);
    expect([c.toCopy.length, c.toClear.length, c.inStoreOnly]).toEqual([3, 0, 0]);
    expect((await rows()).every(r => r.pdf && !r.fileKey)).toBe(true);
  });

  it('copies each one, reads it back, saves the key and keeps the bytes', async () => {
    const r = await copyToStore(db, store());
    expect(r).toEqual({ copied: 3, failed: 0, hashDiffers: 0 });
    const all = await rows();
    expect(all.every(x => x.pdf && x.fileKey?.startsWith('private/Fuelman/'))).toBe(true);
    expect(await fuelSourceCounts(db)).toMatchObject({ toCopy: [], inStoreOnly: 0 });
  });

  it('runs again without doing anything twice', async () => {
    expect(await copyToStore(db, store())).toEqual({ copied: 0, failed: 0, hashDiffers: 0 });
  });

  it('leaves a row whose object S3 cannot return the same bytes for, and empties the rest', async () => {
    const [first] = await rows();
    const broken = store({ get: async (k: string) => (k === first!.fileKey ? { body: Buffer.from('not the same'), contentType: 'application/pdf', metadata: {} } : kept.has(k) ? { body: kept.get(k)!, contentType: 'application/pdf', metadata: {} } : null) } as never);
    expect(await clearCopied(db, broken)).toEqual({ cleared: 2, kept: 1 });
    const [still] = await conn.db.select().from(fuelSources).where(eq(fuelSources.id, first!.id));
    expect(still!.pdf).not.toBeNull();
    expect(await clearCopied(db, store())).toEqual({ cleared: 1, kept: 0 });
    expect((await rows()).every(x => x.pdf === null && x.fileKey)).toBe(true);
    expect(await fuelSourceCounts(db)).toMatchObject({ inStoreOnly: 3 });
  });

  it('copies nothing and clears nothing when the store fails', async () => {
    await importReport(fixtureReport('2026-04', ['A']), Buffer.from('%PDF-1.4 old 4'), 'old4.pdf', who, null);
    const r = await copyToStore(db, store({ put: async () => { throw new Error('down'); } } as never));
    expect(r.failed).toBe(1);
    expect((await fuelSourceCounts(db)).toCopy).toHaveLength(1);
  });
});
