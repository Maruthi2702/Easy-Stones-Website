/**
 * Credit Card Receipts → Statements, by **statement month** (2026-12-11, owner; claude.ai artifact "Statements by statement
 * month", https://claude.ai/artifact/M7JCgdnwUYq5UoS6bC9jvy). Accounting does the P&L by bank statement: Amex's Oct 30 – Nov 27
 * statement and Encore's Oct 14 – Nov 14 one are both **November**, with every line the file holds — a line Amex dated Oct 26
 * that posted in that period is November's too. So an upload names its statement month (the person's pick, 2026-12-16: nothing is
 * suggested from the file and the last upload wins), every line of the file is stored with it, and the Statements tab and its
 * download list a statement month's lines whatever their own day. Expenses and every other tab keep going by the receipt's own day.
 *
 * Shared by the server (src/db/cardStatements/, src/routes/cardReceiptStatements.ts) and the screen
 * (src/features/cardReceipts/statements/). Nothing here reads a database.
 */
import { isPaymentLine } from './amexStatement.ts';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** 'YYYY-MM' with a real month. */
export const isStatementMonth = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

/** The month an upload starts on: the month of the period's last day (owner, 2026-12-11), '' with no period. */
export const defaultStatementMonth = (period: { from?: string | null; to?: string | null } | null | undefined) =>
  (period?.to && isStatementMonth(period.to.slice(0, 7)) ? period.to.slice(0, 7) : '');

/**
 * The bank's own statements in a file (Encore's "Statement Cycle", 2026-12-11): each closing day, its month and how many lines
 * are on it, oldest first. Empty for a file that doesn't say (Amex).
 */
export function cyclesOf(lines: readonly { cycle?: string }[]): { day: string; month: string; count: number }[] {
  const by = new Map<string, number>();
  for (const l of lines) if (l.cycle) by.set(l.cycle, (by.get(l.cycle) ?? 0) + 1);
  return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([day, count]) => ({ day, month: day.slice(0, 7), count }));
}

/**
 * A month worked out from the file (the cycle most of its lines are on, the later one on a tie, else the month of the period's
 * last day). **The upload form no longer suggests it** (2026-12-16, owner: the person picks the month); the server only uses it
 * to have somewhere to put a preview's lines, and scripts use it.
 */
export function defaultMonthFor(period: { from?: string | null; to?: string | null } | null | undefined, lines: readonly { cycle?: string }[] = []) {
  const months = new Map<string, number>();
  for (const c of cyclesOf(lines)) months.set(c.month, (months.get(c.month) ?? 0) + c.count);
  const best = [...months.entries()].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0];
  return best ? best[0] : defaultStatementMonth(period);
}

export type CycleBadge = { ok: boolean; text: string; short: string; title: string };
/**
 * Encore's badge on the Statements tab (2026-12-12, owner's pick): its export has no summary sheet, so there is no bank figure to
 * match. What the file does say is which statement each line is on, and how many (`summary.cycles`, saved with the upload). For the
 * statement month on screen (the uploads filed on it): the statement closing day(s) it names, and whether this many lines are here. Never worded as matching
 * the bank's summary. Null when no upload on the month carries a cycle (an Amex month, or an Encore upload from before 2026-12-11).
 */
