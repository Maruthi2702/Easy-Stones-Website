/**
 * Gives the statement lines and uploads saved before statement months existed (2026-12-11, src/utils/statementMonth.ts) their
 * month, so the Statements tab and its download list them by statement instead of by their own day.
 *
 * A line goes on the statement month of the **last upload that held it** (`last_import_id`): a full statement file, uploaded
 * after the weekly ones, holds every line of its statement, the days before its first day included. An upload's month is the
 * month of its period's last day (the same default an upload starts on now). Lines and uploads that already have a month are
 * never touched, so it is safe to run twice, and it changes nothing else.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../copy/plan.ts';
import { cardStatementLines as lines, cardStatementImports as imports } from '../schema/cardStatements.ts';
import { statementTotals } from '../../utils/statementMonth.ts';

export type MonthPlanRow = { issuer: string; month: string; lines: number; earliest: string; latest: string; pnlCents: number; totalCents: number };
export type MonthFill = { uploads: number; lines: number; noUpload: number; plan: MonthPlanRow[] };

/** What would be filled (`apply` false) or what was (`apply` true): the uploads, the lines, and each bank's months with their totals. */
export async function fillStatementMonths(db: Db, { apply = false }: { apply?: boolean } = {}): Promise<MonthFill> {
  const uploads = await db.select({ id: imports.id, issuer: imports.issuer, periodTo: imports.periodTo, statementMonth: imports.statementMonth }).from(imports);
  const monthOf = new Map(uploads.map(u => [u.id, u.statementMonth || (u.periodTo ? u.periodTo.slice(0, 7) : '')]));
  const open = await db.select({ reference: lines.reference, issuer: lines.issuer, day: lines.day, cents: lines.cents, description: lines.description,
    amexCategory: lines.amexCategory, lastImportId: lines.lastImportId }).from(lines).where(isNull(lines.statementMonth));

  const plan = new Map<string, { issuer: string; month: string; rows: typeof open }>();
  let noUpload = 0;
  for (const l of open) {
    // A line whose upload is gone (or had no period) goes by its own day, as the tab already shows it.
    const month = monthOf.get(l.lastImportId) || l.day.slice(0, 7);
    if (!monthOf.get(l.lastImportId)) noUpload += 1;
    const key = `${l.issuer}|${month}`;
    const entry = plan.get(key) ?? { issuer: l.issuer, month, rows: [] };
    entry.rows.push(l);
    plan.set(key, entry);
  }
  const uploadsToFill = uploads.filter(u => !u.statementMonth && u.periodTo);

  if (apply) {
    await db.transaction(async tx => {
      for (const u of uploadsToFill) {
        await tx.update(imports).set({ statementMonth: u.periodTo!.slice(0, 7) }).where(and(eq(imports.id, u.id), isNull(imports.statementMonth)));
      }
      for (const { month, rows } of plan.values()) {
        for (let i = 0; i < rows.length; i += 1000) {
          const refs = rows.slice(i, i + 1000).map(r => r.reference);
          await tx.update(lines).set({ statementMonth: month })
            .where(and(isNull(lines.statementMonth), inArray(lines.reference, refs)));
        }
      }
    });
  }

  return {
    uploads: uploadsToFill.length,
    lines: open.length,
    noUpload,
    plan: [...plan.values()].sort((a, b) => a.issuer.localeCompare(b.issuer) || a.month.localeCompare(b.month)).map(({ issuer, month, rows }) => {
      const t = statementTotals(rows);
      const days = rows.map(r => r.day).sort();
      return { issuer, month, lines: rows.length, earliest: days[0] ?? '', latest: days.at(-1) ?? '', pnlCents: t.pnl.cents, totalCents: t.total.cents };
    })
  };
}
