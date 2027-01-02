/**
 * The Reports to change log (2026-12-23; design: the claude.ai Doc **Who sees whom**). Postgres only, append-only: every
 * change to someone's Reports to (Edit user, the Org chart's Change manager) is a row, with who changed it and when,
 * because a wrong Reports to quietly shows someone's work to the wrong person at the My people level.
 *
 * Staff ids with no foreign key on purpose, like weekly_reports and location_points: the row outlives a deleted account,
 * and the Mongo → Postgres copy empties `users` with one TRUNCATE that fails on any table pointing at it. Names are
 * kept as they were at the time, for the same reason.
 */
import { pgTable, text, index } from 'drizzle-orm/pg-core';
import { moment, objectId, idFormat } from './columns.ts';

export const reportsToLog = pgTable('reports_to_log', {
  id: objectId('id').primaryKey(),
  /** Whose Reports to changed. */
  userId: objectId('user_id').notNull(),
  /** Before and after ('' = no one), and their names at the time. */
  fromId: text('from_id').notNull().default(''),
  fromName: text('from_name').notNull().default(''),
  toId: text('to_id').notNull().default(''),
  toName: text('to_name').notNull().default(''),
  byId: text('by_id').notNull().default(''),
  byName: text('by_name').notNull().default(''),
  at: moment('at').notNull().defaultNow()
}, (t) => [
  idFormat('reports_to_log'),
  index('reports_to_log_user_at_idx').on(t.userId, t.at)
]);