export function cycleBadge(uploads: readonly { summary?: { cycles?: readonly { day: string; month: string; count: number }[] } | null }[], linesHere: number, bank = 'Encore'): CycleBadge | null {
  // `uploads` are the ones filed on the statement month on screen, so every statement they name counts — whatever month its closing day is in
  // (Encore's "November" closes Dec 14: 2026-12-16, owner).
  const byDay = new Map<string, number>();
  for (const u of uploads) for (const c of u.summary?.cycles ?? []) byDay.set(c.day, Math.max(byDay.get(c.day) ?? 0, c.count));
  if (!byDay.size) return null;
  const days = [...byDay.keys()].sort();
  const inFile = [...byDay.values()].reduce((a, b) => a + b, 0);
  const closing = days.length === 1 ? closingDayLabel(days[0]!).replace(/, \d{4}$/, '') : `${days.length} statements`;
  const ok = linesHere >= inFile;
  const here = ok ? `all ${inFile.toLocaleString()} lines here` : `${linesHere.toLocaleString()} of ${inFile.toLocaleString()} lines here`;
  return {
    ok,
    text: `${bank} statement closing ${closing} · ${here}`,
    short: `Closing ${closing} · ${ok ? `all ${inFile.toLocaleString()} here` : `${linesHere.toLocaleString()} of ${inFile.toLocaleString()}`}`,
    title: `${bank} puts ${inFile.toLocaleString()} ${inFile === 1 ? 'line' : 'lines'} of the file on the statement${days.length === 1 ? '' : 's'} closing ${days.map(closingDayLabel).join(', ')}; ${linesHere.toLocaleString()} ${linesHere === 1 ? 'is' : 'are'} on this month here. ${bank}'s export has no summary to add up against, so this checks the lines are all here, not their dollars.`
  };
}

/** '2026-11-16' → 'Nov 16, 2026'. */
export const closingDayLabel = (day: string) =>
  (/^\d{4}-\d{2}-\d{2}$/.test(day) ? `${MONTHS[Number(day.slice(5, 7)) - 1]!.slice(0, 3)} ${Number(day.slice(8, 10))}, ${day.slice(0, 4)}` : day);

