/**
 * Weekly Report (2026-12-22; rules in src/utils/weeklyReport.ts, docs/WEEKLY_REPORT_RULES.md). Postgres only (new since the
 * cutover, no MongoDB copy). `user_id` etc. are staff ids with no cascade: a report is a record someone was sent, so
 * deleting a person who has one is refused like any other record that points at them (deactivate instead).
 *
 *   weekly_reports          one row per person per week (Sunday to Saturday on the person's branch clock), unique so two
 *                           tabs or a double tap can never make two. The five sections are `sections` (jsonb); `facts` is the
 *                           week's numbers and sources as the draft saw them and, once sent, as they were when it was sent.
 *   weekly_report_log       append-only: created, drafted, refreshed, sent, reopened, read.
 *   weekly_report_ai_usage  what each draft cost (tokens, cost, how it ended). Never any text.
 *   weekly_report_reminders a claim per person, week and kind so a reminder goes out once (they are built and OFF).
 */
import { sql } from 'drizzle-orm';
import { pgTable, text, integer, boolean, jsonb, numeric, primaryKey, index, uniqueIndex, check } from 'drizzle-orm/pg-core';
import { day, moment, objectId, idFormat, oneOf } from './columns.ts';

export const weeklyReports = pgTable('weekly_reports', {
  id: objectId('id').primaryKey(),
  /** The writer. No foreign key on purpose (like location_points): a sent report is a record that outlives the account, and the Mongo → Postgres copy empties `users` with one TRUNCATE that fails on any table pointing at it. */
  userId: objectId('user_id').notNull(),
  /** The Sunday and the Saturday of the report's week. */
  weekStart: day('week_start').notNull(),
  weekEnd: day('week_end').notNull(),
  /** The branch whose clock decided the week and the Saturday deadline when the row was made. */
  branch: text('branch').notNull().default(''),
  status: text('status').notNull().default('draft'),
  /** { accomplished, plan, activities, issues, ideas }: each a list of points (src/utils/weeklyReport.ts `Sections`). */
  sections: jsonb('sections').notNull().default(sql`'{}'::jsonb`),
  /** Signatures of AI points the person deleted, so a refresh never brings them back. */
  dismissed: jsonb('dismissed').notNull().default(sql`'[]'::jsonb`),
  /** The week's facts (src/utils/weeklyReport.ts `Facts`): as the last draft saw them; frozen at send. */
  facts: jsonb('facts').notNull().default(sql`'{}'::jsonb`),
  /** 'none' | 'running' | 'done' | 'failed' — the background AI draft. */
  draftState: text('draft_state').notNull().default('none'),
  draftStartedAt: moment('draft_started_at'),
  /** A job only writes its draft when it still holds this token (a newer Refresh replaces it). */
  draftToken: text('draft_token').notNull().default(''),
  /** 'ai' or 'facts' (the facts under the five headings when Claude was down or slow), and why in a word. */
  draftSource: text('draft_source').notNull().default(''),
  draftNote: text('draft_note').notNull().default(''),
  /** Who it went to: { to: {id, name, email}, cc: {id, name, email} }, frozen at send. */
  recipients: jsonb('recipients').notNull().default(sql`'{}'::jsonb`),
  sentAt: moment('sent_at'),
  /** Sent after the Saturday 11:59 PM deadline on the branch's clock (worked out at send, kept). */
  sentLate: boolean('sent_late').notNull().default(false),
  /** A send in progress holds this until it finishes or goes stale, so a double tap sends one email. */
  sendingAt: moment('sending_at'),
  /** First time the "Reports to" person opened the sent report. */
  readAt: moment('read_at'),
  reopenedCount: integer('reopened_count').notNull().default(0),
  createdAt: moment('created_at').notNull().defaultNow(),
  /** Set by the app on every save (milliseconds): a save made against an older value is refused (409). */
  updatedAt: moment('updated_at').notNull().defaultNow()
}, t => [
  idFormat('weekly_reports'),
  oneOf('weekly_reports', 'status', ['draft', 'sent']),
  oneOf('weekly_reports', 'draft_state', ['none', 'running', 'done', 'failed']),
  uniqueIndex('weekly_reports_user_week_key').on(t.userId, t.weekStart),
  index('weekly_reports_week_status_idx').on(t.weekStart, t.status)
]);

export const weeklyReportLog = pgTable('weekly_report_log', {
  id: objectId('id').primaryKey(),
  reportId: objectId('report_id').notNull().references(() => weeklyReports.id, { onDelete: 'cascade' }),
  at: moment('at').notNull().defaultNow(),
  /** 'created' | 'draft' | 'drafted' | 'draft_failed' | 'refreshed' | 'sent' | 'updated_copy' | 'reopened' | 'read' */
  kind: text('kind').notNull(),
  byId: text('by_id').notNull().default(''),
  byName: text('by_name').notNull().default(''),
  /** A reopen's reason, a failure's cause. */
  note: text('note').notNull().default('')
}, t => [
  idFormat('weekly_report_log', 'id'),
  index('weekly_report_log_report_idx').on(t.reportId, t.at)
]);

export const weeklyReportAiUsage = pgTable('weekly_report_ai_usage', {
  id: objectId('id').primaryKey(),
  reportId: objectId('report_id').notNull().references(() => weeklyReports.id, { onDelete: 'cascade' }),
  userId: objectId('user_id').notNull(),
  at: moment('at').notNull().defaultNow(),
  model: text('model').notNull().default(''),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
  costUsd: numeric('cost_usd', { precision: 12, scale: 6 }).notNull().default('0'),
  ms: integer('ms').notNull().default(0),
  /** 'ok' | 'timeout' | 'refused' | 'unreadable' | 'failed' | 'no_key' */
  outcome: text('outcome').notNull(),
  pointsKept: integer('points_kept').notNull().default(0),
  pointsDropped: integer('points_dropped').notNull().default(0)
}, t => [
  idFormat('weekly_report_ai_usage', 'id'),
  index('weekly_report_ai_usage_at_idx').on(t.at)
]);

export const weeklyReportReminders = pgTable('weekly_report_reminders', {
  userId: objectId('user_id').notNull(),
  weekStart: day('week_start').notNull(),
  /** 'rep_saturday' | 'manager_monday' */
  kind: text('kind').notNull(),
  claimedAt: moment('claimed_at').notNull().defaultNow()
}, t => [
  primaryKey({ columns: [t.userId, t.weekStart, t.kind] }),
  check('weekly_report_reminders_kind', sql`${t.kind} in ('rep_saturday', 'manager_monday')`)
]);
