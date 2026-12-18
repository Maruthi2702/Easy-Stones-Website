/**
 * The Approved "without a receipt" rows the stopgap backfill (scripts/amex-month-approve.ts,
 * `approveMonthWithoutReceipts`) made and that are still in Expenses. `listBackfillRows` only reads;
 * `reopenBackfillRows` (owner, 2026-12-12) puts the untouched ones back to Waiting for approval.
 *
 * A row counts when its first history line is the backfill note (`BACKFILL_NOTE`) and it has no receipt file, no
 * lost-receipt reason and isn't voided. `untouched` = nobody has done anything to it since (one history line, still
 * Approved); a row someone edited or approved again is listed apart so a cleanup never overrides a person's work.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { cardExpenses, cardExpenseHistory, companyCards } from '../schema/cardsSuppliers.ts';
import { cardStatementLines as lines } from '../schema/cardStatements.ts';
import { locations } from '../schema/reference.ts';
import type { Db } from '../copy/plan.ts';
import { BACKFILL_NOTE } from './removeBefore.ts';
import { changeExpense } from '../cardReceipts/postgres.ts';
import { StaleExpenseError } from '../cardReceipts/types.ts';

export interface BackfillRow {
  id: string; holderName: string; cardLabel: string; location: string; day: string; merchant: string; cents: number;
  status: string; category: string; historyLines: number; lineReference: string; updatedAt?: Date;
}
export interface BackfillGroup { holder: string; location: string; rows: number; cents: number; firstDay: string; lastDay: string }
export interface BackfillReport {
  rows: BackfillRow[];
  untouched: BackfillRow[];
  touched: BackfillRow[];
  byHolder: BackfillGroup[];
  byMonth: { month: string; rows: number; cents: number }[];
  cents: number;
  noCategory: number;
}

/** A row nobody has touched since the script made it: still Approved, still one history line, still no category. */
export const isUntouched = (r: Pick<BackfillRow, 'status' | 'historyLines' | 'category'>) =>
  r.status === 'approved' && r.historyLines <= 1 && !r.category;

/** Totals for the screen: by cardholder (most money first) and by month of the charge. Pure. */
export function summariseBackfill(rows: BackfillRow[]): BackfillReport {
  const holders = new Map<string, BackfillGroup>();
  const months = new Map<string, { month: string; rows: number; cents: number }>();
  for (const r of rows) {
    const key = `${r.holderName}|${r.location}`;
    const g = holders.get(key) ?? { holder: r.holderName, location: r.location, rows: 0, cents: 0, firstDay: r.day, lastDay: r.day };
    g.rows += 1; g.cents += r.cents;
    if (r.day < g.firstDay) g.firstDay = r.day;
    if (r.day > g.lastDay) g.lastDay = r.day;
    holders.set(key, g);
    const month = r.day.slice(0, 7);
    const m = months.get(month) ?? { month, rows: 0, cents: 0 };
    m.rows += 1; m.cents += r.cents;
    months.set(month, m);
  }
  return {
    rows,
    untouched: rows.filter(isUntouched),
    touched: rows.filter(r => !isUntouched(r)),
    byHolder: [...holders.values()].sort((a, b) => b.cents - a.cents || a.holder.localeCompare(b.holder)),
    byMonth: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    cents: rows.reduce((t, r) => t + r.cents, 0),
    noCategory: rows.filter(r => !r.category).length
  };
}