// ── Rough statement windows (2026-12-16, owner: "not fixed dates but rough dates") ────────────────────────────────────────────

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
const dayOf = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10);
const ymd = (year: number, monthIndex: number, day: number) => dayOf(Date.UTC(year, monthIndex, day) / 86_400_000);
/** 'Nov 14' from '2026-11-14'. */
const shortDay = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]!.slice(0, 3)} ${Number(day.slice(8, 10))}`;

/**
 * About when a bank's statement for a month runs, as the owner described it: **Amex** closes about the 27th and runs from about the
 * 28th before ("Nov 27 – Dec 27" is December's); **Encore** closes about the 14th and is named for the month it starts in ("Nov 14 –
 * Dec 14" is November's, "Dec 14 – Jan 14" December's). Rough: it is only used to say a quiet word, never to refuse or to pick.
 */
export function roughWindow(bank: string, month: string): { from: string; to: string } | null {
  if (!isStatementMonth(month)) return null;
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7)) - 1;
  return bank === 'Encore' || bank === 'encore'
    ? { from: ymd(y, m, 14), to: ymd(y, m + 1, 14) }
    : { from: ymd(y, m - 1, 28), to: ymd(y, m, 27) };
}

/** How many days either side of a rough window still count as inside it. */
export const WINDOW_SLACK_DAYS = 5;

/**
 * A quiet word when a file's lines don't sit near the statement month picked: the middle of the days they are dated against the
 * bank's rough window for that month (± `WINDOW_SLACK_DAYS`). Null when they fit, when nothing is picked, or when the file has no dates;
 * never a block. Names the month they do look like when one fits (the one before or after the pick).
 */
export function monthFitHint(bank: string, month: string, dates: { from?: string; to?: string } | null | undefined): string | null {
  const win = roughWindow(bank, month);
  if (!win || !dates?.from || !dates.to) return null;
  const mid = (dayNumber(dates.from) + dayNumber(dates.to)) / 2;
  const inside = (w: { from: string; to: string }) => mid >= dayNumber(w.from) - WINDOW_SLACK_DAYS && mid <= dayNumber(w.to) + WINDOW_SLACK_DAYS;
  if (inside(win)) return null;
  const name = bank === 'encore' ? 'Encore' : bank === 'amex' ? 'Amex' : bank;
  const looksLike = [-1, 1].map((by) => shiftStatementMonth(month, by)).find((m) => { const w = roughWindow(bank, m); return w && inside(w); });
  return `${name}’s ${statementMonthLabel(month)} statement usually runs about ${shortDay(win.from)} – ${shortDay(win.to)}.${looksLike ? ` These lines look like ${statementMonthLabel(looksLike)}’s.` : ''}`;
}

/** '2026-11' → 'November 2026'. */
export const statementMonthLabel = (month: string) =>
  (isStatementMonth(month) ? `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}` : month);

/** '2026-11' → '2026-12' (by = 1) / '2026-10' (by = -1). */
export function shiftStatementMonth(month: string, by: number) {
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7)) - 1 + by;
  const d = new Date(Date.UTC(y, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

// ── What a statement adds up to ─────────────────────────────────────────────

type TotalLine = { cents: number; description: string; amexCategory?: string };
export type Tally = { count: number; cents: number };

/** Interest the bank charged ("Interest Charge on Pay Over Time"): Amex's summary keeps it apart from Charges. */
export const isInterestLine = (l: TotalLine) => l.cents > 0 && /\binterest\b/i.test(`${l.description} ${l.amexCategory ?? ''}`);
/** A card payment: money paid to the bank, not spending, so never in the P&L. Only a credit can be one. */
export const isCardPayment = (l: TotalLine) => l.cents <= 0 && isPaymentLine(l.description);

/** The kind of row a line is in the statement's download and tiles. */
export type EntryType = 'charge' | 'interest' | 'credit' | 'payment';
export const entryTypeOf = (l: TotalLine): EntryType =>
  (l.cents > 0 ? (isInterestLine(l) ? 'interest' : 'charge') : isCardPayment(l) ? 'payment' : 'credit');
export const ENTRY_TYPE_LABELS: Record<EntryType, string> = { charge: 'Charge', interest: 'Interest', credit: 'Refund / credit', payment: 'Payment' };

export type StatementTotals = {
  charges: Tally; interest: Tally; credits: Tally; payments: Tally;
  /** Every line: what the bank's statement adds up to. */
  total: Tally;
  /** Every line but card payments: what goes in the P&L (owner, 2026-12-11, "For the P&L (expenses only)"). */
  pnl: Tally;
};

export function statementTotals(list: readonly TotalLine[]): StatementTotals {
  const t = (): Tally => ({ count: 0, cents: 0 });
  const out: StatementTotals = { charges: t(), interest: t(), credits: t(), payments: t(), total: t(), pnl: t() };
  const add = (x: Tally, cents: number) => { x.count += 1; x.cents += cents; };
  for (const l of list) {
    const type = entryTypeOf(l);
    add(type === 'charge' ? out.charges : type === 'interest' ? out.interest : type === 'credit' ? out.credits : out.payments, l.cents);
    add(out.total, l.cents);
    if (type !== 'payment') add(out.pnl, l.cents);
  }
  return out;
}

// ── Amex's own summary ──────────────────────────────────────────────────────

/** Amex's "Transaction Summary" sheet, in cents ("Payments & Credits" negative, as Amex prints it). */
export type BankSummary = { charges: number; interest: number; paymentsCredits: number };

const cell = (v: unknown) => (v == null ? '' : String(v)).trim();
const money = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) : null;
  let t = cell(v).replace(/[$,\s]/g, '');
  let sign = 1;
  if (/^\(.*\)$/.test(t)) { sign = -1; t = t.slice(1, -1); }
  return /^-?\d+(\.\d{1,2})?$/.test(t) ? sign * Math.round(Number(t) * 100) : null;
};

/**
 * Reads the totals of Amex's "Transaction Summary" sheet (rows of cells): its SUMMARY block's Charges, Interest Charges
 * and Payments & Credits, each from the Total column (else the row's last amount). Null when the sheet doesn't have them —
 * an export without the summary is uploaded as before, just without the check against it.
 */
export function readBankSummary(rows: readonly (readonly unknown[])[]): BankSummary | null {
  const headerAt = rows.findIndex((r) => (r || []).some((v) => /^total$/i.test(cell(v))));
  const totalCol = headerAt >= 0 ? rows[headerAt]!.findIndex((v) => /^total$/i.test(cell(v))) : -1;
  const valueOf = (label: RegExp) => {
    // The first row with the label below the header (the per-card block further down repeats some words as column names).
    const row = rows.slice(Math.max(headerAt, 0)).find((r) => label.test(cell(r?.[0])));
    if (!row) return null;
    if (totalCol >= 0) { const v = money(row[totalCol]); if (v != null) return v; }
    for (let i = row.length - 1; i > 0; i -= 1) { const v = money(row[i]); if (v != null) return v; }
    return null;
  };
  const charges = valueOf(/^charges$/i), interest = valueOf(/^interest charges?$/i), paymentsCredits = valueOf(/^payments\s*&\s*credits$/i);
  if (charges == null || paymentsCredits == null) return null;
  return { charges, interest: interest ?? 0, paymentsCredits };
}

export type SummaryRow = { key: 'charges' | 'interest' | 'paymentsCredits'; label: string; lines: number; bank: number; ok: boolean };
export type SummaryCheck = { rows: SummaryRow[]; matches: boolean };

/**
 * The file's lines against the bank's own summary: Charges, Interest, Payments & credits. `matches` when the money
 * in and out both agree (so a line read as interest that Amex counts as a charge doesn't say "doesn't match").
 */
export function checkAgainstSummary(totals: StatementTotals, summary: BankSummary | null): SummaryCheck | null {
  if (!summary) return null;
  const rows: SummaryRow[] = [
    { key: 'charges', label: 'Charges', lines: totals.charges.cents, bank: summary.charges, ok: false },
    { key: 'interest', label: 'Interest', lines: totals.interest.cents, bank: summary.interest, ok: false },
    { key: 'paymentsCredits', label: 'Payments & credits', lines: totals.credits.cents + totals.payments.cents, bank: summary.paymentsCredits, ok: false }
  ].map((r) => ({ ...r, ok: r.lines === r.bank })) as SummaryRow[];
  const moneyIn = totals.charges.cents + totals.interest.cents === summary.charges + summary.interest;
  return { rows, matches: moneyIn && rows[2]!.ok };
}

export type BreakdownRow = { key: string; label: string; lines: number; bank: number; diff: number; ok: boolean; /** Part of the pass / fail rule, as opposed to a figure the rule adds together first. */ decides: boolean };

/**
 * Why a statement doesn't match the bank's summary, row by row (2026-12-16): each figure's lines, the bank's and the difference
 * (lines − bank). The rule is the one `checkAgainstSummary` applies: Charges + Interest together, and Payments & credits. Charges and
 * Interest alone are shown too, but a split between them that adds up (a line read as interest that Amex counts as a charge)
 * doesn't fail the check, so they aren't `decides`.
 */
export function summaryBreakdown(check: SummaryCheck): BreakdownRow[] {
  const [charges, interest, pc] = check.rows as [SummaryRow, SummaryRow, SummaryRow];
  const row = (key: string, label: string, lines: number, bank: number, decides: boolean): BreakdownRow => ({ key, label, lines, bank, diff: lines - bank, ok: lines === bank, decides });
  return [
    row('charges', 'Charges', charges.lines, charges.bank, false),
    row('interest', 'Interest', interest.lines, interest.bank, false),
    row('moneyIn', 'Charges + interest', charges.lines + interest.lines, charges.bank + interest.bank, true),
    row('paymentsCredits', 'Payments & credits', pc.lines, pc.bank, true)
  ];
}

/**
 * Credits that are bank adjustments rather than refunds or payments: a finance-charge adjustment ("ADJ PURCHASE FIN CHG") and a
 * statement credit ("AMEX Wireless Credit"). On the December 2026 Amex statement the bank's "Payments & Credits" total left exactly
 * these two out ($1.26 + $10.00 = the $11.26 difference) while its file still lists them as rows (2026-12-16).
 */
export const ADJUSTMENT_PATTERN = /^ADJ\b|\bFIN(?:ANCE)? CHG\b|\bWIRELESS CREDIT\b/i;
export const isAdjustmentCredit = (l: TotalLine) => l.cents < 0 && !isCardPayment(l) && ADJUSTMENT_PATTERN.test(l.description);

export type AdjustmentExplanation = { cents: number; lines: { description: string; cents: number; day?: string }[] };

/**
 * When Charges + interest agree and only Payments & credits differs, say whether adjustment credits alone explain it: exactly ONE group of
 * the statement's adjustment credits adds up to the difference (lines − bank). Two or more groups that would do, or none, explain
 * nothing — the badge stays a plain mismatch rather than guess. Null when it matches, when money in differs, or when nothing explains it.
 */
export function explainByAdjustments(check: SummaryCheck | null, lines: readonly (TotalLine & { day?: string })[]): AdjustmentExplanation | null {
  if (!check || check.matches) return null;
  const [charges, interest, pc] = check.rows as [SummaryRow, SummaryRow, SummaryRow];
  if (charges.lines + interest.lines !== charges.bank + interest.bank) return null;
  const diff = pc.lines - pc.bank;
  const candidates = lines.filter(isAdjustmentCredit);
  if (!diff || !candidates.length || candidates.length > 14) return null;
  let found: typeof candidates | null = null;
  for (let mask = 1; mask < 1 << candidates.length; mask++) {
    const pick = candidates.filter((_, i) => mask & (1 << i));
    if (pick.reduce((sum, l) => sum + l.cents, 0) !== diff) continue;
    if (found) return null;
    found = pick;
  }
  return found ? { cents: diff, lines: found.map((l) => ({ description: l.description, cents: l.cents, day: l.day })) } : null;
}

// ── Lines already on another statement ──────────────────────────────────────

/**
 * How many of an upload's lines are already stored on another statement month than the one they go on now, by month (oldest
 * first). A line with no month yet isn't counted.
 */
export function elsewhereOf(stored: readonly { statementMonth: string | null }[], month: string): { month: string; count: number }[] {
  const by = new Map<string, number>();
  for (const s of stored) if (s.statementMonth && s.statementMonth !== month) by.set(s.statementMonth, (by.get(s.statementMonth) ?? 0) + 1);
  return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([m, count]) => ({ month: m, count }));
}

/**
 * "3 lines were on the October 2026 statement and moved to November 2026" (2026-12-16: the last upload decides which month a
 * line is on, and says so). Empty when nothing moved.
 */
export function movedWords(list: readonly { month: string; count: number }[] | null | undefined, to: string) {
  const n = (list ?? []).reduce((sum, x) => sum + x.count, 0);
  if (!n) return '';
  const from = list!.length === 1 ? `the ${statementMonthLabel(list![0]!.month)} statement` : `${list!.length} other statements`;
  return `${n.toLocaleString()} ${n === 1 ? 'line was' : 'lines were'} on ${from} and moved to ${statementMonthLabel(to)}`;
}

/** The first and last day a file's lines are dated ('' for both with no lines): the one hint the upload form gives under the month. */
export function datesOf(list: readonly { date: string }[]) {
  const days = list.map((l) => l.date).filter(Boolean).sort();
  return { from: days[0] ?? '', to: days.at(-1) ?? '' };
}

/** Lines dated before the statement's first day ("50 dated Oct 26 – 29 stay on this statement"). */
export function earlyLines(list: readonly { date: string }[], periodFrom: string | null | undefined) {
  if (!periodFrom) return { count: 0, from: '', to: '' };
  const early = list.map((l) => l.date).filter((d) => d < periodFrom).sort();
  return { count: early.length, from: early[0] ?? '', to: early.at(-1) ?? '' };
}

// ── The statement's download ───────────────────────────────────────────────

const usDate = (day: string) => (/^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day.slice(5, 7)}-${day.slice(8, 10)}-${day.slice(0, 4)}` : day);

