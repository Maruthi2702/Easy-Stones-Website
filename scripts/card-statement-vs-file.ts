/**
 * Compares the Amex statement lines the app holds with the Excel file they came from, and says what the Expenses
 * export for that period should hold. READ-ONLY: it only selects, and never writes, migrates or runs the check.
 *
 *   node scripts/card-statement-vs-file.ts <activity.xlsx> --to-json=lines.json                      (your Mac: makes a small JSON)
 *   DATABASE_URL=… node scripts/card-statement-vs-file.ts <activity.xlsx | lines.json> [--out=report.csv]   (Render shell)
 *
 * Needs the live DATABASE_URL (Render shell; it is usually already set there, so leave the prefix off). The file is Amex's activity export ("Transaction Details" sheet); it is read
 * by the same reader an upload uses (`readAmexActivity`), so what it counts is what an upload would count.
 *
 * It prints:
 *   1. Lines in the file vs lines the app holds (by Amex Reference): only in the file, and the file's period lines the
 *      app holds that the file doesn't (another upload brought them), and any whose amount, day or card differ.
 *   2. For every line that should have an expense row (everything but a card payment): the expense it points at, or why it
 *      has none (no card set up, card with no holder, removed on purpose, before the bank's start day), and expenses that
 *      are voided. Totals of the rows an export would hold, by the line's day and by the expense's day.
 *   3. Receipts on Amex cards in the file's period that no statement line answers (they are in an export, not on Amex's).
 * Rules: src/utils/amexStatement.ts, src/utils/statementRows.ts. `--out` also writes every line, one per row, as CSV.
 */
import fs from 'node:fs';
import XLSX from 'xlsx';
import { and, eq, gte, inArray, isNull, lte } from 'drizzle-orm';
import { openDb } from '../src/db/client.ts';
import type { Db } from '../src/db/copy/plan.ts';
import { cardStatementLines as lines } from '../src/db/schema/cardStatements.ts';
import { cardExpenses, companyCards } from '../src/db/schema/cardsSuppliers.ts';
import { isPaymentLine, kindOf, missingFromFor, readAmexActivity, type AmexLine } from '../src/utils/amexStatement.ts';

const url = process.env.DATABASE_URL;
const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
const out = process.argv.find((a) => a.startsWith('--out='))?.slice(6);
const toJson = process.argv.find((a) => a.startsWith('--to-json='))?.slice(10);
if (!file || (!url && !toJson)) {
  console.error('Usage:\n  node scripts/card-statement-vs-file.ts <activity.xlsx> --to-json=lines.json          (anywhere: no database, makes the small file)\n  DATABASE_URL=… node scripts/card-statement-vs-file.ts <activity.xlsx | lines.json> [--out=report.csv]   (Render shell)');
  process.exit(1);
}

