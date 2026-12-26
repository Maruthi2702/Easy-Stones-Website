/**
 * Credit Card Receipts on Postgres, answering in MongoDB's shape (cardDocs.ts). A save builds
 * the record as MongoDB would hold it, then makes its rows with the copy's own builders
 * (companyCardRowOf, receiptCategoryRowOf, cardExpenseRowsOf), so it writes what a re-copy
 * of MongoDB would.
 */
import { and, asc, desc, eq, gte, inArray, lte, isNull, ne, or, sql } from 'drizzle-orm';
import type { Db } from '../copy/plan.ts';
import { companyCards, receiptCategories, cardExpenses, cardExpenseHistory, cardExpenseDeletions } from '../schema/cardsSuppliers.ts';
import { locations, users, roles } from '../schema/reference.ts';
import { customers } from '../schema/customers.ts';
import { cardStatementLines } from '../schema/cardStatements.ts';
import { inStatementMonth } from '../cardStatements/monthWhere.ts';
import { missingFromFor } from '../../utils/amexStatement.ts';
import { isNoStatement, type StatementScope } from '../../utils/statementScope.ts';
import { companyCardRowOf, receiptCategoryRowOf, cardExpenseRowsOf } from '../copy/cardsSuppliersRows.ts';
import { referenceIndexOf } from '../customers/writes/coreSupport.postgres.ts';
import { cardDoc, categoryDoc, expenseDoc } from './cardDocs.ts';
import type { Loose } from '../../types/records.ts';
import { StaleExpenseError, MatchedExpenseError, RepeatExpenseError, EXPENSE_LIST_CAP, TODO_STATUSES, isChargePlaceholder } from './types.ts';
import type { ExpenseFilter, ExpenseHistoryEntry } from './types.ts';
import type { WaitingScope } from '../../utils/receiptApproval.ts';
import { limitCentsOf, needsFrozenLimit } from '../../utils/secondApprovalLimit.ts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Conn = Db | Tx;
const q = (c: Conn) => c as Db;
const lower = (id: string) => String(id).toLowerCase();

/* ---- Categories ---- */

export async function listCategories(db: Db): Promise<Loose[]> {
  return (await db.select().from(receiptCategories).orderBy(asc(receiptCategories.order), asc(receiptCategories.id))).map(categoryDoc);
}

export async function seedCategories(db: Db, docs: Loose[]): Promise<void> {
  const now = new Date();
  const rows = docs.map(d => receiptCategoryRowOf({ createdAt: now, updatedAt: now, ...d }, [])!);
  if (rows.length) await db.insert(receiptCategories).values(rows).onConflictDoNothing();
}

export async function findCategory(db: Db, id: string): Promise<Loose | null> {
  const [row] = await db.select().from(receiptCategories).where(eq(receiptCategories.id, lower(id)));
  return row ? categoryDoc(row) : null;
}

export async function addCategory(db: Db, id: string, value: Loose): Promise<Loose> {
  const now = new Date();
  const row = receiptCategoryRowOf({ _id: id, order: 0, active: true, ...value, createdAt: now, updatedAt: now }, []);
  if (!row) throw new Error('That category can’t be stored.');
  await db.insert(receiptCategories).values(row);
  return (await findCategory(db, row.id))!;
}

export async function changeCategory(db: Db, id: string, set: Loose): Promise<Loose | null> {
  return db.transaction(async tx => {
    const [found] = await tx.select().from(receiptCategories).where(eq(receiptCategories.id, lower(id))).for('update');
    if (!found) return null;
    const row = receiptCategoryRowOf({ ...categoryDoc(found), ...set, updatedAt: new Date() }, []);
    if (!row) throw new Error('That category can’t be stored.');
    const { id: _id, createdAt: _created, ...columns } = row;
    await tx.update(receiptCategories).set(columns).where(eq(receiptCategories.id, found.id));
    return (await findCategory(tx as unknown as Db, found.id))!;
  });
}

export async function categoryIds(db: Db): Promise<string[]> {
  return (await db.select({ id: receiptCategories.id }).from(receiptCategories)).map(r => r.id);
}

