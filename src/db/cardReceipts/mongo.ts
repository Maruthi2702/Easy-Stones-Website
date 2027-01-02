/** Credit Card Receipts on MongoDB — the route's own Mongoose calls, moved here unchanged. */
import { CompanyCard, ReceiptCategory, CardExpense } from '../../models/CardReceipts.ts';
import type { Loose } from '../../types/records.ts';
import mongoose from 'mongoose';
import { limitCentsOf, needsFrozenLimit } from '../../utils/secondApprovalLimit.ts';

/**
 * The cardholder's role's second-approval limit now, as the Postgres path reads it ($150.00 when gone). The User and Role
 * models are looked up by name, not imported: importing them here would compile them a second time wherever this module is
 * loaded afresh (a test's resetModules), which Mongoose refuses.
 */
async function holderLimitCents(userId: unknown): Promise<number> {
  const User = mongoose.models.User, Role = mongoose.models.Role;
  if (!userId || !User || !Role || !mongoose.isValidObjectId(String(userId))) return limitCentsOf(null);
  const user = await User.findById(String(userId)).select('role').lean() as { role?: string } | null;
  const role = user?.role ? await Role.findOne({ name: user.role }).select('secondApprovalCents').lean() as { secondApprovalCents?: number } | null : null;
  return limitCentsOf(role?.secondApprovalCents);
}
const withFrozenLimit = async (doc: Loose): Promise<Loose> =>
  needsFrozenLimit(doc) ? { ...doc, secondLimitCents: await holderLimitCents(doc.userId) } : doc;
import { StaleExpenseError, EXPENSE_LIST_CAP, TODO_STATUSES } from './types.ts';
import type { ExpenseFilter, ExpenseHistoryEntry } from './types.ts';

const lean = <T>(q: PromiseLike<unknown>) => q as unknown as Promise<T>;
const duplicate = (error: unknown) => (error as { code?: number }).code === 11000;

/* ---- Categories ---- */

export const listCategories = () => lean<Loose[]>(ReceiptCategory.find({}).sort({ order: 1, _id: 1 }).lean());

/** Fill an EMPTY list once; a second writer's duplicates are ignored. */
export async function seedCategories(docs: Loose[]): Promise<void> {
  await ReceiptCategory.insertMany(docs, { ordered: false }).catch(() => undefined);
}

export const findCategory = (id: string) => lean<Loose | null>(ReceiptCategory.findById(id).lean());

export async function addCategory(id: string, value: Loose): Promise<Loose> {
  return (await ReceiptCategory.create({ _id: id, ...value })).toObject() as unknown as Loose;
}

export async function changeCategory(id: string, set: Loose): Promise<Loose | null> {
  const category = await ReceiptCategory.findById(id);
  if (!category) return null;
  category.set(set);
  await category.save();
  return category.toObject() as unknown as Loose;
}

export const categoryIds = async () => (await ReceiptCategory.find({}, '_id').lean()).map(c => String(c._id));

export async function reorderCategories(ids: string[]): Promise<void> {
  await ReceiptCategory.bulkWrite(ids.map((id, i) => ({ updateOne: { filter: { _id: id }, update: { $set: { order: i } } } })));
}

/** Waiting and approved receipts in a category (not voided): the ones a category change must keep valid. */
export const finishedInCategory = (name: string) => lean<Loose[]>(CardExpense.find({ category: name, status: { $in: ['waiting', 'approved'] }, voidedAt: null }).lean());
export const categoryUses = (name: string) => CardExpense.countDocuments({ category: name });

/** Move the expenses first (a stop in between leaves nothing lost), then delete the category. */
export async function deleteCategory(id: string, name: string, move: { to: string; entry: ExpenseHistoryEntry } | null): Promise<void> {
  if (move) await CardExpense.updateMany({ category: name }, { $set: { category: move.to, subcategory: '' }, $push: { history: move.entry } });
  await ReceiptCategory.deleteOne({ _id: id });
}

/* ---- Cards ---- */