export async function listBackfillRows(db: Db, { from, to }: { from?: string; to?: string } = {}): Promise<BackfillReport> {
  const found = await db.select({
    id: cardExpenses.id, holderName: cardExpenses.holderName, cardLabel: cardExpenses.cardLabel, location: locations.name,
    day: cardExpenses.day, merchant: cardExpenses.merchant, cents: cardExpenses.cents, status: cardExpenses.status, category: cardExpenses.category, updatedAt: cardExpenses.updatedAt,
    firstChanges: sql<string>`(select h.changes from ${cardExpenseHistory} h where h.expense_id = ${cardExpenses.id} and h.position = 0)`,
    historyLines: sql<number>`(select count(*)::int from ${cardExpenseHistory} h where h.expense_id = ${cardExpenses.id})`,
    lineReference: sql<string>`coalesce((select l.reference from ${lines} l where l.expense_id = ${cardExpenses.id} limit 1), '')`
  }).from(cardExpenses).innerJoin(companyCards, eq(companyCards.id, cardExpenses.cardId))
    .leftJoin(locations, eq(locations.id, cardExpenses.locationId))
    .where(and(eq(cardExpenses.receiptUrl, ''), eq(cardExpenses.lostReason, ''), isNull(cardExpenses.voidedAt)));
  const rows = found
    .filter(r => String(r.firstChanges ?? '').startsWith(BACKFILL_NOTE))
    .filter(r => (!from || String(r.day) >= from) && (!to || String(r.day) <= to))
    .map(r => ({
      id: r.id, holderName: r.holderName, cardLabel: r.cardLabel, location: r.location ?? '', day: String(r.day), merchant: r.merchant,
      cents: Number(r.cents), status: r.status, category: r.category ?? '', historyLines: Number(r.historyLines), lineReference: r.lineReference, updatedAt: r.updatedAt
    }))
    .sort((a, b) => a.day.localeCompare(b.day) || a.holderName.localeCompare(b.holderName));
  return summariseBackfill(rows);
}

export const REOPEN_WORDS = 'Back to Waiting for approval: it was approved by the Amex backfill with no receipt and no category (stopgap of 2026-11-20)';

export interface ReopenResult { candidates: number; reopened: number; skipped: { id: string; why: string }[]; otherUncategorisedApproved: number }

/**
 * Puts the untouched backfill rows (Approved, one history line, no category) back to Waiting for approval, approval cleared,
 * the statement line still pointing at them. Each row is changed under its own lock with the `updatedAt` read here, so one a
 * person touched meanwhile is skipped, never overwritten. `apply: false` (the default) writes nothing.
 * Also counts the other Approved, uncategorised expenses it did NOT touch, so the owner sees what is left.
 */
export async function reopenBackfillRows(db: Db, { apply = false, from, to, by = 'Receipt cleanup', change = changeExpense }: { apply?: boolean; from?: string; to?: string; by?: string; change?: typeof changeExpense } = {}): Promise<ReopenResult> {
  const report = await listBackfillRows(db, { from, to });
  const result: ReopenResult = { candidates: report.untouched.length, reopened: 0, skipped: [], otherUncategorisedApproved: 0 };
  const [others] = await db.select({ n: sql<number>`count(*)::int` }).from(cardExpenses)
    .where(and(eq(cardExpenses.status, 'approved'), sql`coalesce(${cardExpenses.category}, '') = ''`, isNull(cardExpenses.voidedAt)));
  result.otherUncategorisedApproved = Number(others?.n ?? 0) - report.rows.filter(r => r.status === 'approved' && !r.category).length;
  if (!apply) return result;
  for (const r of report.untouched) {
    try {
      const saved = await change(db, r.id, { status: 'waiting', approval: null, secondApproval: null },
        { at: new Date(), by, action: 'reopened', changes: REOPEN_WORDS, expectedUpdatedAt: r.updatedAt } as never);
      if (saved) result.reopened += 1; else result.skipped.push({ id: r.id, why: 'not found' });
    } catch (e) {
      if (e instanceof StaleExpenseError) result.skipped.push({ id: r.id, why: 'changed since it was listed' });
      else throw e;
    }
  }
  return result;
}

export const SENT_BACK_TO_MISSING_WORDS = 'Back to Missing receipt: the Amex backfill made this row with no receipt, and Sent back was the wrong status for it (owner, 2026-12-18)';

export interface SentBackResult { candidates: number; moved: number; skipped: { id: string; why: string }[] }

