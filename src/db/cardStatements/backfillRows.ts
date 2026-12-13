/**
 * Read-only: the Approved "without a receipt" rows the stopgap backfill (scripts/amex-month-approve.ts,
 * `approveMonthWithoutReceipts`) made and that are still in Expenses. Nothing here writes.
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

export interface BackfillRow {
  id: string; holderName: string; cardLabel: string; location: string; day: string; merchant: string; cents: number;
  status: string; category: string; historyLines: number; lineReference: string;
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
    day: cardExpenses.day, merchant: cardExpenses.merchant, cents: cardExpenses.cents, status: cardExpenses.status, category: cardExpenses.category,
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
      cents: Number(r.cents), status: r.status, category: r.category ?? '', historyLines: Number(r.historyLines), lineReference: r.lineReference
    }))
    .sort((a, b) => a.day.localeCompare(b.day) || a.holderName.localeCompare(b.holderName));
  return summariseBackfill(rows);
}
