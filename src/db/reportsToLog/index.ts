/**
 * The Reports to change log's data layer (table: src/db/schema/reportsToLog.ts, Postgres only, append-only). Nothing
 * updates or deletes a row: a change is a new row, so the log is the record of who could see whom, and since when.
 */
import { desc, eq } from 'drizzle-orm';
import type { Db } from '../copy/plan.ts';
import { appDb } from '../appDb.ts';
import { newId } from '../ids.ts';
import { reportsToLog } from '../schema/reportsToLog.ts';

export type ReportsToChange = {
  id: string; userId: string;
  fromId: string; fromName: string; toId: string; toName: string;
  byId: string; byName: string; at: Date;
};

/** Most entries a person's log answers with (newest first). */
export const LOG_LIMIT = 50;

const clip = (v: unknown, max = 200) => String(v ?? '').slice(0, max);

/** Record one change. A change to the same value is not a change, so nothing is written (returns null). */
export async function recordReportsToChange(change: Omit<ReportsToChange, 'id' | 'at'> & { at?: Date }, db?: Db): Promise<ReportsToChange | null> {
  if (!change.userId) throw new Error('recordReportsToChange: userId is required');
  if (String(change.fromId || '') === String(change.toId || '')) return null;
  const row: ReportsToChange = {
    id: newId(), userId: String(change.userId),
    fromId: clip(change.fromId, 24), fromName: clip(change.fromName),
    toId: clip(change.toId, 24), toName: clip(change.toName),
    byId: clip(change.byId, 24), byName: clip(change.byName),
    at: change.at ?? new Date()
  };
  const d = db ?? await appDb();
  await d.insert(reportsToLog).values(row);
  return row;
}

/** A person's changes, newest first. */
export async function reportsToChangesFor(userId: string, db?: Db, limit = LOG_LIMIT): Promise<ReportsToChange[]> {
  if (!userId) return [];
  const d = db ?? await appDb();
  const rows = await d.select().from(reportsToLog).where(eq(reportsToLog.userId, String(userId))).orderBy(desc(reportsToLog.at), desc(reportsToLog.id)).limit(Math.max(1, Math.min(limit, LOG_LIMIT)));
  return rows.map((r) => ({ id: r.id, userId: r.userId, fromId: r.fromId, fromName: r.fromName, toId: r.toId, toName: r.toName, byId: r.byId, byName: r.byName, at: r.at }));
}