/**
 * One-time fix (owner, 2026-12-18): backfill rows (first history line is the backfill note, no receipt file, no lost-receipt
 * reason, not voided, not "no receipt needed") that someone SENT BACK go to Missing receipt, because the status was wrong for rows
 * made without a receipt. Sent-back and approval details are cleared, the category (if any) stays, the statement line stays linked,
 * and the history keeps the old "sent back" line and says why. Each row changes under its own lock with the `updatedAt` read here,
 * so one a person touched meanwhile is skipped. `apply: false` (the default) writes nothing.
 */
export async function moveBackfillSentBackToMissing(db: Db, { apply = false, from, to, by = 'Receipt cleanup', change = changeExpense }: { apply?: boolean; from?: string; to?: string; by?: string; change?: typeof changeExpense } = {}): Promise<SentBackResult> {
  const report = await listBackfillRows(db, { from, to });
  const noReceiptIds = new Set((await db.select({ id: cardExpenses.id }).from(cardExpenses)
    .where(and(eq(cardExpenses.status, 'sent_back'), sql`${cardExpenses.noReceipt} is not null and ${cardExpenses.noReceipt} <> 'null'::jsonb`))).map(r => r.id));
  const found = report.rows.filter(r => r.status === 'sent_back');
  const todo = found.filter(r => !noReceiptIds.has(r.id));
  const result: SentBackResult = { candidates: todo.length, moved: 0, skipped: found.filter(r => noReceiptIds.has(r.id)).map(r => ({ id: r.id, why: 'marked no receipt needed' })) };
  if (!apply) return result;
  for (const r of todo) {
    try {
      const saved = await change(db, r.id, { status: 'missing', sentBack: null, approval: null, secondApproval: null, ask: null },
        { at: new Date(), by, action: 'reopened', changes: SENT_BACK_TO_MISSING_WORDS, expectedUpdatedAt: r.updatedAt } as never);
      if (saved) result.moved += 1; else result.skipped.push({ id: r.id, why: 'not found' });
    } catch (e) {
      if (e instanceof StaleExpenseError) result.skipped.push({ id: r.id, why: 'changed since it was listed' });
      else throw e;
    }
  }
  return result;
}

export interface SentBackRow {
  id: string; holderName: string; cardLabel: string; day: string; merchant: string; cents: number; hasFile: boolean; lostReason: string;
  noReceipt: boolean; category: string; sentBackBy: string; sentBackAt: Date | null; comment: string; firstAction: string; firstChanges: string;
  historyLines: number; lineReference: string; statementKind: string; backfill: boolean;
}

/** Read-only: every unvoided Sent back expense, with what its first history line says and whether a statement line answers it. */
export async function listSentBackExpenses(db: Db): Promise<SentBackRow[]> {
  const found = await db.select({
    id: cardExpenses.id, holderName: cardExpenses.holderName, cardLabel: cardExpenses.cardLabel, day: cardExpenses.day, merchant: cardExpenses.merchant,
    cents: cardExpenses.cents, receiptUrl: cardExpenses.receiptUrl, lostReason: cardExpenses.lostReason, noReceipt: cardExpenses.noReceipt, category: cardExpenses.category,
    sentBackBy: cardExpenses.sentBackByName, sentBackAt: cardExpenses.sentBackAt, comment: cardExpenses.sentBackComment, statementKind: cardExpenses.statementKind,
    firstAction: sql<string>`coalesce((select h.action from ${cardExpenseHistory} h where h.expense_id = ${cardExpenses.id} and h.position = 0), '')`,
    firstChanges: sql<string>`coalesce((select h.changes from ${cardExpenseHistory} h where h.expense_id = ${cardExpenses.id} and h.position = 0), '')`,
    historyLines: sql<number>`(select count(*)::int from ${cardExpenseHistory} h where h.expense_id = ${cardExpenses.id})`,
    lineReference: sql<string>`coalesce((select l.reference from ${lines} l where l.expense_id = ${cardExpenses.id} limit 1), '')`
  }).from(cardExpenses).where(and(eq(cardExpenses.status, 'sent_back'), isNull(cardExpenses.voidedAt)));
  return found.map(r => ({
    id: r.id, holderName: r.holderName, cardLabel: r.cardLabel, day: String(r.day), merchant: r.merchant, cents: Number(r.cents),
    hasFile: Boolean(r.receiptUrl), lostReason: r.lostReason ?? '', noReceipt: r.noReceipt != null && r.noReceipt !== 'null', category: r.category ?? '',
    sentBackBy: r.sentBackBy ?? '', sentBackAt: r.sentBackAt ?? null, comment: r.comment ?? '', firstAction: String(r.firstAction), firstChanges: String(r.firstChanges),
    historyLines: Number(r.historyLines), lineReference: r.lineReference, statementKind: r.statementKind ?? '',
    backfill: String(r.firstChanges).startsWith(BACKFILL_NOTE)
  })).sort((a, b) => a.day.localeCompare(b.day) || a.holderName.localeCompare(b.holderName));
}

