/**
 * Every Approved expense with no category, with what kind it is (statement row, lost receipt, has a file, ...). READ-ONLY.
 *
 *   node scripts/card-uncategorised-approved.ts
 *
 * Rules: src/db/cardStatements/backfillRows.ts. Needs DATABASE_URL (already set in the Render shell).
 */
import { openDb } from '../src/db/client.ts';
import { listApprovedUncategorised } from '../src/db/cardStatements/backfillRows.ts';
import type { Db } from '../src/db/copy/plan.ts';

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set (it is in the Render shell).'); process.exit(1); }
const money = (c: number) => (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

const { db, close } = await openDb(url);
try {
  const rows = await listApprovedUncategorised(db as unknown as Db);
  console.log(`Approved expenses with no category: ${rows.length} · ${money(rows.reduce((t, r) => t + r.cents, 0))}`);
  const kinds = new Map<string, number>();
  rows.forEach(r => kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + 1));
  console.log('\nBy kind:');
  [...kinds].sort((a, b) => b[1] - a[1]).forEach(([k, n]) => console.log(`  ${String(n).padStart(4)}  ${k}`));
  console.log('\nEvery row (newest charge first):');
  rows.forEach(r => console.log(`  ${r.day}  ${r.holderName} (${r.cardLabel})  ${r.merchant}  ${money(r.cents)}  [${r.kind}]  approved by ${r.approvedBy || '—'}${r.approvedAt ? ` on ${r.approvedAt.toISOString().slice(0, 10)}` : ''}  id ${r.id}`));
} finally {
  await close();
}
