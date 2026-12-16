/**
 * Why doesn't a statement match the bank's summary on Payments & credits? Read-only (2026-12-16).
 *
 *   DATABASE_URL=… node scripts/statement-credits.ts 2026-12            Amex's December statement
 *   DATABASE_URL=… node scripts/statement-credits.ts 2026-12 encore     Encore's (it has no summary, so it only lists)
 *
 * Reads the statement month's lines the way the Statements tab does, works out the three figures the "Doesn't match" badge compares
 * (Charges, Interest, Payments & credits) against the bank's own summary from the newest upload that carries one, then lists EVERY
 * credit and card payment on the statement with the upload that last brought it. A line the newest file no longer holds (its
 * `last_import_id` is an older upload) is flagged: the bank may have changed or dropped it since, and a re-upload never removes a
 * stored line. It also looks for one credit, or two, that add up to the difference. Writes nothing. Needs DATABASE_URL (Render shell).
 */
import { and, eq, inArray, or } from 'drizzle-orm';
import { openDb } from '../src/db/client.ts';
import { cardStatementLines as lines, cardStatementImports as imports } from '../src/db/schema/cardStatements.ts';
import { inStatementMonth } from '../src/db/cardStatements/monthWhere.ts';
import { entryTypeOf, statementTotals, type BankSummary } from '../src/utils/statementMonth.ts';

const url = process.env.DATABASE_URL;
const month = process.argv[2] || '';
const bank = process.argv[3] === 'encore' ? 'encore' : 'amex';
if (!url || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) { console.error('Usage: DATABASE_URL=… node scripts/statement-credits.ts YYYY-MM [amex|encore]'); process.exit(1); }
const money = (c: number) => `${c < 0 ? '-' : ''}$${(Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
const day = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? '')).slice(0, 10);
const stamp = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? '')).slice(0, 16).replace('T', ' ');

const { db, close } = await openDb(url);
try {
  const d = db as any; // the same drizzle handle the app uses; this script only selects
  const rows = await d.select().from(lines).where(and(eq(lines.issuer, bank), inStatementMonth(month)));
  const ids = [...new Set<string>(rows.flatMap((r: any) => [r.firstImportId, r.lastImportId]))];
  const ups = await d.select().from(imports).where(and(eq(imports.issuer, bank), or(eq(imports.statementMonth, month), ids.length ? inArray(imports.id, ids) : undefined)));
  ups.sort((a: any, b: any) => stamp(b.at).localeCompare(stamp(a.at)));
  const label = new Map<string, string>(ups.map((u: any, i: number) => [u.id, `#${ups.length - i}`]));

  console.log(`\n${bank.toUpperCase()} ${month} statement: ${rows.length} lines on it`);
  console.log('\nUPLOADS (newest first; #1 is the oldest)');
  ups.forEach((u: any) => {
    const b = (u.summary as { bank?: BankSummary | null })?.bank;
    console.log(`  ${label.get(u.id)}  ${stamp(u.at)}  ${String(u.byName).padEnd(14)} ${day(u.periodFrom)}..${day(u.periodTo)}  ${String(u.lines).padStart(4)} lines, ${String(u.added).padStart(4)} new  ${u.fileName}`
      + (b ? `\n        bank summary: charges ${money(b.charges)}, interest ${money(b.interest)}, payments & credits ${money(b.paymentsCredits)}` : '  (no bank summary)'));
  });
  const newest = ups.find((u: any) => (u.summary as { bank?: BankSummary | null })?.bank);
  const bankSummary = (newest?.summary as { bank?: BankSummary | null } | undefined)?.bank ?? null;

  const list = rows.map((r: any) => ({ ...r, day: day(r.day), cents: Number(r.cents), amexCategory: r.amexCategory }));
  const t = statementTotals(list);
  console.log(`\nTHE FIGURES THE BADGE COMPARES (summary from ${newest ? `upload ${label.get(newest.id)}, ${newest.fileName}` : 'none — this bank has no summary'})`);
  const line = (name: string, ours: number, theirs: number | null) =>
    console.log(`  ${name.padEnd(20)} lines ${money(ours).padStart(14)}   bank ${theirs == null ? '—'.padStart(14) : money(theirs).padStart(14)}   difference ${theirs == null ? '—' : money(ours - theirs)}`);
  line('Charges', t.charges.cents, bankSummary?.charges ?? null);
  line('Interest', t.interest.cents, bankSummary?.interest ?? null);
  line('Payments & credits', t.credits.cents + t.payments.cents, bankSummary?.paymentsCredits ?? null);
  console.log(`  (credits ${t.credits.count} lines ${money(t.credits.cents)}, card payments ${t.payments.count} lines ${money(t.payments.cents)})`);

  const credits = list.filter((l: any) => l.cents < 0).sort((a: any, b: any) => a.day.localeCompare(b.day) || a.cents - b.cents);
  console.log('\nEVERY CREDIT AND CARD PAYMENT ON THIS STATEMENT');
  console.log('  day         amount         type     first  last   reference            description');
  credits.forEach((l: any) => {
    const stale = newest && l.lastImportId !== newest.id;
    console.log(`  ${l.day}  ${money(l.cents).padStart(13)}  ${entryTypeOf(l).padEnd(8)} ${String(label.get(l.firstImportId) ?? '?').padEnd(6)} ${String(label.get(l.lastImportId) ?? '?').padEnd(6)} ${String(l.reference).slice(0, 20).padEnd(20)} ${String(l.description).slice(0, 44)}${stale ? '   <-- not in the newest file with a summary' : ''}`);
  });

  if (bankSummary) {
    const diff = t.credits.cents + t.payments.cents - bankSummary.paymentsCredits;
    console.log(`\nDIFFERENCE ON PAYMENTS & CREDITS: ${money(diff)} (lines − bank)`);
    if (diff === 0) console.log('  None. (If the badge still says it does not match, the difference is in Charges + interest.)');
    else {
      const hit = credits.filter((l: any) => l.cents === diff);
      const pairs: string[] = [];
      for (let i = 0; i < credits.length; i++) for (let j = i + 1; j < credits.length; j++) if (credits[i].cents + credits[j].cents === diff) pairs.push(`${credits[i].reference} (${money(credits[i].cents)}) + ${credits[j].reference} (${money(credits[j].cents)})`);
      console.log(hit.length ? `  One credit is exactly that: ${hit.map((l: any) => `${l.day} ${l.reference} ${l.description.slice(0, 40)}`).join('; ')}` : '  No single credit is exactly that amount.');
      if (!hit.length) console.log(pairs.length ? `  Two that add up to it:\n    ${pairs.slice(0, 10).join('\n    ')}` : '  No two credits add up to it either.');
      const old = credits.filter((l: any) => newest && l.lastImportId !== newest.id);
      console.log(`  Credits the newest file with a summary does not hold: ${old.length}${old.length ? `, ${money(old.reduce((s: number, l: any) => s + l.cents, 0))} together` : ''}`);
    }
  }
} finally {
  await close();
}