export interface UncategorisedRow {
  id: string; holderName: string; cardLabel: string; day: string; merchant: string; cents: number;
  statementKind: string; hasFile: boolean; lostReason: string; noReceipt: boolean; approvedBy: string; approvedAt: Date | null;
  firstChanges: string; kind: string;
}

/** What sort of approved-without-category row this is, in words. Pure. */
export function kindOfUncategorised(r: Pick<UncategorisedRow, 'statementKind' | 'hasFile' | 'lostReason' | 'noReceipt' | 'firstChanges'>): string {
  if (r.firstChanges.startsWith(BACKFILL_NOTE) && !r.hasFile && !r.lostReason && !r.noReceipt) return 'Amex backfill';
  if (r.statementKind) return `Statement row · ${r.statementKind.replace('_', ' ')}`;
  if (r.noReceipt) return 'Marked no receipt needed';
  if (r.lostReason) return 'Lost receipt';
  if (r.hasFile) return 'Has a receipt file';
  return 'No receipt, no category (other)';
}

/** Read-only: every Approved, unvoided expense with no category, newest charge first, each with what kind it is. */
export async function listApprovedUncategorised(db: Db): Promise<UncategorisedRow[]> {
  const found = await db.select({
    id: cardExpenses.id, holderName: cardExpenses.holderName, cardLabel: cardExpenses.cardLabel, day: cardExpenses.day, merchant: cardExpenses.merchant,
    cents: cardExpenses.cents, statementKind: cardExpenses.statementKind, receiptUrl: cardExpenses.receiptUrl, lostReason: cardExpenses.lostReason,
    noReceipt: cardExpenses.noReceipt, approvedBy: cardExpenses.approvedByName, approvedAt: cardExpenses.approvedAt,
    firstChanges: sql<string>`coalesce((select h.changes from ${cardExpenseHistory} h where h.expense_id = ${cardExpenses.id} and h.position = 0), '')`
  }).from(cardExpenses)
    .where(and(eq(cardExpenses.status, 'approved'), sql`coalesce(${cardExpenses.category}, '') = ''`, isNull(cardExpenses.voidedAt)));
  return found.map(r => {
    const row = {
      id: r.id, holderName: r.holderName, cardLabel: r.cardLabel, day: String(r.day), merchant: r.merchant, cents: Number(r.cents),
      statementKind: r.statementKind ?? '', hasFile: Boolean(r.receiptUrl), lostReason: r.lostReason ?? '',
      noReceipt: r.noReceipt != null && r.noReceipt !== 'null', approvedBy: r.approvedBy ?? '', approvedAt: r.approvedAt ?? null, firstChanges: String(r.firstChanges ?? '')
    };
    return { ...row, kind: kindOfUncategorised(row) };
  }).sort((a, b) => b.day.localeCompare(a.day) || a.holderName.localeCompare(b.holderName));
}
