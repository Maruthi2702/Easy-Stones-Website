/**
 * What the server used to keep in one process's memory, now that it runs as many short-lived
 * Lambda instances (src/lambda/README.md). Postgres only.
 *
 * `job_leases`: one row per scheduled job. A job takes the lease before it runs, so two
 * invocations that overlap (a slow run and the next schedule, or a retry) never both do the work;
 * a crashed run's lease simply runs out. Also keeps when the job last ran and how it ended, for
 * the alarms and the Admin screen.
 *
 * `ws_connections`: one row per open browser tab or app on the WebSocket API — who it is once it
 * has said so, the rooms it joined, its device and when it was last used. It is Socket.IO's room
 * list and the "who is online" list in one table. A row is deleted when the tab disconnects; one
 * that was missed (the connection dropped without telling us) is swept after `expires_at`.
 *
 * `cache_versions`: one row per shared list a server keeps in memory (customers, users, products). A write
 * that changes the list adds one to its version; each Lambda instance keeps its copy only while the version
 * it read it under is still the current one (src/services/versionedCache.ts).
 */
import { pgTable, text, boolean, integer, bigint, index } from 'drizzle-orm/pg-core';
import { moment, textArray } from './columns.ts';

export const jobLeases = pgTable('job_leases', {
  name: text('name').primaryKey(),
  /** Which invocation holds it (the Lambda request id). */
  holder: text('holder').notNull().default(''),
  leasedUntil: moment('leased_until').notNull(),
  lastStartedAt: moment('last_started_at'),
  lastFinishedAt: moment('last_finished_at'),
  lastOk: boolean('last_ok'),
  /** A short line: what the run did, or why it failed. */
  lastNote: text('last_note').notNull().default(''),
  runs: integer('runs').notNull().default(0)
});

export const wsConnections = pgTable('ws_connections', {
  connectionId: text('connection_id').primaryKey(),
  /** Staff account id once the tab has said who it is (presence_hello); empty before. */
  userId: text('user_id').notNull().default(''),
  /** 'phone' | 'tablet' | 'desktop'; from the browser's own User-Agent. */
  device: text('device').notNull().default('desktop'),
  rooms: textArray('rooms'),
  connectedAt: moment('connected_at').notNull(),
  lastActiveAt: moment('last_active_at').notNull(),
  /** A row nobody removed is swept after this (API Gateway ends a connection after 2 hours). */
  expiresAt: moment('expires_at').notNull()
}, t => [
  index('ws_connections_user_idx').on(t.userId),
  index('ws_connections_expires_idx').on(t.expiresAt)
]);

export const cacheVersions = pgTable('cache_versions', {
  name: text('name').primaryKey(),
  version: bigint('version', { mode: 'number' }).notNull().default(0),
  changedAt: moment('changed_at').notNull()
});
