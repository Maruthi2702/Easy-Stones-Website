/**
 * Open WebSocket connections (src/db/schema/lambdaRuntime.ts): Socket.IO's rooms and the presence
 * list, kept in Postgres because no Lambda instance can hold them in memory.
 */
import { eq, lt, sql } from 'drizzle-orm';
import type { Db } from '../copy/plan.ts';
import { appDb } from '../appDb.ts';
import { wsConnections } from '../schema/lambdaRuntime.ts';

export type WsConnection = typeof wsConnections.$inferSelect;

/** API Gateway ends a WebSocket after 2 hours; a row is kept a little longer in case a disconnect is never reported. */
export const CONNECTION_TTL_MS = 2.5 * 60 * 60 * 1000;
const fullTtl = () => new Date(Date.now() + CONNECTION_TTL_MS);

/**
 * Every connection is registered for the full time the moment it opens. Some screens (the Sales Planner,
 * and any other that only listens to what is sent to everyone) never say who they are and join no room,
 * yet they are recipients of every broadcast: a short expiry for "silent" connections made them drop out
 * of `allConnectionIds` after two minutes while the browser still looked connected (pings keep succeeding)
 * and stopped polling. A connection that really is gone is removed by its disconnect, by API Gateway's
 * own 2-hour limit, or by `sweepExpired`.
 */
export async function addConnection(connectionId: string, device = 'desktop', db?: Db): Promise<void> {
  const d = db ?? await appDb();
  const now = new Date();
  await d.insert(wsConnections).values({ connectionId, device, connectedAt: now, lastActiveAt: now, expiresAt: new Date(now.getTime() + CONNECTION_TTL_MS) })
    .onConflictDoNothing();
  if (Math.random() < 0.05) await sweepExpired(d).catch(() => {});
}

export async function removeConnection(connectionId: string, db?: Db): Promise<WsConnection | undefined> {
  const d = db ?? await appDb();
  return (await d.delete(wsConnections).where(eq(wsConnections.connectionId, connectionId)).returning())[0];
}

/** The tab says who it is (presence_hello). */
export async function setUser(connectionId: string, userId: string, db?: Db, at = new Date()): Promise<boolean> {
  const d = db ?? await appDb();
  const rows = await d.update(wsConnections).set({ userId, lastActiveAt: at, expiresAt: fullTtl() }).where(eq(wsConnections.connectionId, connectionId)).returning({ id: wsConnections.connectionId });
  return rows.length === 1;
}

/** Joins a room; false when the connection is gone. Joining twice keeps one entry. */
export async function joinRoom(connectionId: string, room: string, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const rows = await d.update(wsConnections)
    .set({ expiresAt: fullTtl(), rooms: sql`case when ${room} = any(${wsConnections.rooms}) then ${wsConnections.rooms} else array_append(${wsConnections.rooms}, ${room}) end` })
    .where(eq(wsConnections.connectionId, connectionId)).returning({ id: wsConnections.connectionId });
  return rows.length === 1;
}

export async function leaveRoom(connectionId: string, room: string, db?: Db): Promise<void> {
  const d = db ?? await appDb();
  await d.update(wsConnections).set({ rooms: sql`array_remove(${wsConnections.rooms}, ${room})` }).where(eq(wsConnections.connectionId, connectionId));
}

/** Drops the rooms starting with `prefix` and joins `rooms` in one statement (a later join replaces an earlier one, never mixes with it). False when the connection is gone. */
export async function replaceRoomsWithPrefix(connectionId: string, prefix: string, rooms: string[], db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const next = [...new Set(rooms)];
  const rows = await d.update(wsConnections)
    .set({
      expiresAt: next.length ? fullTtl() : wsConnections.expiresAt,
      rooms: sql`coalesce((select array_agg(r) from unnest(${wsConnections.rooms}) as r where left(r, ${prefix.length}) <> ${prefix}), '{}'::text[]) || ${sql`array[${sql.join(next.map(r => sql`${r}`), sql`, `)}]::text[]`}`
    })
    .where(eq(wsConnections.connectionId, connectionId)).returning({ id: wsConnections.connectionId });
  return rows.length === 1;
}

/** presence_active: the tab was used just now. Answers when it was last used before (null: the connection is gone). */
export async function touch(connectionId: string, db?: Db, at = new Date()): Promise<Date | null> {
  const d = db ?? await appDb();
  const [row] = await d.select({ at: wsConnections.lastActiveAt }).from(wsConnections).where(eq(wsConnections.connectionId, connectionId));
  if (!row) return null;
  await d.update(wsConnections).set({ lastActiveAt: at }).where(eq(wsConnections.connectionId, connectionId));
  return row.at;
}

/** How many other tabs this person has open. */
export async function otherTabsOf(userId: string, exceptConnectionId: string, db?: Db): Promise<number> {
  const d = db ?? await appDb();
  const rows = await d.select({ id: wsConnections.connectionId }).from(wsConnections)
    .where(sql`${wsConnections.userId} = ${userId} and ${wsConnections.connectionId} <> ${exceptConnectionId} and ${wsConnections.expiresAt} > now()`);
  return rows.length;
}

/** Everyone in a room (a broadcast's recipients). */
export async function connectionsInRoom(room: string, db?: Db): Promise<string[]> {
  const d = db ?? await appDb();
  const rows = await d.select({ id: wsConnections.connectionId }).from(wsConnections)
    .where(sql`${room} = any(${wsConnections.rooms}) and ${wsConnections.expiresAt} > now()`);
  return rows.map(r => r.id);
}

/** Everyone in any of these rooms, once each. */
export async function connectionsInRooms(rooms: string[], db?: Db): Promise<string[]> {
  if (!rooms.length) return [];
  const d = db ?? await appDb();
  const list = sql`array[${sql.join(rooms.map(r => sql`${r}`), sql`, `)}]::text[]`;
  const found = await d.select({ id: wsConnections.connectionId }).from(wsConnections)
    .where(sql`${wsConnections.rooms} && ${list} and ${wsConnections.expiresAt} > now()`);
  return found.map(r => r.id);
}

export async function getConnection(connectionId: string, db?: Db): Promise<WsConnection | undefined> {
  const d = db ?? await appDb();
  return (await d.select().from(wsConnections).where(eq(wsConnections.connectionId, connectionId)))[0];
}

/** Every live connection (a broadcast to all). */
export async function allConnectionIds(db?: Db): Promise<string[]> {
  const d = db ?? await appDb();
  const rows = await d.select({ id: wsConnections.connectionId }).from(wsConnections).where(sql`${wsConnections.expiresAt} > now()`);
  return rows.map(r => r.id);
}

/** Tabs that said who they are: the "who is online" list. */
export async function signedInConnections(db?: Db): Promise<WsConnection[]> {
  const d = db ?? await appDb();
  return d.select().from(wsConnections).where(sql`${wsConnections.userId} <> '' and ${wsConnections.expiresAt} > now()`);
}

export async function sweepExpired(db?: Db): Promise<number> {
  const d = db ?? await appDb();
  return (await d.delete(wsConnections).where(lt(wsConnections.expiresAt, new Date())).returning({ id: wsConnections.connectionId })).length;
}
