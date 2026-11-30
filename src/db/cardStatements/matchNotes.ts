/**
 * One-time backfill (2026-11-29): a receipt matched to a statement line before the check wrote "Matched to … charge …" into the
 * receipt's Activity (see `noteStatementMatch` in ./index.ts) has no such line. This writes it for the matches already there.
 *
 * Which receipts get one: a **receipt** (not a refund / fee / refunded-charge row, not a Missing receipt row, not voided) that a
 * statement line points at and whose history **never mentions that line's reference** — so a row the check made ("Missing receipt:
 * Amex charge R"), a hand match ("Matched by hand to … charge R"), a card change ("… answers a … charge (R)") and a match already
 * noted all keep exactly what they have. Running it twice writes nothing the second time.
 *
 * The time is unknown (nothing recorded when the check linked it), so the note is dated the later of the receipt's creation and
 * the line's first upload — the moment both were on file — and is placed **in time order** among the receipt's history lines
 * (the Activity list reads them in order). `updatedAt` is not moved. It is written by "<bank> check", not a person.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { cardStatementLines as lines, cardStatementImports as imports } from '../schema/cardStatements.ts';
import { cardExpenses, cardExpenseHistory } from '../schema/cardsSuppliers.ts';
import { statementMatchWords } from '../../utils/statementRows.ts';
import { issuerLabel } from '../../utils/amexStatement.ts';
import type { Db } from '../copy/plan.ts';

export type MatchNote = {
  expenseId: string; reference: string; issuer: string; holderName: string; merchant: string; cents: number;
  expenseDay: string; lineDay: string; at: Date; by: string; changes: string;
};
export type MatchNotePlan = { notes: MatchNote[]; linked: number; alreadyTold: number };

const CHUNK = 2000;
const chunks = <T,>(a: T[]) => Array.from({ length: Math.ceil(a.length / CHUNK) }, (_, i) => a.slice(i * CHUNK, (i + 1) * CHUNK));
const lock = (db: Db) => db.execute(sql`select pg_advisory_xact_lock(hashtext('card_statement_check'))`);

/** What would be written: reads only. */
export async function planMatchNotes(db: Db): Promise<MatchNotePlan> {
  const linked = await db.select({
    reference: lines.reference, issuer: lines.issuer, lineDay: lines.day, expenseId: lines.expenseId, firstAt: imports.at,
    holderName: cardExpenses.holderName, merchant: cardExpenses.merchant, cents: cardExpenses.cents, expenseDay: cardExpenses.day, createdAt: cardExpenses.createdAt
  }).from(lines)
    .innerJoin(cardExpenses, eq(cardExpenses.id, lines.expenseId))
    .leftJoin(imports, eq(imports.id, lines.firstImportId))
    .where(and(sql`${cardExpenses.voidedAt} is null`, eq(cardExpenses.statementKind, ''), sql`${cardExpenses.status} <> 'missing'`));

  const said = new Map<string, string[]>();
  for (const ids of chunks([...new Set(linked.map(l => l.expenseId!))])) {
    for (const h of await db.select({ id: cardExpenseHistory.expenseId, changes: cardExpenseHistory.changes }).from(cardExpenseHistory).where(inArray(cardExpenseHistory.expenseId, ids))) {
      (said.get(h.id) ?? said.set(h.id, []).get(h.id)!).push(h.changes);
    }
  }
  const notes: MatchNote[] = [];
  let alreadyTold = 0;
  for (const l of linked) {
    if ((said.get(l.expenseId!) ?? []).some(c => c.includes(l.reference))) { alreadyTold += 1; continue; }
    const at = new Date(Math.max(new Date(l.createdAt).getTime(), l.firstAt ? new Date(l.firstAt).getTime() : 0));
    notes.push({
      expenseId: l.expenseId!, reference: l.reference, issuer: l.issuer, holderName: l.holderName ?? '', merchant: l.merchant ?? '', cents: Number(l.cents),
      expenseDay: l.expenseDay, lineDay: l.lineDay, at, by: `${issuerLabel(l.issuer)} check`,
      changes: statementMatchWords(issuerLabel(l.issuer), l.reference, l.lineDay, l.expenseDay, 'earlier')
    });
  }
  notes.sort((a, b) => a.at.getTime() - b.at.getTime() || a.reference.localeCompare(b.reference));
  return { notes, linked: linked.length, alreadyTold };
}

/**
 * Writes the notes in one transaction under the check's lock. Each is checked again under its receipt's row lock (the line still
 * points at it, no history line mentions the reference yet), so a re-run or a statement upload at the same moment never doubles one.
 */
export async function applyMatchNotes(db: Db, plan?: MatchNotePlan): Promise<{ written: number; skipped: number }> {
  const todo = (plan ?? await planMatchNotes(db)).notes;
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    await lock(t);
    let written = 0;
    for (const n of todo) {
      await t.select({ id: cardExpenses.id }).from(cardExpenses).where(eq(cardExpenses.id, n.expenseId)).for('update');
      const [still] = await t.select({ expenseId: lines.expenseId }).from(lines).where(eq(lines.reference, n.reference));
      if (still?.expenseId !== n.expenseId) continue;
      const history = await t.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, n.expenseId)).orderBy(asc(cardExpenseHistory.position));
      if (history.some(h => h.changes.includes(n.reference))) continue;
      const before = history.findIndex(h => new Date(h.at).getTime() > n.at.getTime());
      const at = before === -1 ? history.length : before;
      const next = [...history.slice(0, at), { expenseId: n.expenseId, position: 0, at: n.at, by: n.by, action: 'matched', changes: n.changes }, ...history.slice(at)]
        .map((h, i) => ({ ...h, position: i }));
      await t.delete(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, n.expenseId));
      await t.insert(cardExpenseHistory).values(next);
      written += 1;
    }
    return { written, skipped: todo.length - written };
  });
}