/** One line of a statement month with the receipt that answers it (if any), as `GET /statements/export` sends it. */
export type StatementExportLine = {
  reference: string; issuer: string; statementMonth: string; date: string; description: string; cardMember: string; digits: string;
  cents: number; amexCategory: string; cardLabel: string; holderName: string; location: string; statusLabel: string;
  category: string; subcategory: string; customerName: string; note: string;
  receipt: string; approvedBy: string; approvedOn: string; receiptLink: string;
};

/**
 * The download's rows (canvas board "Download"): one per line of the statement, card payments included and marked
 * Payment, so the column adds up to the bank's statement. The first columns are the card log accounting keeps (as the
 * Expenses Excel), then what the receipt says, then the bank's Reference so every row can be found on the statement.
 */
export function statementExportRows(list: readonly StatementExportLine[]) {
  return list.map((l) => {
    const type = entryTypeOf(l);
    return {
      Statement: l.statementMonth,
      'Transaction Date': usDate(l.date),
      'C C Holder Name': (l.holderName || l.cardMember || '').toUpperCase(),
      'Credit Card Number': l.cardLabel || (l.digits ? `…${l.digits}` : ''),
      Description: (l.description || '').toUpperCase(),
      'Spent Amount': l.cents / 100,
      'Entry type': ENTRY_TYPE_LABELS[type],
      Category: type === 'payment' ? 'Not in the P&L' : l.category,
      Status: type === 'payment' ? '' : l.statusLabel,
      Location: (l.location || '').toUpperCase(),
      Bank: l.issuer === 'encore' ? 'Encore' : 'Amex',
      'Sub-category': l.subcategory,
      Customer: l.customerName,
      Note: l.note,
      Receipt: l.receipt,
      'Approved by': l.approvedBy,
      'Approved on': l.approvedOn,
      'Receipt link': l.receiptLink,
      'Bank category': l.amexCategory,
      Reference: l.reference
    };
  });
}

