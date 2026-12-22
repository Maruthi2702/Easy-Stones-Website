/**
 * Every email the app sends, one row per recipient (2026-12-21; rules in src/utils/emailLog.ts, screen Admin → Email Log).
 * Written by `sendEmail` after the send, from Render and from every Lambda, so one list answers who got what. Postgres only
 * (new since the cutover, no MongoDB copy). Never holds the body or an attachment. Append-only: no route edits or deletes a
 * row; `src/jobs/locationRetention.ts` removes rows older than a year. No foreign keys, like the other logs.
 */
import { pgTable, text, index } from 'drizzle-orm/pg-core';
import { objectId, moment, oneOf } from './columns.ts';

export const emailLog = pgTable('email_log', {
  id: objectId('id').primaryKey(),
  sentAt: moment('sent_at').notNull().defaultNow(),
  toAddress: text('to_address').notNull(),
  /** 'to' or 'cc' (a copied person counts as having received it). */
  role: text('role').notNull().default('to'),
  subject: text('subject').notNull().default(''),
  /** Which feature sent it (`EMAIL_KINDS` in src/utils/emailLog.ts). */
  kind: text('kind').notNull().default('other'),
  /** 'sent' (SES), 'sent_backup' (the Gmail backup) or 'failed' (neither took it). */
  result: text('result').notNull(),
  /** Only for a failure, cut to 300 characters. */
  error: text('error').notNull().default(''),
  /** Which server sent it: 'render' or 'lambda:<module>'. */
  runtime: text('runtime').notNull().default('')
}, t => [
  oneOf('email_log', 'role', ['to', 'cc']),
  oneOf('email_log', 'result', ['sent', 'sent_backup', 'failed']),
  index('email_log_sent_at_idx').on(t.sentAt),
  index('email_log_kind_sent_at_idx').on(t.kind, t.sentAt),
  index('email_log_address_sent_at_idx').on(t.toAddress, t.sentAt)
]);