export async function reorderCategories(db: Db, ids: string[]): Promise<void> {
  await db.transaction(async tx => {
    const now = new Date();
    for (const [i, id] of ids.entries()) await tx.update(receiptCategories).set({ order: i, updatedAt: now }).where(eq(receiptCategories.id, lower(id)));
  });
}

export async function categoryUses(db: Db, name: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(cardExpenses).where(eq(cardExpenses.category, name));
  return row?.n ?? 0;
}

export async function deleteCategory(db: Db, id: string, name: string, move: { to: string; entry: ExpenseHistoryEntry } | null): Promise<void> {
  await db.transaction(async tx => {
    if (move) {
      const moved = await tx.select({ id: cardExpenses.id }).from(cardExpenses).where(eq(cardExpenses.category, name)).for('update');
      if (moved.length) {
        const ids = moved.map(m => m.id);
        const counts = await tx.select({ id: cardExpenseHistory.expenseId, n: sql<number>`count(*)::int` }).from(cardExpenseHistory)
          .where(inArray(cardExpenseHistory.expenseId, ids)).groupBy(cardExpenseHistory.expenseId);
        const next = new Map(counts.map(c => [c.id, c.n]));
        await tx.update(cardExpenses).set({ category: move.to, subcategory: '', updatedAt: new Date() }).where(inArray(cardExpenses.id, ids));
        await tx.insert(cardExpenseHistory).values(ids.map(expenseId => ({
          expenseId, position: next.get(expenseId) ?? 0, at: move.entry.at, by: move.entry.by, action: move.entry.action, changes: move.entry.changes ?? ''
        })));
      }
    }
    await tx.delete(receiptCategories).where(eq(receiptCategories.id, lower(id)));
  });
}

/* ---- Cards ---- */

export async function listCards(db: Db): Promise<Loose[]> {
  return (await db.select().from(companyCards)
    .orderBy(desc(companyCards.active), sql`${companyCards.label} collate "C"`, asc(companyCards.id))).map(cardDoc);
}

export async function findCard(db: Db, id: string): Promise<Loose | null> {
  const [row] = await db.select().from(companyCards).where(eq(companyCards.id, lower(id)));
  return row ? cardDoc(row) : null;
}

export async function activeCardOf(db: Db, userId: string): Promise<Loose | null> {
  // A person may hold one card per bank: the Amex card first, so a receipt uploaded with no choice behaves as before.
  const [row] = await db.select().from(companyCards).where(and(eq(companyCards.userId, lower(userId)), eq(companyCards.active, true)))
    .orderBy(asc(companyCards.issuer), asc(companyCards.createdAt), asc(companyCards.id));
  return row ? cardDoc(row) : null;
}

export async function activeCardsOf(db: Db, userId: string): Promise<Loose[]> {
  const rows = await db.select().from(companyCards).where(and(eq(companyCards.userId, lower(userId)), eq(companyCards.active, true)))
    .orderBy(asc(companyCards.issuer), asc(companyCards.createdAt), asc(companyCards.id));
  return rows.map(cardDoc);
}

export async function activeCardClash(db: Db, userId: string, label: string, exceptId: string | null, issuer: string = 'amex'): Promise<Loose | null> {
  // One active card per person per bank (2026-11-21), and an active card ID is never used twice.
  const [row] = await db.select().from(companyCards).where(and(
    eq(companyCards.active, true), exceptId ? ne(companyCards.id, lower(exceptId)) : undefined,
    or(and(eq(companyCards.userId, lower(userId)), eq(companyCards.issuer, issuer)), eq(companyCards.label, label))));
  return row ? cardDoc(row) : null;
}

/** Any card, active or not, with this ID (`exceptId` = the card being saved): a card ID is never used twice. */
export async function cardWithLabel(db: Db, label: string, exceptId: string | null): Promise<Loose | null> {
  const [row] = await db.select().from(companyCards).where(and(eq(companyCards.label, label), exceptId ? ne(companyCards.id, lower(exceptId)) : undefined)).orderBy(desc(companyCards.active));
  return row ? cardDoc(row) : null;
}