const $ = (cents: number) => `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const BANK = 'amex';
XLSX.set_fs(fs); // SheetJS's ES-module build reads files only once it is given fs

// ---- the file: Amex's Excel, or the small JSON `--to-json` made from it (Reference, day, amount, card, who, what) ----
let period: { from: string; to: string } | null = null;
let fileRows: AmexLine[];
if (file.toLowerCase().endsWith('.json')) {
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { period: typeof period; rows: [string, string, number, string, string, string][] };
  period = saved.period;
  fileRows = saved.rows.map(([reference, date, cents, digits, description, amexCategory]) => ({ reference, date, cents, digits, description, cardMember: '', amexCategory } as AmexLine));
} else {
  const wb = XLSX.readFile(file);
  const sheet = wb.Sheets['Transaction Details'];
  if (!sheet) { console.error('No "Transaction Details" sheet in that file.'); process.exit(1); }
  const read = readAmexActivity(XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' }) as unknown[][]);
  if (read.problems.length) { console.error('The file has problems an upload would refuse:\n  ' + read.problems.slice(0, 10).join('\n  ')); process.exit(1); }
  period = read.period;
  fileRows = read.lines.map((l) => ({ reference: l.reference, date: l.date, cents: l.cents, digits: l.digits, description: l.description, cardMember: l.cardMember, amexCategory: l.amexCategory } as AmexLine));
}
if (toJson) {
  // Small on purpose (about 80 bytes a line) so it can be pasted into a shell: Reference, day, cents, card, 45 characters of the name, and the start of Amex's category (all kindOf reads).
  fs.writeFileSync(toJson, JSON.stringify({ period, rows: fileRows.map((l) => [l.reference, l.date, l.cents, l.digits, l.description.slice(0, 45), l.amexCategory.slice(0, 20)]) }));
  console.log(`Wrote ${fileRows.length} lines to ${toJson} (${(fs.statSync(toJson).size / 1024).toFixed(0)} KB). Nothing was read from or written to a database.`);
  process.exit(0);
}
const read = { lines: fileRows, period };
const fileLines = new Map(read.lines.map((l) => [l.reference, l]));
const days = read.lines.map((l) => l.date).sort();
const from = days[0]!, to = days.at(-1)!;
console.log(`FILE  ${file}\n  period ${read.period ? `${read.period.from} – ${read.period.to}` : '(none)'} · transaction days ${from} – ${to}\n  ${read.lines.length} lines, ${$(read.lines.reduce((s, l) => s + l.cents, 0))} net, ${$(read.lines.filter((l) => l.cents > 0).reduce((s, l) => s + l.cents, 0))} debits`);

const { db, close } = await openDb(url!);
try {
  const d = db as unknown as Db;
  const cards = await d.select({ id: companyCards.id, userId: companyCards.userId, label: companyCards.label, active: companyCards.active }).from(companyCards).where(eq(companyCards.issuer, BANK));
  const card = new Map(cards.map((c) => [c.id, c]));

  const LINE_COLS = {
    reference: lines.reference, day: lines.day, cents: lines.cents, digits: lines.digits, kind: lines.kind, description: lines.description,
    cardId: lines.cardId, expenseId: lines.expenseId, firstImportId: lines.firstImportId
  };
  const appInFile = await d.select(LINE_COLS).from(lines).where(and(eq(lines.issuer, BANK), inArray(lines.reference, [...fileLines.keys()])));
  const appInPeriod = await d.select(LINE_COLS).from(lines).where(and(eq(lines.issuer, BANK), gte(lines.day, from), lte(lines.day, to)));
  const app = new Map(appInFile.map((l) => [l.reference, l]));

  // ---- 1. the lines ----
  const onlyFile = read.lines.filter((l) => !app.has(l.reference));
  const onlyApp = appInPeriod.filter((l) => !fileLines.has(l.reference));
  const differ = read.lines.flatMap((f) => {
    const a = app.get(f.reference);
    if (!a) return [];
    const why = [Number(a.cents) !== f.cents && `amount ${$(Number(a.cents))} (file ${$(f.cents)})`, String(a.day) !== f.date && `day ${a.day} (file ${f.date})`, a.digits !== f.digits && `card ${a.digits} (file ${f.digits})`].filter(Boolean);
    return why.length ? [{ f, why: why.join(', ') }] : [];
  });
  console.log(`\n==== 1. LINES ====\nIn the file ${read.lines.length} · in the app (same References) ${appInFile.length} · in the app for ${from} – ${to} ${appInPeriod.length}`);
  console.log(`\nOnly in the file (the app has no line): ${onlyFile.length}  ${$(onlyFile.reduce((s, l) => s + l.cents, 0))}`);
  onlyFile.forEach((l) => console.log(`  ${l.date} ${$(l.cents).padStart(12)}  -${l.digits}  ${l.cardMember}  ${l.description.slice(0, 50)}  [${l.reference}]`));
  console.log(`\nIn the app for those days but not in the file: ${onlyApp.length}  ${$(onlyApp.reduce((s, l) => s + Number(l.cents), 0))}  (another statement's lines are normal here)`);
  onlyApp.slice(0, 40).forEach((l) => console.log(`  ${l.day} ${$(Number(l.cents)).padStart(12)}  -${l.digits}  ${String(l.description).slice(0, 50)}  [${l.reference}]`));
  console.log(`\nSame Reference, different amount / day / card: ${differ.length}`);
  differ.slice(0, 40).forEach(({ f, why }) => console.log(`  ${f.reference}  ${f.description.slice(0, 40)}  ${why}`));

  // ---- 2. the expense row each line should have ----
  const expenseIds = appInFile.map((l) => l.expenseId).filter((x): x is string => Boolean(x));
  const EXP_COLS = {
    id: cardExpenses.id, day: cardExpenses.day, cents: cardExpenses.cents, status: cardExpenses.status, voidedAt: cardExpenses.voidedAt,
    voidReason: cardExpenses.voidReason, cardId: cardExpenses.cardId, userId: cardExpenses.userId, holderName: cardExpenses.holderName,
    merchant: cardExpenses.merchant, statementKind: cardExpenses.statementKind
  };
  const exps = expenseIds.length ? await d.select(EXP_COLS).from(cardExpenses).where(inArray(cardExpenses.id, expenseIds)) : [];
  const exp = new Map(exps.map((e) => [e.id, e]));

  type Row = { ref: string; day: string; cents: number; what: string; kind: string; why: string; expDay: string; expCents: number | null; expStatus: string };
  const rows: Row[] = [];
  for (const f of read.lines) {
    const a = app.get(f.reference);
    const kind = kindOf(f);
    const payment = f.cents <= 0 && isPaymentLine(f.description);
    const base = { ref: f.reference, day: f.date, cents: f.cents, what: f.description.slice(0, 40), kind: payment ? 'payment' : kind };
    if (payment) { rows.push({ ...base, why: 'card payment: no row on purpose', expDay: '', expCents: null, expStatus: '' }); continue; }
    if (!a) { rows.push({ ...base, why: 'the app has no line', expDay: '', expCents: null, expStatus: '' }); continue; }
    const e = a.expenseId ? exp.get(a.expenseId) : undefined;
    if (e) {
      const bad = [e.voidedAt && `voided (${e.voidReason || 'no reason'})`, Number(e.cents) !== Math.abs(f.cents) && Number(e.cents) !== f.cents && `expense ${$(Number(e.cents))}`].filter(Boolean).join(', ');
      rows.push({ ...base, why: bad || 'ok', expDay: String(e.day), expCents: Number(e.cents), expStatus: e.voidedAt ? 'voided' : e.status });
      continue;
    }
    const c = a.cardId ? card.get(a.cardId) : undefined;
    const why = !a.cardId ? `no card set up for -${a.digits}` : !c?.userId ? `card ${c?.label} has no holder yet` : f.date < missingFromFor(BANK) ? `before the bank's start day ${missingFromFor(BANK)}` : 'holder set, no row: removed on purpose, or the check has not run';
    rows.push({ ...base, why, expDay: '', expCents: null, expStatus: '' });
  }
  const should = rows.filter((r) => r.kind !== 'payment');
  const have = should.filter((r) => r.expCents != null && r.expStatus !== 'voided');
  const missing = should.filter((r) => r.expCents == null || r.expStatus === 'voided');
  console.log(`\n==== 2. EXPENSE ROWS ====\nLines that should have a row (not a card payment): ${should.length}  ${$(should.reduce((s, r) => s + r.cents, 0))}`);
  console.log(`  with a live row: ${have.length}  ${$(have.reduce((s, r) => s + r.cents, 0))} by the line · ${$(have.reduce((s, r) => s + (r.expCents ?? 0), 0))} by the row's own amount`);
  console.log(`  with NO live row: ${missing.length}  ${$(missing.reduce((s, r) => s + r.cents, 0))}`);
  const why = new Map<string, { n: number; cents: number }>();
  for (const r of missing) { const v = why.get(r.why) ?? { n: 0, cents: 0 }; v.n += 1; v.cents += r.cents; why.set(r.why, v); }
  [...why].sort((a, b) => b[1].n - a[1].n).forEach(([w, v]) => console.log(`    ${String(v.n).padStart(4)}  ${$(v.cents).padStart(13)}  ${w}`));
  const wrongDay = have.filter((r) => r.expDay !== r.day);
  console.log(`  rows whose own day isn't the line's day: ${wrongDay.length}  (a receipt may sit up to 2 days apart; an export by date follows the row's day)`);
  const inWindow = (r: Row, key: 'day' | 'expDay', a: string, b: string) => r[key] >= a && r[key] <= b;
  for (const [a, b] of [[read.period?.from ?? from, read.period?.to ?? to], [from, to]] as const) {
    const byRow = have.filter((r) => inWindow(r, 'expDay', a, b));
    console.log(`  an export of ${a} – ${b} (by the row's day) would hold ${byRow.length} of these ${have.length} rows, ${$(byRow.reduce((s, r) => s + (r.expCents ?? 0), 0))}`);
  }

  // ---- 3. receipts on Amex cards in the period that no line answers ----
  const answered = new Set(appInPeriod.map((l) => l.expenseId).filter(Boolean));
  const amexCardIds = cards.map((c) => c.id);
  const loose = amexCardIds.length
    ? (await d.select(EXP_COLS).from(cardExpenses).where(and(gte(cardExpenses.day, from), lte(cardExpenses.day, to), isNull(cardExpenses.voidedAt), inArray(cardExpenses.cardId, amexCardIds)))).filter((e) => !answered.has(e.id))
    : [];
  console.log(`\n==== 3. AMEX-CARD EXPENSES NO STATEMENT LINE ANSWERS (${from} – ${to}) ====\n${loose.length}  ${$(loose.reduce((s, e) => s + Number(e.cents), 0))}  (an export holds these; Amex's report can't)`);
  loose.slice(0, 40).forEach((e) => console.log(`  ${e.day} ${$(Number(e.cents)).padStart(12)}  ${e.holderName}  ${e.merchant.slice(0, 40)}  [${e.status}]`));

  if (out) {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    fs.writeFileSync(out, ['Reference,Line day,Amount,Kind,Description,Result,Expense day,Expense amount,Expense status', ...rows.map((r) => [r.ref, r.day, (r.cents / 100).toFixed(2), r.kind, r.what, r.why, r.expDay, r.expCents == null ? '' : (r.expCents / 100).toFixed(2), r.expStatus].map(esc).join(','))].join('\n'));
    console.log(`\nWrote ${rows.length} lines to ${out}`);
  }
} finally {
  await close();
}
