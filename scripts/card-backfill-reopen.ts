/**
 * Puts the Amex backfill's untouched rows (Approved, no receipt, no category) back to WAITING FOR APPROVAL (owner, 2026-12-12).
 * Dry run by default: it prints what it would do and writes nothing.
 *
 *   node scripts/card-backfill-reopen.ts                                    dry run
 *   node scripts/card-backfill-reopen.ts --from=2026-10-26 --to=2026-10-31  narrow the days
 *   node scripts/card-backfill-reopen.ts --apply                            do it
 *
 * Each row's approval is cleared, its statement line stays linked, and its history says why. A row a person touched since
 * is never changed. Rules: src/db/cardStatements/backfillRows.ts. Needs DATABASE_URL (already set in the Render shell).
 */
import { openDb } from '../src/db/client.ts';
import { reopenBackfillRows } from '../src/db/cardStatements/backfillRows.ts';
import type { Db } from '../src/db/copy/plan.ts';

const flag = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3).trim() ?? '';
const apply = process.argv.includes('--apply');
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set (it is in the Render shell).'); process.exit(1); }

const { db, close } = await openDb(url);
try {
  const r = await reopenBackfillRows(db as unknown as Db, { apply, from: flag('from') || undefined, to: flag('to') || undefined });
  console.log(`${apply ? 'Reopened' : 'Would reopen'} ${apply ? r.reopened : r.candidates} of ${r.candidates} untouched backfill rows to Waiting for approval.`);
  if (r.skipped.length) { console.log(`Skipped ${r.skipped.length}:`); r.skipped.forEach(s => console.log(`  ${s.id}  ${s.why}`)); }
  console.log(`Other Approved expenses with no category, NOT touched: ${r.otherUncategorisedApproved}`);
  if (!apply) console.log('Dry run: nothing was written. Add --apply to do it.');
} finally {
  await close();
}