export async function addCard(db: Db, id: string, value: Loose): Promise<Loose> {
  return db.transaction(async tx => {
    const now = new Date();
    const row = companyCardRowOf({ _id: id, issuer: 'amex', active: true, ...value, createdAt: now, updatedAt: now }, await referenceIndexOf(tx as unknown as Db), []);
    if (!row) throw new Error('That card can’t be stored: the cardholder is not in Postgres yet.');
    await tx.insert(companyCards).values(row);
    return (await findCard(tx as unknown as Db, row.id))!;
  });
}

export async function changeCard(db: Db, id: string, set: Loose): Promise<Loose | null> {
  return db.transaction(async tx => {
    const [found] = await tx.select().from(companyCards).where(eq(companyCards.id, lower(id))).for('update');
    if (!found) return null;
    const row = companyCardRowOf({ ...cardDoc(found), ...set, updatedAt: new Date() }, await referenceIndexOf(tx as unknown as Db), []);
    if (!row) throw new Error('That card can’t be stored: the cardholder is not in Postgres yet.');
    const { id: _id, createdAt: _created, ...columns } = row;
    await tx.update(companyCards).set(columns).where(eq(companyCards.id, found.id));
    // An expense keeps its own copy of the card ID, so a renamed card carries it onto every expense it holds.
    if (columns.label !== found.label) await tx.update(cardExpenses).set({ cardLabel: columns.label }).where(eq(cardExpenses.cardId, found.id));
    return (await findCard(tx as unknown as Db, found.id))!;
  });
}

/**
 * Delete a card nothing was ever logged on ('in_use' with the count when expenses name it, voided and Missing rows included).
 * Statement lines that pointed at it go back to "no card set up" — the next check or upload matches them again.
 */
export async function deleteCard(db: Db, id: string): Promise<{ deleted: true } | { deleted: false; reason: 'missing' | 'in_use'; expenses?: number }> {
  return db.transaction(async tx => {
    const [found] = await tx.select().from(companyCards).where(eq(companyCards.id, lower(id))).for('update');
    if (!found) return { deleted: false as const, reason: 'missing' as const };
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(cardExpenses).where(eq(cardExpenses.cardId, found.id));
    if (n) return { deleted: false as const, reason: 'in_use' as const, expenses: n };
    await tx.update(cardStatementLines).set({ cardId: null }).where(eq(cardStatementLines.cardId, found.id));
    await tx.delete(companyCards).where(eq(companyCards.id, found.id));
    return { deleted: true as const };
  });
}

/* ---- Expenses ---- */

const selectExpenses = (c: Conn) => q(c).select({ e: cardExpenses, locationName: sql<string | null>`coalesce(${locations.name}, nullif(${companyCards.location}, ''))` })
  .from(cardExpenses).leftJoin(locations, eq(locations.id, cardExpenses.locationId))
  .leftJoin(companyCards, eq(companyCards.id, cardExpenses.cardId));

async function withHistory(c: Conn, rows: { e: typeof cardExpenses.$inferSelect; locationName: string | null }[]): Promise<Loose[]> {
  if (!rows.length) return [];
  const lines = await q(c).select().from(cardExpenseHistory).where(inArray(cardExpenseHistory.expenseId, rows.map(r => r.e.id)));
  // Grouped once by receipt (2026-12-18): a filter per row made a long list quadratic (10,000 receipts took 6 s, almost all of it here).
  const byExpense = new Map<string, typeof lines>();
  for (const l of lines) { const got = byExpense.get(l.expenseId); if (got) got.push(l); else byExpense.set(l.expenseId, [l]); }
  return rows.map(r => expenseDoc(r.e, r.locationName, byExpense.get(r.e.id) ?? []));
}

/**
 * The receipts a bank's statement month answers (a statement line points at them), or with 'none' the bank's receipts from its start
 * day that no line answers (src/utils/statementScope.ts). A card with no bank known is Amex's, the original card.
 */
