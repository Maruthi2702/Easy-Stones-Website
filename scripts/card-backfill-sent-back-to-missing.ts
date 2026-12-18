/**
 * ONE TIME (owner, 2026-12-18): the Amex backfill's rows (made without a receipt) that someone SENT BACK go to MISSING RECEIPT,
 * because Sent back was the wrong status for rows made without a receipt. Dry run by default: it writes nothing.
 *
 *   node scripts/card-backfill-sent-back-to-missing.ts                                    dry run
 *   node scripts/card-backfill-sent-back-to-missing.ts --from=2026-10-26 --to=2026-10-31  narrow the days
 *   node scripts/card-backfill-sent-back-to-missing.ts --apply                            do it
 *
 * Only backfill rows with no receipt file, no lost-receipt reason, not voided and not "no receipt needed". Each row's sent-back
 * details are cleared, its statement line stays linked, and its history says why; a row a person touched since is skipped.
 * Rules: src/db/cardStatements/backfillRows.ts. Needs DATABASE_URL (already set in the Render shell).
 */
import { openDb } from '../src/db/client.ts';
import { moveBackfillSentBackToMissing } from '../src/db/cardStatements/backfillRows.ts';
import type { Db } from '../src/db/copy/plan.ts';

const flag = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3).trim() ?? '';
const apply = process.argv.includes('--apply');
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set (it is in the Render shell).'); process.exit(1); }

const { db, close } = await openDb(url);
try {
  const r = await moveBackfillSentBackToMissing(db as unknown as Db, { apply, from: flag('from') || undefined, to: flag('to') || undefined });
  console.log(`${apply ? 'Moved' : 'Would move'} ${apply ? r.moved : r.candidates} of ${r.candidates} sent-back backfill rows to Missing receipt.`);
  if (r.skipped.length) { console.log(`Skipped ${r.skipped.length}:`); r.skipped.forEach(s => console.log(`  ${s.id}  ${s.why}`)); }
  if (!apply) console.log('Dry run: nothing was written. Add --apply to do it.');
} finally {
  await close();
}