/** The download's columns, in order (an empty statement still gets its header row). */
export const STATEMENT_EXPORT_HEADER = Object.keys(statementExportRows([{
  reference: '', issuer: 'amex', statementMonth: '', date: '', description: '', cardMember: '', digits: '', cents: 0, amexCategory: '', cardLabel: '',
  holderName: '', location: '', statusLabel: '', category: '', subcategory: '', customerName: '', note: '', receipt: '', approvedBy: '', approvedOn: '', receiptLink: ''
}])[0]!);

/** The download's last rows: what the statement adds up to, and the P&L figure without card payments. */
export function statementExportFooter(totals: StatementTotals) {
  const rows = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'row' : 'rows'}`;
  return [
    { label: `${rows(totals.total.count)} · Total, as the bank's statement`, cents: totals.total.cents },
    { label: `${rows(totals.pnl.count)} · For the P&L (expenses only, no card payments)`, cents: totals.pnl.cents }
  ];
}

/** "amex-statement-2026-11.xlsx" */
export const statementFileName = (issuer: string, month: string) => `${issuer === 'encore' ? 'encore' : 'amex'}-statement-${month}.xlsx`;

type PeriodUpload = { periodFrom: string | null; periodTo: string | null; summary?: { cycles?: { day: string }[] } | null };