const onStatement = (s: StatementScope) => {
  const answered = sql`exists (select 1 from ${cardStatementLines} where ${cardStatementLines.expenseId} = ${cardExpenses.id}${isNoStatement(s) ? sql`` : sql` and ${s.issuer ? sql`${cardStatementLines.issuer} = ${s.issuer} and ` : sql``}${inStatementMonth(s.month)}`})`;
  if (!isNoStatement(s)) return answered;
  // Not on a statement yet: each bank from its own start day; with no bank picked, both banks' receipts.
  const ofBank = (bank: 'amex' | 'encore') => and(sql`coalesce(${companyCards.issuer}, 'amex') = ${bank}`, gte(cardExpenses.day, missingFromFor(bank)));
  return and(sql`not ${answered}`, isNull(cardExpenses.voidedAt), s.issuer ? ofBank(s.issuer) : or(ofBank('amex'), ofBank('encore')));
};

/** The rows a filter picks (what listExpenses and countExpenses share). */
/** The rows a Waiting for me read can skip for this viewer (receiptApproval.ts's waitingScopeOf): only ever rows they could not be asked about. */
const waitingScopeWhere = (scope: WaitingScope | undefined) =>
  !scope || scope.kind === 'all' ? undefined
    : scope.kind === 'none' ? sql`false`
      : or(
        sql`${cardExpenses.ask}->>'to' = ${scope.askedTo}`,
        // The receipt's branch as the list reads it (selectExpenses: its own location, else its card's), as a sub-select so it holds
        // whichever joins the read has.
        scope.branches.length
          ? sql`lower(btrim(coalesce((select ${locations.name} from ${locations} where ${locations.id} = ${cardExpenses.locationId}), nullif((select ${companyCards.location} from ${companyCards} where ${companyCards.id} = ${cardExpenses.cardId}), ''), ''))) in (${sql.join(scope.branches.map((b) => sql`${b}`), sql`, `)})`
          : undefined
      );

function whereOf(filter: ExpenseFilter) {
  return filter.kind === 'waiting'
    ? and(eq(cardExpenses.status, 'waiting'), isNull(cardExpenses.voidedAt), waitingScopeWhere(filter.scope), filter.statement ? onStatement(filter.statement) : undefined)
    : filter.kind === 'todo'
      ? and(eq(cardExpenses.userId, lower(filter.userId)), isNull(cardExpenses.voidedAt),
        // A receipt whose charge changed in a later upload waits for its holder's decision whatever its status (2026-12-17).
        or(inArray(cardExpenses.status, [...TODO_STATUSES]), sql`(${cardExpenses.chargeChange} is not null and ${cardExpenses.chargeChange} <> 'null'::jsonb)`))
      : and(filter.kind === 'month' ? eq(cardExpenses.month, filter.month) : filter.kind === 'statement' ? onStatement(filter.statement) : filter.kind === 'range' ? and(gte(cardExpenses.day, filter.from), lte(cardExpenses.day, filter.to)) : undefined, filter.userId ? eq(cardExpenses.userId, lower(filter.userId)) : undefined,
        filter.userIds ? (filter.userIds.length ? inArray(cardExpenses.userId, filter.userIds.map(lower)) : sql`false`) : undefined);
}

export async function listExpenses(db: Db, filter: ExpenseFilter, limit = EXPENSE_LIST_CAP): Promise<Loose[]> {
  const rows = await selectExpenses(db).where(whereOf(filter)).orderBy(desc(cardExpenses.day), desc(cardExpenses.createdAt), desc(cardExpenses.id)).limit(limit);
  return withHistory(db, rows);
}

/** How many receipts a filter picks, counted by the database: no rows, no history (the statement months only need a number). */
export async function countExpenses(db: Db, filter: ExpenseFilter): Promise<number> {
  const [row] = await q(db).select({ n: sql<number>`count(*)::int` }).from(cardExpenses).leftJoin(companyCards, eq(companyCards.id, cardExpenses.cardId)).where(whereOf(filter));
  return Number(row?.n ?? 0);
}

