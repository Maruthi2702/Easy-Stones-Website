/**
 * Moves Fuel Man statement PDFs that are still kept inside the database (acct_fuelman_sources.pdf) to private S3.
 * Plan and reasons: docs/FILES_TO_S3_PLAN.md. Run in the Render shell (it needs the database and the file store's settings).
 *
 *   DATABASE_URL=… node scripts/fuelman-pdfs-to-s3.ts            dry run: counts and sizes, changes nothing
 *   DATABASE_URL=… node scripts/fuelman-pdfs-to-s3.ts --apply    copy each PDF to S3, read it back, check it, then save its key
 *   DATABASE_URL=… node scripts/fuelman-pdfs-to-s3.ts --clear    after a week of real use: empty `pdf` where S3 holds the same bytes
 *
 * `--apply` never removes the bytes, so every row keeps working both ways until `--clear`. `--clear` re-reads each object from S3
 * and compares its SHA-256 with the row's bytes first, and leaves any row that doesn't match. Both are safe to run again.
 * The local .env is the LIVE database: try it on a copy first.
 */
import { openDb } from '../src/db/client.ts';
import { getFileStore } from '../src/services/fileStore.ts';
import { clearCopied, copyToStore, fuelSourceCounts } from '../src/services/fuelmanSourceMove.ts';
import type { Db } from '../src/db/copy/plan.ts';

const url = process.env.DATABASE_URL;
if (!url) { console.error('Usage: DATABASE_URL=… node scripts/fuelman-pdfs-to-s3.ts [--apply | --clear]'); process.exit(1); }
const apply = process.argv.includes('--apply'), clear = process.argv.includes('--clear');
if (apply && clear) { console.error('Run --apply and --clear separately, a week apart.'); process.exit(1); }

const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
const store = getFileStore();
if ((apply || clear) && store?.backend !== 's3') { console.error('The file store is not S3 here (FILE_STORE=s3, FILES_BUCKET, FILES_CDN_URL are needed). Nothing changed.'); process.exit(1); }

const { db, close } = await openDb(url);
try {
  const d = db as unknown as Db;
  const { toCopy, toClear, inStoreOnly } = await fuelSourceCounts(d);
  const total = (rows: { size: number }[]) => rows.reduce((s, r) => s + r.size, 0);
  console.log(`In S3 only (done):                                   ${inStoreOnly}`);
  console.log(`In the database only (to copy, --apply):             ${toCopy.length}  (${mb(total(toCopy))})`);
  console.log(`In both (can be emptied from the database, --clear): ${toClear.length}  (${mb(total(toClear))})`);
  if (apply) {
    const r = await copyToStore(d, store!, console.log);
    console.log(`\nCopied ${r.copied}, failed ${r.failed}${r.hashDiffers ? `, ${r.hashDiffers} with a differing stored hash` : ''}. The bytes are still in the database; run --clear after a week.`);
    process.exitCode = r.failed ? 1 : 0;
  } else if (clear) {
    const r = await clearCopied(d, store!, console.error);
    console.log(`\nEmptied ${r.cleared} rows, left ${r.kept}. Run VACUUM FULL acct_fuelman_sources afterwards to give the space back.`);
    process.exitCode = r.kept ? 1 : 0;
  } else {
    console.log('\nDry run: nothing changed. --apply copies to S3; --clear (a week later) empties the database copies.');
  }
} finally {
  await close();
}
