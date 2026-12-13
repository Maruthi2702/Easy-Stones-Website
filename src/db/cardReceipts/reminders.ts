/**
 * Card receipt reminders' reads and the one write (src/utils/receiptReminders.ts), on whichever database the
 * area is on (`DB_CARD_RECEIPTS`, like ./index.ts). `markReminded` records a reminder on the receipt and adds one
 * history line **without moving `updatedAt`**, so an approver who has the receipt open is never told it changed.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import mongoose from 'mongoose';
import { appDb, areaOn } from '../appDb.ts';
import type { Db } from '../copy/plan.ts';
import { cardExpenses, cardExpenseHistory, companyCards, receiptDigestStamps } from '../schema/cardsSuppliers.ts';
import { locations } from '../schema/reference.ts';
import { CardExpense } from '../../models/CardReceipts.ts';
import { expenseDoc } from './cardDocs.ts';
import { listCards } from './index.ts';
import type { Loose } from '../../types/records.ts';

/** A history line a reminder leaves: `{by} {action}: {changes}`. */
export type ReminderHistoryEntry = { at: Date; by: string; action: string; changes: string };
/**
 * Write only while `reminders[key]` is unset (no `value`), or isn't `value` — so two runs or two clicks can't
 * both send. Answers false when the guard stopped it.
 */
export type ReminderGuard = { key: string; value?: string; /** Write only while `reminders[key]` is exactly this (taking back a stamp this run set, review 2026-12-12, R6). */ equals?: string };

const onPostgres = () => areaOn('card_receipts') === 'postgres';
const hexIds = (ids: readonly string[]) => [...new Set(ids.map((i) => String(i).toLowerCase()).filter((i) => /^[0-9a-f]{24}$/.test(i)))];
const KEY = /^[A-Za-z][A-Za-z0-9]{0,40}$/;

/* ---- Postgres ---- */

const selectExpenses = (db: Db) => db.select({ e: cardExpenses, locationName: sql<string | null>`coalesce(${locations.name}, nullif(${companyCards.location}, ''))` })
  .from(cardExpenses).leftJoin(locations, eq(locations.id, cardExpenses.locationId))
  .leftJoin(companyCards, eq(companyCards.id, cardExpenses.cardId));

export async function pgListMissing(db: Db): Promise<Loose[]> {
  const rows = await selectExpenses(db).where(and(eq(cardExpenses.status, 'missing'), isNull(cardExpenses.voidedAt), sql`${cardExpenses.userId} is not null`));
  return rows.map((r) => expenseDoc(r.e, r.locationName, []));
}

/** The statuses a digest reminds about: a charge with no receipt, a receipt sent back, and one waiting for approval. */
export const OPEN_STATUSES = ['missing', 'sent_back', 'waiting'] as const;

/**
 * Every open receipt a digest may mention (not voided, with a cardholder). A waiting receipt carries its history, because the
 * day it was last sent for approval is only written there; the others don't need it.
 */
export async function pgListOpen(db: Db): Promise<Loose[]> {
  const rows = await selectExpenses(db).where(and(inArray(cardExpenses.status, [...OPEN_STATUSES]), isNull(cardExpenses.voidedAt), sql`${cardExpenses.userId} is not null`));
  const waiting = rows.filter((r) => r.e.status === 'waiting').map((r) => r.e.id);
  const history = new Map<string, (typeof cardExpenseHistory.$inferSelect)[]>();
  for (let i = 0; i < waiting.length; i += 1000) {
    const lines = await db.select().from(cardExpenseHistory).where(inArray(cardExpenseHistory.expenseId, waiting.slice(i, i + 1000)));
    for (const h of lines) history.set(h.expenseId, [...(history.get(h.expenseId) ?? []), h]);
  }
  return rows.map((r) => expenseDoc(r.e, r.locationName, history.get(r.e.id) ?? []));
}

export async function pgListByIds(db: Db, ids: readonly string[]): Promise<Loose[]> {
  const list = hexIds(ids);
  if (!list.length) return [];
  const rows = await selectExpenses(db).where(inArray(cardExpenses.id, list));
  return rows.map((r) => expenseDoc(r.e, r.locationName, []));
}

export async function pgMarkReminded(db: Db, id: string, patch: Record<string, string>, entry: ReminderHistoryEntry, guard?: ReminderGuard): Promise<boolean> {
  if (guard && !KEY.test(guard.key)) throw new Error('Bad reminder key.');
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const guardSql = !guard ? undefined
      : guard.equals != null ? sql`(${cardExpenses.reminders} ->> ${guard.key}) = ${guard.equals}`
      : guard.value == null ? sql`${cardExpenses.reminders} ->> ${guard.key} is null`
        : sql`(${cardExpenses.reminders} ->> ${guard.key}) is distinct from ${guard.value}`;
    // The row first (it takes the row lock, so an edit running now finishes before the history line goes in).
    const changed = await t.update(cardExpenses)
      .set({ reminders: sql`coalesce(${cardExpenses.reminders}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb` })
      .where(and(eq(cardExpenses.id, id.toLowerCase()), guardSql))
      .returning({ id: cardExpenses.id });
    if (!changed.length) return false;
    const [last] = await t.select({ n: sql<number>`coalesce(max(${cardExpenseHistory.position}), -1)::int` }).from(cardExpenseHistory)
      .where(eq(cardExpenseHistory.expenseId, id.toLowerCase()));
    await t.insert(cardExpenseHistory).values({
      expenseId: id.toLowerCase(), position: (last?.n ?? -1) + 1, at: entry.at, by: entry.by, action: entry.action, changes: entry.changes
    });
    return true;
  });
}

