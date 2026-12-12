/**
 * Does one bank's statement month tie out to its expenses? Read-only (2026-12-11).
 *
 *   DATABASE_URL=… node scripts/statement-tie-out.ts 2026-11            Amex's November statement
 *   DATABASE_URL=… node scripts/statement-tie-out.ts 2026-11 encore     Encore's
 *
 * Prints what the tie-out strip on Credit Card Receipts shows (the same rules, src/utils/statementTieOut.ts): the statement's lines, the
 * ones an expense answers, the ones left out with why, and the card payments — then lists every line left out, so each one can be looked at.
 * Needs DATABASE_URL (Render shell).
 */
import { openDb } from '../src/db/client.ts';
import { statementView } from '../src/db/cardStatements/index.ts';
import { tieOutOf } from '../src/utils/statementTieOut.ts';
import { isCardPayment } from '../src/utils/statementMonth.ts';
import type { Db } from '../src/db/copy/plan.ts';

const url = process.env.DATABASE_URL;
const month = process.argv[2] || '';
const bank = process.argv[3] === 'encore' ? 'encore' : 'amex';
if (!url || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) { console.error('Usage: DATABASE_URL=… node scripts/statement-tie-out.ts YYYY-MM [amex|encore]'); process.exit(1); }
const money = (c: number) => `${c < 0 ? '-' : ''}$${(Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;

const { db, close } = await openDb(url);
try {
  const view = await statementView(month, {}, db as unknown as Db);
  const list = view.lines.filter((l) => l.issuer === bank);
  const t = tieOutOf(list.map((l) => ({ cents: l.cents, description: l.description, amexCategory: l.amexCategory, expenseId: l.expenseId, status: l.status })), bank);
  console.log(`\n${bank.toUpperCase()} ${month} statement: ${t.lines} lines`);
  console.log(`  On the statement (P&L):  ${t.statement.count}  ${money(t.statement.cents)}`);
  console.log(`  In the list (expense):   ${t.inList.count}  ${money(t.inList.cents)}`);
  console.log(`  Left out:                ${t.leftOut.count}  ${money(t.leftOut.cents)}`);
  console.log(`  Card payments (apart):   ${t.payments.count}  ${money(t.payments.cents)}`);
  console.log('\nWHY LINES HAVE NO EXPENSE');
  t.reasons.forEach((r) => console.log(`  ${String(r.count).padStart(4)}  ${money(r.cents).padStart(12)}  [${r.status}] ${r.text}`));
  console.log('\nTHE LINES LEFT OUT (day  amount  kind  status  card  description)');
  list.filter((l) => !isCardPayment({ cents: l.cents, description: l.description }) && !(l.expenseId && l.status !== 'dismissed'))
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach((l) => console.log(`  ${l.date}  ${money(l.cents).padStart(11)}  ${l.kind.padEnd(6)} ${l.status.padEnd(12)} ${(l.cardLabel || l.digits || '—').padEnd(11)} ${l.description.slice(0, 50)}`));
} finally {
  await close();
}