/** Waiting and approved receipts in a category (not voided): the ones a category change must keep valid. */
export async function finishedInCategory(db: Db, name: string): Promise<Loose[]> {
  return withHistory(db, await selectExpenses(db).where(and(eq(cardExpenses.category, name), inArray(cardExpenses.status, ['waiting', 'approved']), isNull(cardExpenses.voidedAt))));
}

export async function findExpense(db: Db, id: string): Promise<Loose | null> {
  return (await withHistory(db, await selectExpenses(db).where(eq(cardExpenses.id, lower(id)))))[0] ?? null;
}

export async function expensesByReceipt(db: Db, receiptUrl: string): Promise<Loose[]> {
  return withHistory(db, await selectExpenses(db).where(or(eq(cardExpenses.receiptUrl, receiptUrl), sql`${cardExpenses.moreReceipts} @> ${JSON.stringify([{ url: receiptUrl }])}::jsonb`))
    .orderBy(desc(cardExpenses.createdAt)).limit(50));
}

export async function findExpenseByReceipt(db: Db, receiptUrl: string): Promise<Loose | null> {
  const rows = await selectExpenses(db).where(or(eq(cardExpenses.receiptUrl, receiptUrl), sql`${cardExpenses.moreReceipts} @> ${JSON.stringify([{ url: receiptUrl }])}::jsonb`))
    .orderBy(desc(cardExpenses.createdAt)).limit(1);
  return (await withHistory(db, rows))[0] ?? null;
}

/** Live (not voided) expenses with a file of this fingerprint (any of their files), newest first: the same photo twice. */
export async function expensesWithReceiptHash(db: Db, hash: string): Promise<Loose[]> {
  if (!hash) return [];
  return withHistory(db, await selectExpenses(db).where(and(
    or(eq(cardExpenses.receiptHash, hash), sql`${cardExpenses.moreReceipts} @> ${JSON.stringify([{ hash }])}::jsonb`), isNull(cardExpenses.voidedAt)))
    .orderBy(desc(cardExpenses.createdAt)).limit(10));
}

export async function sameDayAmount(db: Db, userId: string, date: string, cents: number): Promise<Loose[]> {
  return withHistory(db, await selectExpenses(db).where(and(
    eq(cardExpenses.userId, lower(userId)), eq(cardExpenses.day, date), eq(cardExpenses.cents, cents), isNull(cardExpenses.voidedAt))));
}

/**
 * What a person filed their earlier receipts under, for each merchant's usual category (src/utils/merchantCategory.ts): their own
 * finished (waiting or approved), unvoided receipts that have a category, newest first. Only the four columns, no history.
 */
export async function usualCategoryRows(db: Db, userId: string, limit = 5000): Promise<{ merchant: string; category: string; subcategory: string; day: string }[]> {
  const rows = await q(db).select({ merchant: cardExpenses.merchant, category: cardExpenses.category, subcategory: cardExpenses.subcategory, day: cardExpenses.day }).from(cardExpenses)
    .where(and(eq(cardExpenses.userId, lower(userId)), isNull(cardExpenses.voidedAt), inArray(cardExpenses.status, ['waiting', 'approved']), sql`${cardExpenses.category} is not null and ${cardExpenses.category} <> ''`))
    .orderBy(desc(cardExpenses.day), desc(cardExpenses.createdAt)).limit(limit);
  return rows.map((r) => ({ merchant: r.merchant, category: r.category ?? '', subcategory: r.subcategory, day: r.day }));
}

/** Rows for an expense as MongoDB would hold it; a card, category or customer that doesn't exist keeps no link. */
async function rowsFor(tx: Conn, doc: Loose) {
  const ref = await referenceIndexOf(q(tx));
  const hex = (v: unknown) => (typeof v === 'string' && /^[0-9a-f]{24}$/i.test(v) ? v.toLowerCase() : null);
  const [cardId, customerId] = [hex(doc.cardId), hex(doc.customerId)];
  const [cards, cats, custs] = await Promise.all([
    cardId ? q(tx).select({ id: companyCards.id }).from(companyCards).where(eq(companyCards.id, cardId)) : [],
    doc.category ? q(tx).select({ name: receiptCategories.name }).from(receiptCategories).where(eq(receiptCategories.name, String(doc.category))) : [],
    customerId ? q(tx).select({ id: customers.id }).from(customers).where(eq(customers.id, customerId)) : []
  ]);
  const built = cardExpenseRowsOf(doc, ref, {
    cardIds: new Set(cards.map(c => c.id)), categoryNames: new Set(cats.map(c => c.name)), customerIds: new Set(custs.map(c => c.id))
  }, []);
  if (!built) throw new Error('That receipt can’t be stored: it has no day, amount or status.');
  return built;
}

