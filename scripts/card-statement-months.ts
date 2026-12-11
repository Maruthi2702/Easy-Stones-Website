/**
 * Puts the statement lines uploaded before 2026-12-11 on their statement month (src/db/cardStatements/statementMonths.ts):
 * each line on the month of the last upload that held it, each upload on the month of its period's last day. Lines and
 * uploads that already have a month are left alone, so it is safe to run twice.
 *
 *   DATABASE_URL=… node scripts/card-statement-months.ts           dry run: each bank's months, their lines and totals
 *   DATABASE_URL=… node scripts/card-statement-months.ts --apply   fills them in
 *
 * Needs migration 0051 (`npm run pg:migrate -- --apply`). Compare each month's "For the P&L" with the bank's statement before --apply.
 */
import { openDb } from '../src/db/client.ts';
import { fillStatementMonths } from '../src/db/cardStatements/statementMonths.ts';
import { statementMonthLabel } from '../src/utils/statementMonth.ts';
import type { Db } from '../src/db/copy/plan.ts';

const apply = process.argv.includes('--apply');
const url = process.env.DATABASE_URL;
if (!url) { console.error('Usage: DATABASE_URL=… node scripts/card-statement-months.ts [--apply]'); process.exit(1); }

const money = (c: number) => (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const { db, close } = await openDb(url);
try {
  const r = await fillStatementMonths(db as unknown as Db, { apply });
  console.log(`${apply ? 'Filled' : 'Would fill'}: ${r.lines.toLocaleString()} lines, ${r.uploads} uploads${r.noUpload ? ` (${r.noUpload} lines whose upload is gone go by their own day)` : ''}`);
  for (const p of r.plan) {
    console.log(`  ${p.issuer === 'encore' ? 'Encore' : 'Amex  '}  ${statementMonthLabel(p.month).padEnd(15)} ${String(p.lines).padStart(5)} lines  ${p.earliest} – ${p.latest}  `
      + `total ${money(p.totalCents).padStart(14)}  for the P&L ${money(p.pnlCents).padStart(14)}`);
  }
  if (!apply && r.lines) console.log('Dry run: nothing changed. Run again with --apply to keep it.');
} finally {
  await close();
}
