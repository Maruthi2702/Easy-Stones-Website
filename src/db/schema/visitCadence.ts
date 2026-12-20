/**
 * Visit schedule (2026-11-30, src/utils/visitCadence.ts): how often a branch visits customers of each Level,
 * a customer's own override, and the reminders that go out. Postgres only (new since the customer cutover, no
 * MongoDB copy). Customers keep their own table untouched: nothing here is a column on a customer, so the
 * customer copy and its import are unaffected.
 *
 * `location` is the branch's name, as customers, staff and the screens already carry it; there is no foreign
 * key, so a renamed or removed branch leaves its rows harmlessly behind.
 */
import { sql } from 'drizzle-orm';
import { pgTable, text, smallint, jsonb, date, primaryKey, index, check } from 'drizzle-orm/pg-core';
import { moment, objectId } from './columns.ts';
import { customers } from './customers.ts';

const day = (name: string) => date(name, { mode: 'string' });

/** A branch's rhythm for a Level, in whole weeks; `weeks` null = that Level isn't tracked. A Level with no row isn't either. */
export const visitCadenceRules = pgTable('visit_cadence_rules', {
  location: text('location').notNull(),
  level: smallint('level').notNull(),
  weeks: smallint('weeks'),
  setBy: text('set_by').notNull().default(''),
  setAt: moment('set_at').notNull().defaultNow()
}, t => [
  primaryKey({ columns: [t.location, t.level] }),
  check('visit_cadence_rules_level', sql`${t.level} between 1 and 4`),
  check('visit_cadence_rules_weeks', sql`${t.weeks} is null or ${t.weeks} in (1, 2, 3, 4, 6, 8, 12)`)
]);

/**
 * A branch's other settings. `tracking_since` is the day its rules were first saved: customers with no visit (or
 * one older than that) get their first due day spread over their first rhythm from it. `reminder_days` are the
 * weekdays reps are reminded (0 = Sunday … 6 = Saturday), `summary_day` the day managers get last week's result
 * (null = off).
 */
export const visitCadenceSettings = pgTable('visit_cadence_settings', {
  location: text('location').primaryKey(),
  trackingSince: day('tracking_since').notNull(),
  reminderDays: smallint('reminder_days').array().notNull().default(sql`'{}'::smallint[]`),
  summaryDay: smallint('summary_day'),
  updatedBy: text('updated_by').notNull().default(''),
  updatedAt: moment('updated_at').notNull().defaultNow()
}, t => [
  check('visit_cadence_settings_summary_day', sql`${t.summaryDay} is null or ${t.summaryDay} between 0 and 6`)
]);

/** One customer's own rhythm. `mode` 'every' needs `weeks`; 'none' = not tracked. `until` null = no end. Gone with the customer. */
export const visitCadenceOverrides = pgTable('visit_cadence_overrides', {
  customerId: objectId('customer_id').primaryKey().references(() => customers.id, { onDelete: 'cascade' }),
  mode: text('mode').notNull(),
  weeks: smallint('weeks'),
  until: day('until'),
  reason: text('reason').notNull().default(''),
  setBy: text('set_by').notNull().default(''),
  setAt: moment('set_at').notNull().defaultNow()
}, t => [
  check('visit_cadence_overrides_mode', sql`${t.mode} in ('every', 'none')`),
  check('visit_cadence_overrides_weeks', sql`(${t.mode} = 'every' and ${t.weeks} in (1, 2, 3, 4, 6, 8, 12)) or (${t.mode} = 'none' and ${t.weeks} is null)`)
]);

/**
 * Every change, kept: a branch's rules or reminder settings, an override set or cleared. Append-only, never
 * trimmed. `customer_id` is plain text (no foreign key) so the line outlives a deleted customer.
 */
export const visitCadenceLog = pgTable('visit_cadence_log', {
  id: text('id').primaryKey(),
  location: text('location').notNull().default(''),
  customerId: text('customer_id'),
  kind: text('kind').notNull(),
  summary: text('summary').notNull().default(''),
  detail: jsonb('detail'),
  byName: text('by_name').notNull().default(''),
  at: moment('at').notNull().defaultNow()
}, t => [
  index('visit_cadence_log_location_idx').on(t.location, t.at),
  index('visit_cadence_log_customer_idx').on(t.customerId, t.at)
]);

/**
 * A reminder already sent, so one hourly run (or two servers, or a retry) never sends it twice. Written BEFORE
 * sending, like the missing-receipt reminders. `kind` 'rep' | 'summary' | 'manual' (a manager's Remind, once per
 * rep per day) | 'follow_up' (the 8 AM "follow-ups due" push, once per person per day, claimed whether or not any
 * were due, as the old in-memory list was); `day` is the day it was sent on the branch's clock.
 */
export const visitReminderStamps = pgTable('visit_reminder_stamps', {
  userId: objectId('user_id').notNull(),
  kind: text('kind').notNull(),
  day: day('day').notNull(),
  sentAt: moment('sent_at').notNull().defaultNow()
}, t => [
  primaryKey({ columns: [t.userId, t.kind, t.day] }),
  check('visit_reminder_stamps_kind', sql`${t.kind} in ('rep', 'summary', 'manual', 'follow_up')`)
]);