export const listCards = () => lean<Loose[]>(CompanyCard.find({}).sort({ active: -1, label: 1 }).lean());
export const findCard = (id: string) => lean<Loose | null>(CompanyCard.findById(id).lean());
export const activeCardOf = (userId: string) => lean<Loose | null>(CompanyCard.findOne({ userId, active: true }).lean());
/** Every active card this person holds (one per bank), the Amex card first. */
export const activeCardsOf = (userId: string) => lean<Loose[]>(CompanyCard.find({ userId, active: true }).sort({ issuer: 1, createdAt: 1 }).lean());

/** Another active card held by this person or with this ID (`exceptId` = the card being saved). */
export const activeCardClash = (userId: string, label: string, exceptId: string | null, issuer: 'amex' | 'encore' | 'other' = 'amex') =>
  lean<Loose | null>(CompanyCard.findOne({ active: true, _id: { $ne: exceptId }, $or: [{ userId, issuer }, { label }] }).lean());

/** Any card, active or not, with this ID (`exceptId` = the card being saved): a card ID is never used twice. */
export const cardWithLabel = (label: string, exceptId: string | null) =>
  lean<Loose | null>(CompanyCard.findOne({ label, _id: { $ne: exceptId } }).sort({ active: -1 }).lean());

export async function addCard(id: string, value: Loose): Promise<Loose> {
  return (await CompanyCard.create({ _id: id, ...value })).toObject() as unknown as Loose;
}

/** Change a card; null when it is gone. */
export async function changeCard(id: string, set: Loose): Promise<Loose | null> {
  const card = await CompanyCard.findById(id);
  if (!card) return null;
  const before = card.label;
  card.set(set);
  await card.save();
  // An expense keeps its own copy of the card ID, so a renamed card carries it onto every expense it holds.
  if (card.label !== before) await CardExpense.updateMany({ cardId: String(card._id) }, { $set: { cardLabel: card.label } });
  return card.toObject() as unknown as Loose;
}

/** Delete a card nothing was ever logged on: 'missing' when it is gone, 'in_use' (with the count) when expenses name it. */
export async function deleteCard(id: string): Promise<{ deleted: true } | { deleted: false; reason: 'missing' | 'in_use'; expenses?: number }> {
  if (!(await CompanyCard.exists({ _id: id }))) return { deleted: false, reason: 'missing' };
  const expenses = await CardExpense.countDocuments({ cardId: id });
  if (expenses) return { deleted: false, reason: 'in_use', expenses };
  await CompanyCard.deleteOne({ _id: id });
  return { deleted: true };
}

/* ---- Expenses ---- */

export function listExpenses(filter: ExpenseFilter, limit = EXPENSE_LIST_CAP): Promise<Loose[]> {
  // Statement lines live in Postgres only; a statement month on MongoDB would silently list everything.
  if (filter.kind === 'statement' || (filter.kind === 'waiting' && filter.statement)) return Promise.reject(new Error('Statements need Credit Card Receipts on Postgres.'));
  const where: Record<string, unknown> = filter.kind === 'waiting'
    ? { status: 'waiting', voidedAt: null }
    : filter.kind === 'todo'
      ? { userId: filter.userId, voidedAt: null, $or: [{ status: { $in: [...TODO_STATUSES] } }, { chargeChange: { $ne: null } }] }
      : { ...(filter.kind === 'month' ? { month: filter.month } : filter.kind === 'range' ? { date: { $gte: filter.from, $lte: filter.to } } : {}), ...(filter.userId ? { userId: filter.userId } : {}), ...(filter.userIds ? { userId: { $in: [...filter.userIds] } } : {}) };
  // `_id` last: two receipts of one day and moment keep a fixed order (it was arbitrary).
  return lean<Loose[]>(CardExpense.find(where).sort({ date: -1, createdAt: -1, _id: -1 }).limit(limit).lean());
}

export const findExpense = (id: string) => lean<Loose | null>(CardExpense.findById(id).lean());

