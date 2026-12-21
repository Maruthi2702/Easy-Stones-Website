/**
 * Where a statement's original PDF is kept (2026-12-21): S3 under private/Fuelman/<sha256>.pdf with only the key in the
 * row, or, with no S3 store, the bytes in the row as before. On Postgres (PGlite); the route's side is in router.test.ts.
 */
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { openDb, migrateDb, type OpenDb } from '../client.ts';
import { useAppDbForTests } from '../appDb.ts';
import { fuelSources } from '../schema/accounting.ts';
import { importReport } from '../../fuelman/importReport.ts';
import { fixtureReport } from '../../fuelman/testing/fixtures.ts';
import type { FileStore } from '../../services/fileStore.ts';
import { fuelStore } from './index.ts';

vi.setConfig({ testTimeout: 120000 });
let conn: OpenDb;
const who = { id: 'finance', name: 'Finance' };
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const s3 = (over: Partial<FileStore> = {}) => ({
  backend: 's3' as const,
  get: vi.fn(async () => null),
  remove: vi.fn(async () => true),
  put: vi.fn(async (_b: Buffer, o: { key: string }) => ({ url: `https://cdn.example/${o.key}.pdf`, id: `s3:${o.key}.pdf` })),
  ...over
}) as unknown as FileStore & { put: ReturnType<typeof vi.fn> };

beforeAll(async () => {
  process.env.DB_FUELMAN = 'postgres';
  conn = await openDb('pglite:memory');
  await migrateDb(conn.db, 'pglite:memory');
  useAppDbForTests(conn.db);
});
afterAll(async () => { useAppDbForTests(null); delete process.env.DB_FUELMAN; await conn?.close(); });

describe('the original statement PDF', () => {
  it('goes to private S3 under its own hash, and the row keeps only the key', async () => {
    const pdf = Buffer.from('%PDF-1.4 statement one');
    const store = s3();
    const made = await importReport(fixtureReport('2026-09', ['A']), pdf, 'one.pdf', who, store);
    expect(store.put).toHaveBeenCalledWith(pdf, { key: `private/Fuelman/${sha(pdf)}`, kind: 'raw' });
    const [row] = await conn.db.select().from(fuelSources).where(eq(fuelSources.reportId, made.id));
    expect(row!.fileKey).toBe(`private/Fuelman/${sha(pdf)}.pdf`);
    expect(row!.pdf).toBeNull();
    expect(await (await fuelStore()).sourceOf(made.id)).toEqual({ pdf: null, fileKey: `private/Fuelman/${sha(pdf)}.pdf` });
  });

  it('stays in the row when there is no S3 store (local dev), as before', async () => {
    const pdf = Buffer.from('%PDF-1.4 statement two');
    const made = await importReport(fixtureReport('2026-10', ['A']), pdf, 'two.pdf', who, null);
    const [row] = await conn.db.select().from(fuelSources).where(eq(fuelSources.reportId, made.id));
    expect(row!.fileKey).toBeNull();
    expect(Buffer.from(row!.pdf!)).toEqual(pdf);
    const source = await (await fuelStore()).sourceOf(made.id);
    expect(source?.pdf).toEqual(pdf);
    expect(source?.fileKey).toBeNull();
  });

  it('refuses the import and saves nothing when the store fails', async () => {
    const store = s3({ put: vi.fn(async () => { throw new Error('S3 is down'); }) } as never);
    await expect(importReport(fixtureReport('2026-11', ['A']), Buffer.from('%PDF-1.4 three'), 'three.pdf', who, store)).rejects.toMatchObject({ status: 502 });
    const rows = await conn.db.select().from(fuelSources);
    expect(rows).toHaveLength(2);
  });

  it('the same file twice is one report and one stored object', async () => {
    const pdf = Buffer.from('%PDF-1.4 statement one');
    const store = s3();
    const again = await importReport(fixtureReport('2026-09', ['A']), pdf, 'one-again.pdf', who, store);
    expect(again.duplicate).toBe(true);
    expect(store.put).not.toHaveBeenCalled();
  });
});