/** The cardholder's role's second-approval limit now ($150.00 when the person or their role is gone). */
async function holderLimitCents(tx: Tx, userId: unknown): Promise<number> {
  if (!userId) return limitCentsOf(null);
  const [row] = await tx.select({ cents: roles.secondApprovalCents }).from(users)
    .innerJoin(roles, eq(roles.name, users.role)).where(eq(users.id, lower(String(userId))));
  return limitCentsOf(row?.cents);
}
/** The receipt as it will be stored, with its limit saved the first time it waits for approval (src/utils/secondApprovalLimit.ts). */
async function withFrozenLimit(tx: Tx, doc: Loose): Promise<Loose> {
  return needsFrozenLimit(doc) ? { ...doc, secondLimitCents: await holderLimitCents(tx, doc.userId) } : doc;
}

export async function addExpense(db: Db, id: string, value: Loose): Promise<Loose | null> {
  return db.transaction(async tx => {
    const [taken] = await tx.select({ id: cardExpenses.id }).from(cardExpenses).where(eq(cardExpenses.id, lower(id)));
    if (taken) return null;
    const { history = [], repeatCheck, ...rest } = value;
    if (repeatCheck && rest.userId && rest.date && rest.cents != null) {
      // One save at a time per holder / day / amount, so two requests can't both pass the duplicate warning.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`card-expense|${String(rest.userId).toLowerCase()}|${rest.date}|${rest.cents}`}))`);
      const same = (await sameDayAmount(tx as unknown as Db, String(rest.userId), String(rest.date), Number(rest.cents))).filter(e => !isChargePlaceholder(e));
      if (same.length) throw new RepeatExpenseError(same[0]!);
    }
    const now = new Date();
    const built = await rowsFor(tx, await withFrozenLimit(tx, { _id: lower(id), voidedAt: null, ...rest, history, createdAt: now, updatedAt: now }));
    await tx.insert(cardExpenses).values(built.expense);
    if (built.history.length) await tx.insert(cardExpenseHistory).values(built.history);
    return (await findExpense(tx as unknown as Db, built.expense.id))!;
  });
}

export async function changeExpense(db: Db, id: string, set: Loose, fullEntry: ExpenseHistoryEntry): Promise<Loose | null> {
  const { expectedUpdatedAt, keepsMatch, refusesLinked, ...entry } = fullEntry;
  return db.transaction(async tx => {
    const [found] = await tx.select().from(cardExpenses).where(eq(cardExpenses.id, lower(id))).for('update');
    if (!found) return null;
    // Checked under the row lock: a competing approve / edit / void that committed first has moved updatedAt.
    if (expectedUpdatedAt != null && new Date(expectedUpdatedAt).getTime() !== new Date(found.updatedAt).getTime()) throw new StaleExpenseError();
    const existing = (await findExpense(tx as unknown as Db, found.id))!;
    // The statement-match guards, under the row lock (review 2026-12-12, R1): a match committed after the route's own look has
    // changed neither updatedAt nor anything the route read, so what it may no longer do is decided here, on what is stored now.
    const movesMatchedField = (set.cents !== undefined && set.cents !== existing.cents) || (set.date !== undefined && set.date !== existing.date)
      || (set.cardId !== undefined && String(set.cardId) !== String(existing.cardId));
    if ((keepsMatch && movesMatchedField) || refusesLinked) {
      const [linked] = await tx.select({ reference: cardStatementLines.reference }).from(cardStatementLines).where(eq(cardStatementLines.expenseId, found.id));
      if (linked) {
        if (refusesLinked === 'unlessMissing' && !(keepsMatch && movesMatchedField) && existing.status === 'missing') { /* a Missing receipt row may be removed */ }
        else throw new MatchedExpenseError();
      }
    }
    // A saved limit never changes: `set` can't replace it (only the first send saves one).
    const { secondLimitCents: _ignored, ...change } = set;
    const built = await rowsFor(tx, await withFrozenLimit(tx, { ...existing, ...change, history: [...(existing.history as Loose[]), entry], updatedAt: new Date() }));
    const { id: _id, createdAt: _created, ...columns } = built.expense;
    await tx.update(cardExpenses).set(columns).where(eq(cardExpenses.id, found.id));
    await tx.delete(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, found.id));
    if (built.history.length) await tx.insert(cardExpenseHistory).values(built.history);
    return (await findExpense(tx as unknown as Db, found.id))!;
  });
}