/* ---- MongoDB ---- */

const mongoListMissing = async () =>
  (await CardExpense.find({ status: 'missing', voidedAt: null, userId: { $nin: [null, ''] } }).lean()) as unknown as Loose[];

const mongoListOpen = async () =>
  (await CardExpense.find({ status: { $in: [...OPEN_STATUSES] }, voidedAt: null, userId: { $nin: [null, ''] } }).lean()) as unknown as Loose[];

const mongoListByIds = async (ids: readonly string[]) => {
  const list = hexIds(ids).filter((i) => mongoose.isValidObjectId(i));
  return list.length ? (await CardExpense.find({ _id: { $in: list } }).lean()) as unknown as Loose[] : [];
};

async function mongoMarkReminded(id: string, patch: Record<string, string>, entry: ReminderHistoryEntry, guard?: ReminderGuard): Promise<boolean> {
  if (!mongoose.isValidObjectId(id)) return false;
  if (guard && !KEY.test(guard.key)) throw new Error('Bad reminder key.');
  const set = Object.fromEntries(Object.entries(patch).filter(([k]) => KEY.test(k)).map(([k, v]) => [`reminders.${k}`, v]));
  const filter: Record<string, unknown> = { _id: id };
  if (guard) filter[`reminders.${guard.key}`] = guard.equals != null ? guard.equals : guard.value == null ? null : { $ne: guard.value };
  // A record saved before `reminders` existed may hold null there: give it an object first.
  await CardExpense.updateOne({ _id: id, reminders: null }, { $set: { reminders: {} } }, { timestamps: false });
  const res = await CardExpense.updateOne(filter, { $set: set, $push: { history: entry } }, { timestamps: false });
  return res.modifiedCount > 0;
}

/* ---- Either ---- */

/**
 * Adds `issuer` ('amex' | 'encore' | 'other') to each receipt from its card, so a reminder can say which bank's charge it is
 * (accounting's ask, 2026-12-10). A receipt whose card can't be found keeps no `issuer` and its reminder names no bank.
 */
async function withIssuers(list: Loose[]): Promise<Loose[]> {
  if (!list.length) return list;
  const issuers = new Map((await listCards()).map((c) => [String(c._id ?? c.id), String(c.issuer || 'amex')]));
  return list.map((e) => ({ ...e, issuer: issuers.get(String(e.cardId)) ?? e.issuer }));
}

/** Every Missing-receipt row that isn't voided and has a cardholder (the hourly job). */
export const listMissingForReminders = async (): Promise<Loose[]> => withIssuers(await (onPostgres() ? pgListMissing(await appDb()) : mongoListMissing()));
/** Every open receipt the daily digest may mention (see `pgListOpen`). */
export const listOpenForReminders = async (): Promise<Loose[]> => withIssuers(await (onPostgres() ? pgListOpen(await appDb()) : mongoListOpen()));

/* ---- The digests already sent (Postgres only, like the statements) ---- */

/**
 * Claims a person's digest for a day: true the first time, false on every later try. Call it before sending (a crash after it
 * loses one digest, never doubles one), and `releaseDigest` it when nobody could be reached so the next hour tries again.
 */
export async function claimDigest(userId: string, day: string, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const rows = await d.insert(receiptDigestStamps).values({ userId, day }).onConflictDoNothing().returning({ id: receiptDigestStamps.userId });
  return rows.length > 0;
}
export async function releaseDigest(userId: string, day: string, db?: Db) {
  const d = db ?? await appDb();
  await d.delete(receiptDigestStamps).where(and(eq(receiptDigestStamps.userId, userId), eq(receiptDigestStamps.day, day)));
}
/** Whether a person's digest for a day was already sent (the dry run says so). */
export async function digestSent(userId: string, day: string, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const rows = await d.select({ id: receiptDigestStamps.userId }).from(receiptDigestStamps)
    .where(and(eq(receiptDigestStamps.userId, userId), eq(receiptDigestStamps.day, day))).limit(1);
  return rows.length > 0;
}

/** These receipts (unknown ids are left out). */
export const listByIds = async (ids: readonly string[]): Promise<Loose[]> => withIssuers(await (onPostgres() ? pgListByIds(await appDb(), ids) : mongoListByIds(ids)));
/** Merge `patch` into the receipt's `reminders` and add one history line, `updatedAt` untouched. False when `guard` stopped it. */
export const markReminded = async (id: string, patch: Record<string, string>, entry: ReminderHistoryEntry, guard?: ReminderGuard): Promise<boolean> =>
  (onPostgres() ? pgMarkReminded(await appDb(), id, patch, entry, guard) : mongoMarkReminded(id, patch, entry, guard));
