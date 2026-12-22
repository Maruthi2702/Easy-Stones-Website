/**
 * Every email the app sends, one row per recipient, tied together by `message_id` (2026-12-21; rules in src/utils/emailLog.ts, screen Admin → Email Log).
 * Written by `sendEmail` after the send, from Render and from every Lambda, so one list answers who got what. Postgres only
 * (new since the cutover, no MongoDB copy). Never holds an attachment. Append-only: no route edits or deletes a row;
 * `src/jobs/locationRetention.ts` removes rows older than a year. No foreign keys, like the other logs.
 *
 * The message (2026-12-22, migration 0060) is kept once per email in `email_log_bodies`, which the email's rows point at by
 * `body_id`, for 30 days; the same job then deletes it (the rows keep `body_state = 'kept'` and read as "cleared").
 */
import { pgTable, text, index, boolean } from 'drizzle-orm/pg-core';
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
  runtime: text('runtime').notNull().default(''),
  /**
   * One email = one `message_id`, shared by the rows of everyone it went to (2026-12-22, migration 0061), so the screen counts and
   * shows emails, not recipients. Null on a row written before 0061: that row is an email of its own (`coalesce(message_id, id)`).
   */
  messageId: text('message_id'),
  /** The email's kept message (`email_log_bodies.id`); shared by every recipient's row of one email. Null when none was kept. */
  bodyId: text('body_id'),
  /** 'kept' (a message was kept; gone after 30 days), 'withheld' (it held a sign-in link) or 'none' (sent before 0060). */
  bodyState: text('body_state').notNull().default('none')
}, t => [
  oneOf('email_log', 'role', ['to', 'cc']),
  oneOf('email_log', 'result', ['sent', 'sent_backup', 'failed']),
  oneOf('email_log', 'body_state', ['none', 'kept', 'withheld']),
  index('email_log_sent_at_idx').on(t.sentAt),
  index('email_log_kind_sent_at_idx').on(t.kind, t.sentAt),
  index('email_log_address_sent_at_idx').on(t.toAddress, t.sentAt),
  index('email_log_message_idx').on(t.messageId)
]);

/** One email's message, kept 30 days (src/utils/emailLog.ts → `EMAIL_BODY_RETENTION_DAYS`). */
export const emailLogBodies = pgTable('email_log_bodies', {
  id: objectId('id').primaryKey(),
  /** When the email was sent: the 30 days count from here. */
  sentAt: moment('sent_at').notNull().defaultNow(),
  /** The HTML as it was sent (up to `BODY_MAX` characters); '' when it was too big and only its words are kept. */
  html: text('html').notNull().default(''),
  /** The words only, for an email too big to keep whole. */
  text: text('text').notNull().default(''),
  truncated: boolean('truncated').notNull().default(false)
}, t => [index('email_log_bodies_sent_at_idx').on(t.sentAt)]);