/**
 * Put a deleted receipt back as `card_expense_deletions` kept it (2026-11-24: a cleanup deleted rows it shouldn't have).
 * The stored copy is JSON, so its dates are read back as dates; a "restored" line is added to its history and its
 * deletion record is removed (so a later delete can save it again). Null when an expense with that id is already there.
 */
export async function restoreExpenseDoc(db: Db, stored: Loose, note: string, by: string): Promise<Loose | null> {
  return db.transaction(async tx => {
    const id = lower(String(stored._id));
    const [taken] = await tx.select({ id: cardExpenses.id }).from(cardExpenses).where(eq(cardExpenses.id, id));
    if (taken) return null;
    const at = (v: unknown) => (typeof v === 'string' || v instanceof Date ? new Date(v as string) : v);
    const obj = (v: unknown) => (v && typeof v === 'object' ? { ...(v as Loose), at: at((v as Loose).at) } : v);
    const history: Loose[] = ((stored.history as Loose[] | undefined) ?? []).map(h => ({ ...h, at: at(h.at) }));
    history.push({ at: new Date(), by, action: 'restored', changes: note });
    const doc = {
      ...stored, createdAt: at(stored.createdAt), updatedAt: new Date(), voidedAt: at(stored.voidedAt) ?? null,
      approval: obj(stored.approval), sentBack: obj(stored.sentBack), history
    };
    const built = await rowsFor(tx, doc);
    await tx.insert(cardExpenses).values(built.expense);
    if (built.history.length) await tx.insert(cardExpenseHistory).values(built.history);
    await tx.delete(cardExpenseDeletions).where(eq(cardExpenseDeletions.expenseId, id));
    return (await findExpense(tx as unknown as Db, id))!;
  });
}

/** Delete an expense for good: its whole record is saved to card_expense_deletions first, in the same transaction. Null if it is gone. */
export async function deleteExpense(db: Db, id: string, by: string, reason: string): Promise<Loose | null> {
  return db.transaction(async tx => {
    const [found] = await tx.select({ id: cardExpenses.id }).from(cardExpenses).where(eq(cardExpenses.id, lower(id))).for('update');
    if (!found) return null;
    const existing = (await findExpense(tx as unknown as Db, found.id))!;
    // A receipt a statement line answers can't be deleted (a Missing receipt row can). Checked under the row lock, so a match
    // committed after the route looked still stops it, instead of leaving the line pointing at a deleted id (review 2026-12-12, R1).
    if (existing.status !== 'missing') {
      const [linked] = await tx.select({ reference: cardStatementLines.reference }).from(cardStatementLines).where(eq(cardStatementLines.expenseId, found.id));
      if (linked) throw new MatchedExpenseError('This is a charge on a bank statement, so it can’t be deleted. Add the receipt, or say why it’s lost.');
    }
    await tx.insert(cardExpenseDeletions).values({ expenseId: found.id, expense: JSON.parse(JSON.stringify(existing)), deletedBy: by, reason });
    await tx.delete(cardExpenses).where(eq(cardExpenses.id, found.id)); // its history lines go with it (cascade)
    return existing;
  });
}
