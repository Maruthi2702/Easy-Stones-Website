/**
 * Are the statement months already in the app where the owner's convention puts them? Read-only (2026-12-16).
 *
 *   DATABASE_URL=… node scripts/statement-month-check.ts              both banks
 *   DATABASE_URL=… node scripts/statement-month-check.ts encore       one bank (amex | encore)
 *
 * For every bank and statement month: how many lines, the first / middle / last day they are dated, which uploads are on it and the
 * closing days they named, and whether that fits the rough dates (Amex ≈ 28th – 27th, named for the month it closes; Encore ≈ 14th –
 * 14th, named for the month it starts). Rules: src/db/cardStatements/monthCheck.ts. Needs DATABASE_URL (Render shell). Changes nothing.
 */
import { openDb } from '../src/db/client.ts';
import { monthCheck } from '../src/db/cardStatements/monthCheck.ts';
import type { Db } from '../src/db/copy/plan.ts';

const url = process.env.DATABASE_URL;
if (!url) { console.error('Usage: DATABASE_URL=… node scripts/statement-month-check.ts [amex|encore]'); process.exit(1); }
const only = process.argv[2] === 'amex' || process.argv[2] === 'encore' ? process.argv[2] : '';

const { db, close } = await openDb(url);
try {
  const rows = (await monthCheck(db as unknown as Db)).filter((r) => !only || r.issuer === only);
  for (const r of rows) {
    console.log(`\n${r.off ? '⚠' : '✓'} ${r.issuer.toUpperCase()} ${r.month || '(no statement month yet)'}  ${r.lines} lines  dated ${r.first} … ${r.median} … ${r.last}`);
    if (r.hint) console.log(`    ${r.hint}`);
    if (r.closingSays.length) console.log(`    its uploads' closing days put it on: ${r.closingSays.join(', ')}`);
    r.uploads.forEach((u) => console.log(`    upload ${u.at}  ${u.file}${u.closing.length ? `  (closing ${u.closing.join(', ')})` : ''}`));
  }
  const off = rows.filter((r) => r.off);
  console.log(`\n${rows.length} statement months, ${off.length} that don't fit${off.length ? `: ${off.map((r) => `${r.issuer} ${r.month || '(none)'}`).join(', ')}` : '.'}`);
} finally {
  await close();
}
