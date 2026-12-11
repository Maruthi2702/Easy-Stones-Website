/**
 * Which statement lines are on a statement month (2026-12-11: every line uploaded on that bank statement, whatever its own day —
 * src/utils/statementMonth.ts; a line uploaded before then, with no month yet, by its day). Its own file, importing only the
 * schema, because both the Statements view (index.ts) and the Expenses list (src/db/cardReceipts/postgres.ts, which index.ts
 * itself imports) need it.
 */
import { and, eq, gte, isNull, lt, or } from 'drizzle-orm';
import { cardStatementLines as lines } from '../schema/cardStatements.ts';

export const inStatementMonth = (month: string) => {
  const from = `${month}-01`;
  const [y, m] = month.split('-').map(Number);
  const to = new Date(Date.UTC(y!, m!, 1)).toISOString().slice(0, 10);
  return or(eq(lines.statementMonth, month), and(isNull(lines.statementMonth), gte(lines.day, from), lt(lines.day, to)));
};
