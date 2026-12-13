/**
 * The Approved "without a receipt" rows the Amex backfill made (note: "Added from the Amex statement without a receipt
 * (before the check started)") that are still in Credit Card Receipts → Expenses. READ-ONLY: it writes nothing.
 *
 *   DATABASE_URL=… node scripts/card-backfill-rows.ts                         summary + every row
 *   DATABASE_URL=… node scripts/card-backfill-rows.ts --from=2026-10-26 --to=2026-10-31
 *   DATABASE_URL=… node scripts/card-backfill-rows.ts --summary               totals only
 *
 * Rules: src/db/cardStatements/backfillRows.ts. Needs DATABASE_URL (Render shell).
 */
import { openDb } from '../src/db/client.ts';
import { listBackfillRows } from '../src/db/cardStatements/backfillRows.ts';
import type { Db } from '../src/db/copy/plan.ts';

const flag = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3).trim() ?? '';
const url = process.env.DATABASE_URL;
if (!url) { console.error('Usage: DATABASE_URL=… node scripts/card-backfill-rows.ts [--from=YYYY-MM-DD] [--to=YYYY-MM-DD] [--summary]'); process.exit(1); }
const money = (c: number) => (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

const { db, close } = await openDb(url);
try {
  const r = await listBackfillRows(db as unknown as Db, { from: flag('from') || undefined, to: flag('to') || undefined });
  console.log(`Backfill rows still in Expenses: ${r.rows.length} · ${money(r.cents)} · ${r.noCategory} with no category`);
  console.log(`  Untouched since the script made them (Approved, one history line, no category): ${r.untouched.length}`);
  console.log(`  Touched by a person or the check since (edited, re-approved, categorised):       ${r.touched.length}`);
  console.log('\nBy month of the charge:');
  r.byMonth.forEach(m => console.log(`  ${m.month}  ${String(m.rows).padStart(4)} rows  ${money(m.cents)}`));
  console.log('\nBy cardholder (most money first):');
  r.byHolder.forEach(g => console.log(`  ${g.holder.padEnd(24)} ${(g.location || '—').padEnd(12)} ${String(g.rows).padStart(4)} rows  ${money(g.cents).padStart(12)}  ${g.firstDay} → ${g.lastDay}`));
  if (!process.argv.includes('--summary')) {
    console.log('\nEvery row (oldest first):');
    r.rows.forEach(x => console.log(`  ${x.day}  ${x.holderName} (${x.cardLabel})  ${x.merchant}  ${money(x.cents)}  ${x.status}${x.category ? ` · ${x.category}` : ' · no category'}  ${x.historyLines > 1 ? `· ${x.historyLines} history lines ` : ''}line ${x.lineReference || '—'}  id ${x.id}`));
  }
} finally {
  await close();
}