/** A statement's period from its uploads: the earliest first day and the latest last day (null with none). */
export function statementPeriodOf(uploads: readonly { periodFrom: string | null; periodTo: string | null }[]) {
  const from = uploads.map((u) => u.periodFrom).filter((d): d is string => Boolean(d)).sort()[0];
  const to = uploads.map((u) => u.periodTo).filter((d): d is string => Boolean(d)).sort().at(-1);
  return from && to ? { from, to } : null;
}

/**
 * A statement month's period (2026-12-16). An upload's own period is its whole file's range, and an upload keeps the month it was
 * filed under even after its lines move, so it is only the statement's when the file holds that one statement (Amex). Encore's file
 * names its statements (the "Statement Cycle" column) and may hold several, so there the period is the lines now on the month — first
 * day to last. No month is worked out from the cycle: the person picks the month, and this only reports what is on it.
 * `days` are the days of the lines on `month`; with none there is no period (null).
 */
export function monthPeriodOf(uploads: readonly PeriodUpload[], days: readonly string[]) {
  // A month with no lines has no period: an upload filed under it describes lines that may all have moved to another month.
  if (!days.length) return null;
  const named = uploads.some((u) => (u.summary?.cycles?.length ?? 0) > 0);
  if (!named) return statementPeriodOf(uploads);
  const sorted = [...days].sort();
  return { from: sorted[0]!, to: sorted.at(-1)! };
}
