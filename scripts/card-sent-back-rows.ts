/**
 * Every Sent back expense (unvoided) and what kind it is: backfill row or not, receipt file, lost reason, no-receipt decision,
 * whether a statement line answers it, and its first history line. READ-ONLY: it writes nothing.
 *
 *   node scripts/card-sent-back-rows.ts            summary + every row
 *   node scripts/card-sent-back-rows.ts --summary  totals only
 *
 * Needs DATABASE_URL (already set in the Render shell). Rules: src/db/cardStatements/backfillRows.ts.
 */
import { openDb } from '../src/db/client.ts';
import { listSentBackExpenses } from '../src/db/cardStatements/backfillRows.ts';
import type { Db } from '../src/db/copy/plan.ts';

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set (it is in the Render shell).'); process.exit(1); }
const money = (c: number) => (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const count = (rows: unknown[], label: string) => console.log(`  ${label.padEnd(52)} ${rows.length}`);

const { db, close } = await openDb(url);
try {
  const rows = await listSentBackExpenses(db as unknown as Db);
  console.log(`Sent back expenses: ${rows.length} · ${money(rows.reduce((t, r) => t + r.cents, 0))}`);
  count(rows.filter(r => r.backfill), 'first history line is the Amex backfill note');
  count(rows.filter(r => !r.backfill), 'first history line is something else');
  count(rows.filter(r => !r.hasFile && !r.lostReason && !r.noReceipt), 'no receipt file, no lost reason, no "no receipt needed"');
  count(rows.filter(r => r.hasFile), 'has a receipt file');
  count(rows.filter(r => r.lostReason), 'has a lost-receipt reason');
  count(rows.filter(r => r.noReceipt), 'marked no receipt needed');
  count(rows.filter(r => r.lineReference), 'answers a statement line');
  count(rows.filter(r => r.statementKind), 'is a refund / fee statement row');
  if (!process.argv.includes('--summary')) {
    console.log('\nEvery row (oldest first):');
    rows.forEach(r => console.log(`  ${r.day}  ${r.holderName} (${r.cardLabel})  ${r.merchant}  ${money(r.cents)}  ${r.backfill ? 'BACKFILL' : 'other'}  ${r.hasFile ? 'file' : 'no file'}${r.lostReason ? ' · lost' : ''}${r.noReceipt ? ' · no-receipt' : ''}${r.category ? ` · ${r.category}` : ''}  sent back by ${r.sentBackBy || '?'}${r.comment ? ` “${r.comment.slice(0, 60)}”` : ''}  first: ${r.firstAction} “${r.firstChanges.slice(0, 70)}”  ${r.historyLines} lines  line ${r.lineReference || '—'}  id ${r.id}`));
  }
} finally {
  await close();
}
