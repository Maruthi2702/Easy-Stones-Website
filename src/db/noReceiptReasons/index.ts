/**
 * The "No receipt needed" reasons (Postgres only; schema in src/db/schema/cardsSuppliers.ts, rules in src/utils/noReceipt.ts).
 * An editable list: add, rename, hide / show, reorder. Never deleted — a marked receipt keeps its reason's name and label
 * with it, and a hidden reason stays valid on the ones that have it.
 *
 * Every function takes an optional `db` so a test can pass its own (PGlite); the server uses the app's connection.
 */
import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../copy/plan.ts';
import { appDb } from '../appDb.ts';
import { newId, isId } from '../ids.ts';
import { noReceiptReasons } from '../schema/cardsSuppliers.ts';
import { STARTING_NO_RECEIPT_REASONS, reasonKey } from '../../utils/noReceipt.ts';

type Row = typeof noReceiptReasons.$inferSelect;
export type ReasonView = { id: string; name: string; label: string; order: number; active: boolean; needsDetail: boolean };
const viewOf = (r: Row): ReasonView => ({ id: r.id, name: r.name, label: r.label, order: r.order, active: r.active, needsDetail: r.needsDetail });

/** Every reason in the list's order (hidden ones too); an EMPTY table is filled once from the starting list. */
export async function listReasons(db?: Db): Promise<ReasonView[]> {
  const d = db ?? await appDb();
  let rows = await d.select().from(noReceiptReasons).orderBy(asc(noReceiptReasons.order), asc(noReceiptReasons.createdAt));
  if (!rows.length) {
    await d.insert(noReceiptReasons).values(STARTING_NO_RECEIPT_REASONS.map((r, i) => ({
      id: newId(), name: reasonKey(r.label), label: r.label, order: i, needsDetail: r.needsDetail
    }))).onConflictDoNothing();
    rows = await d.select().from(noReceiptReasons).orderBy(asc(noReceiptReasons.order), asc(noReceiptReasons.createdAt));
  }
  return rows.map(viewOf);
}

export async function addReason(input: { label: string; needsDetail: boolean; updatedBy: string }, db?: Db): Promise<ReasonView> {
  const d = db ?? await appDb();
  const list = await listReasons(d);
  const base = reasonKey(input.label);
  let name = base;
  for (let n = 2; list.some((r) => r.name === name); n += 1) name = `${base}_${n}`;
  const order = Math.max(-1, ...list.map((r) => r.order)) + 1;
  const [row] = await d.insert(noReceiptReasons).values({ id: newId(), name, label: input.label, order, needsDetail: input.needsDetail, updatedBy: input.updatedBy }).returning();
  return viewOf(row);
}

/** null when there is no such reason. */
export async function changeReason(id: string, patch: { label: string; needsDetail: boolean; active?: boolean; updatedBy: string }, db?: Db): Promise<ReasonView | null> {
  if (!isId(id)) return null;
  const d = db ?? await appDb();
  const [row] = await d.update(noReceiptReasons).set({
    label: patch.label, needsDetail: patch.needsDetail, ...(typeof patch.active === 'boolean' ? { active: patch.active } : {}),
    updatedBy: patch.updatedBy, updatedAt: sql`now()`
  }).where(eq(noReceiptReasons.id, id)).returning();
  return row ? viewOf(row) : null;
}

/** The whole list in its new order (the caller has checked the ids are exactly the list's). */
export async function reorderReasons(ids: readonly string[], db?: Db): Promise<void> {
  const d = db ?? await appDb();
  await d.transaction(async (tx) => {
    for (let i = 0; i < ids.length; i += 1) await tx.update(noReceiptReasons).set({ order: i }).where(eq(noReceiptReasons.id, ids[i]));
  });
}

export async function reasonsByIds(ids: readonly string[], db?: Db): Promise<ReasonView[]> {
  const good = ids.filter(isId);
  if (!good.length) return [];
  const d = db ?? await appDb();
  return (await d.select().from(noReceiptReasons).where(inArray(noReceiptReasons.id, good))).map(viewOf);
}