/** The expense a saved receipt file belongs to (its `receiptUrl`, or one of its `moreReceipts`), newest first, or null. */
export const findExpenseByReceipt = (receiptUrl: string) =>
  lean<Loose | null>(CardExpense.findOne({ $or: [{ receiptUrl }, { 'moreReceipts.url': receiptUrl }] }).sort({ createdAt: -1 }).lean());
/** Every expense holding this file (its `receiptUrl` or one of its `moreReceipts`), newest first, at most 50. */
export const expensesByReceipt = (receiptUrl: string) =>
  lean<Loose[]>(CardExpense.find({ $or: [{ receiptUrl }, { 'moreReceipts.url': receiptUrl }] }).sort({ createdAt: -1 }).limit(50).lean());

/** Live (not voided) expenses with a file of this fingerprint (any of their files), newest first: the same photo twice. */
export const expensesWithReceiptHash = (hash: string) =>
  hash ? lean<Loose[]>(CardExpense.find({ $or: [{ receiptHash: hash }, { 'moreReceipts.hash': hash }], voidedAt: null }).sort({ createdAt: -1 }).limit(10).lean()) : Promise.resolve([] as Loose[]);

/** The caller's live (not voided) expenses on that day for that amount: a possible repeat. */
export const sameDayAmount = (userId: string, date: string, cents: number) =>
  lean<Loose[]>(CardExpense.find({ userId, date, cents, voidedAt: null }).lean());

/** A person's finished receipts' merchant, category and day, newest first (the usual-category suggestion). */
export async function usualCategoryRows(userId: string, limit = 5000): Promise<{ merchant: string; category: string; subcategory: string; day: string }[]> {
  const rows = await lean<Loose[]>(CardExpense.find({ userId, voidedAt: null, status: { $in: ['waiting', 'approved'] }, category: { $nin: ['', null] } }).sort({ date: -1 }).limit(limit).lean());
  return rows.map((r) => ({ merchant: String(r.merchant ?? ''), category: String(r.category ?? ''), subcategory: String(r.subcategory ?? ''), day: String(r.date ?? '') }));
}

/** Add one expense; null when that id is already taken (a repeat of the same save). */
export async function addExpense(id: string, fullDoc: Loose): Promise<Loose | null> {
  const { repeatCheck: _repeatCheck, ...doc } = fullDoc; // the duplicate check under a lock is the Postgres path's
  try {
    return (await CardExpense.create(await withFrozenLimit({ _id: id, ...doc }))).toObject() as unknown as Loose;
  } catch (error) {
    if (duplicate(error)) return null;
    throw error;
  }
}

/** Change an expense and keep the line in its history; null if it is gone. */
export async function changeExpense(id: string, set: Loose, fullEntry: ExpenseHistoryEntry): Promise<Loose | null> {
  const { expectedUpdatedAt, keepsMatch: _keepsMatch, refusesLinked: _refusesLinked, ...entry } = fullEntry;
  const expense = await CardExpense.findById(id);
  if (!expense) return null;
  // Best effort on MongoDB (read then save, no row lock); the Postgres path is the atomic one.
  if (expectedUpdatedAt != null && new Date(expectedUpdatedAt).getTime() !== new Date(expense.updatedAt as unknown as Date).getTime()) throw new StaleExpenseError();
  const { secondLimitCents: _ignored, ...change } = set; // a saved limit never changes
  expense.set(change);
  const after = expense.toObject() as unknown as Loose;
  if (needsFrozenLimit(after)) expense.set({ secondLimitCents: await holderLimitCents(after.userId) });
  expense.history.push(entry);
  await expense.save();
  return expense.toObject() as unknown as Loose;
}

/** Delete an expense for good, after saving its whole record (MongoDB's copy of card_expense_deletions). Null if it is gone. */
export async function deleteExpense(id: string, by: string, reason: string): Promise<Loose | null> {
  const expense = await CardExpense.findById(id);
  if (!expense) return null;
  const doc = expense.toObject() as unknown as Loose;
  await CardExpense.db.collection('cardexpensedeletions').insertOne({ expenseId: String(id), expense: doc, deletedBy: by, reason, deletedAt: new Date() });
  await CardExpense.deleteOne({ _id: expense._id });
  return doc;
}
