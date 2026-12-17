/**
 * Are the statement months already stored where the owner's convention puts them? Read-only (2026-12-16).
 *
 * The owner's rough dates: Amex's statement closes about the 27th and carries the month it closes in ("Nov 27 – Dec 27" is December's);
 * Encore closes about the 14th and is named for the month it **starts** in ("Nov 14 – Dec 14" is November's, so a statement closing Dec 14
 * is November's). Until 2026-12-16 an Encore upload started on the month its closing day is in, so earlier Encore months may sit one
 * month later than this. This reads every (bank, month) with the days its lines are dated, the closing days its uploads named, and says
 * where they disagree. It changes nothing (`scripts/statement-month-check.ts`).
 */
import { sql } from 'drizzle-orm';
import { cardStatementLines as lines, cardStatementImports as imports } from '../schema/cardStatements.ts';
import { monthFitHint, shiftStatementMonth } from '../../utils/statementMonth.ts';
import type { Db } from '../copy/plan.ts';

/** The statement month a closing day belongs to under the owner's convention (Encore: the month before; Amex: the month it closes in). */
export const monthOfClosing = (bank: string, closingDay: string) => (bank === 'encore' ? shiftStatementMonth(closingDay.slice(0, 7), -1) : closingDay.slice(0, 7));

export interface MonthCheckRow {
  issuer: string;
  /** '' for lines with no statement month yet. */
  month: string;
  lines: number;
  first: string;
  /** The middle line's day: a few stragglers dated weeks earlier don't move it. */
  median: string;
  last: string;
  /** The rough-window word for this month (null = the lines fit it). */
  hint: string | null;
  uploads: { file: string; at: string; closing: string[] }[];
  /** The months the closing days the uploads named belong to under the convention (empty when no upload named one). */
  closingSays: string[];
  /** True when the lines don't fit the month, or the closing days put it on another one. */
  off: boolean;
}

export async function monthCheck(db: Db): Promise<MonthCheckRow[]> {
  const rows = await db.select({
    issuer: lines.issuer, month: sql<string>`coalesce(${lines.statementMonth}, '')`, n: sql<number>`count(*)::int`,
    first: sql<string>`min(${lines.day})::text`, last: sql<string>`max(${lines.day})::text`,
    median: sql<string>`(percentile_disc(0.5) within group (order by ${lines.day}))::text`
  }).from(lines).groupBy(lines.issuer, sql`coalesce(${lines.statementMonth}, '')`);
  const ups = await db.select({ issuer: imports.issuer, month: sql<string>`coalesce(${imports.statementMonth}, '')`, file: imports.fileName, at: sql<string>`${imports.at}::text`, summary: imports.summary })
    .from(imports).orderBy(imports.at);
  return rows.map((r) => {
    const uploads = ups.filter((u) => u.issuer === r.issuer && u.month === r.month).map((u) => ({
      file: u.file, at: String(u.at).slice(0, 10),
      closing: ((u.summary as { cycles?: { day: string }[] } | null)?.cycles ?? []).map((c) => c.day)
    }));
    const closingSays = [...new Set(uploads.flatMap((u) => u.closing).map((d) => monthOfClosing(r.issuer, d)))].sort();
    const hint = r.month ? monthFitHint(r.issuer, r.month, { from: r.median, to: r.median }) : null;
    return { issuer: r.issuer, month: r.month, lines: Number(r.n), first: r.first, median: r.median, last: r.last, hint, uploads,
      closingSays, off: Boolean(hint) || (Boolean(r.month) && closingSays.length > 0 && !closingSays.includes(r.month)) };
  }).sort((a, b) => a.issuer.localeCompare(b.issuer) || a.month.localeCompare(b.month));
}
