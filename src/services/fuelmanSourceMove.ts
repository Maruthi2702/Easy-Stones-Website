/**
 * Moving Fuel Man statement PDFs from the database (acct_fuelman_sources.pdf) to private S3 (file_key), for
 * scripts/fuelman-pdfs-to-s3.ts. The database and the store are passed in, so it is tested on PGlite with a fake store.
 * `copyToStore` never removes the bytes; `clearCopied` empties a row only when S3 returns the same bytes (SHA-256).
 * Plan: docs/FILES_TO_S3_PLAN.md.
 */
import { createHash } from 'node:crypto';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { fuelReports, fuelSources } from '../db/schema/accounting.ts';
import type { FileStore } from './fileStore.ts';
import type { Db } from '../db/copy/plan.ts';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
type Log = (line: string) => void;

export async function fuelSourceCounts(db: Db) {
  const d = db as never as import('drizzle-orm/pg-core').PgDatabase<never>;
  const toCopy = await d.select({ id: fuelSources.id, reportId: fuelSources.reportId, size: sql<number>`octet_length(${fuelSources.pdf})::int`, fileHash: fuelReports.fileHash })
    .from(fuelSources).innerJoin(fuelReports, eq(fuelReports.id, fuelSources.reportId)).where(and(isNotNull(fuelSources.pdf), isNull(fuelSources.fileKey)));
  const toClear = await d.select({ id: fuelSources.id, reportId: fuelSources.reportId, fileKey: fuelSources.fileKey, size: sql<number>`octet_length(${fuelSources.pdf})::int` })
    .from(fuelSources).where(and(isNotNull(fuelSources.pdf), isNotNull(fuelSources.fileKey)));
  const [done] = await d.select({ n: sql<number>`count(*)::int` }).from(fuelSources).where(and(isNull(fuelSources.pdf), isNotNull(fuelSources.fileKey)));
  return { toCopy, toClear, inStoreOnly: done?.n ?? 0 };
}

export async function copyToStore(db: Db, store: FileStore, log: Log = () => {}) {
  const d = db as never as import('drizzle-orm/pg-core').PgDatabase<never>;
  const { toCopy } = await fuelSourceCounts(db);
  let copied = 0, failed = 0, hashDiffers = 0;
  for (const row of toCopy) {
    try {
      const [full] = await d.select({ pdf: fuelSources.pdf }).from(fuelSources).where(eq(fuelSources.id, row.id));
      const bytes = Buffer.from(full!.pdf!);
      const hash = sha(bytes);
      if (hash !== row.fileHash) { hashDiffers += 1; log(`  note: report ${row.reportId} — its stored file hash differs from the PDF's own; keyed by the PDF's.`); }
      const key = (await store.put(bytes, { key: `private/Fuelman/${hash}`, kind: 'raw' })).id.replace(/^s3:/, '');
      const back = await store.get(key);
      if (!back || sha(back.body) !== hash) throw new Error('read-back did not match');
      await d.update(fuelSources).set({ fileKey: key }).where(eq(fuelSources.id, row.id));
      copied += 1;
      log(`  copied report ${row.reportId} (${(row.size / 1048576).toFixed(1)} MB) → ${key}`);
    } catch (err) { failed += 1; log(`  FAILED report ${row.reportId}: ${(err as Error).message}`); }
  }
  return { copied, failed, hashDiffers };
}

export async function clearCopied(db: Db, store: FileStore, log: Log = () => {}) {
  const d = db as never as import('drizzle-orm/pg-core').PgDatabase<never>;
  const { toClear } = await fuelSourceCounts(db);
  let cleared = 0, kept = 0;
  for (const row of toClear) {
    const [full] = await d.select({ pdf: fuelSources.pdf }).from(fuelSources).where(eq(fuelSources.id, row.id));
    const back = await store.get(row.fileKey!);
    if (back && full?.pdf && sha(back.body) === sha(Buffer.from(full.pdf))) {
      await d.update(fuelSources).set({ pdf: null }).where(eq(fuelSources.id, row.id));
      cleared += 1;
    } else { kept += 1; log(`  KEPT report ${row.reportId}: S3 does not hold the same bytes (${row.fileKey}).`); }
  }
  return { cleared, kept };
}
