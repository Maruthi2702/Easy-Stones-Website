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
export async function setUser(connectionId: string, userId: string, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const rows = await d.update(wsConnections).set({ userId, lastActiveAt: new Date() }).where(eq(wsConnections.connectionId, connectionId)).returning({ id: wsConnections.connectionId });
  return rows.length === 1;
}

/** Joins a room; false when the connection is gone. Joining twice keeps one entry. */
export async function joinRoom(connectionId: string, room: string, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const rows = await d.update(wsConnections)
    .set({ rooms: sql`case when ${room} = any(${wsConnections.rooms}) then ${wsConnections.rooms} else array_append(${wsConnections.rooms}, ${room}) end` })
    .where(eq(wsConnections.connectionId, connectionId)).returning({ id: wsConnections.connectionId });
  return rows.length === 1;
}

export async function leaveRoom(connectionId: string, room: string, db?: Db): Promise<void> {
  const d = db ?? await appDb();
  await d.update(wsConnections).set({ rooms: sql`array_remove(${wsConnections.rooms}, ${room})` }).where(eq(wsConnections.connectionId, connectionId));
}

/** presence_active: the tab was used just now. */
export async function touch(connectionId: string, db?: Db): Promise<void> {
  const d = db ?? await appDb();
  await d.update(wsConnections).set({ lastActiveAt: new Date() }).where(eq(wsConnections.connectionId, connectionId));
}

/** Everyone in a room (a broadcast's recipients). */
export async function connectionsInRoom(room: string, db?: Db): Promise<string[]> {
  const d = db ?? await appDb();
  const rows = await d.select({ id: wsConnections.connectionId }).from(wsConnections)
    .where(sql`${room} = any(${wsConnections.rooms}) and ${wsConnections.expiresAt} > now()`);
  return rows.map(r => r.id);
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
