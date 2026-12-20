/**
 * Visit schedule's data layer (src/utils/visitCadence.ts). Postgres only.
 *
 * - Branch rules + settings: `branchSetup`, `saveBranch` (one transaction; the day tracking began is kept from the first save).
 * - A customer's override: `overridesFor`, `setOverride`, `clearOverride`; every change is a line in `visit_cadence_log`.
 * - What a week's list needs: `trackedCustomers` (who a rep owns today), `weekInputs` (each customer's last in-person
 *   visit before the week, whether one fell inside it, and any calendar entry still ahead this week), `timeOffDays`.
 * - Reminders: `claimReminder` stamps BEFORE anything is sent, so a retry or a second server sends nothing twice.
 *
 * "In person" is `isInPersonType` (src/utils/visitLocation.ts), the same split Where logged uses; the visit types
 * that qualify are worked out from the names the visits table actually holds.
 */
import { and, asc, desc, eq, gte, inArray, lt, ne, sql } from 'drizzle-orm';
import type { Db } from '../copy/plan.ts';
import { appDb } from '../appDb.ts';
import { newId } from '../ids.ts';
import { customers, visits, schedules } from '../schema/customers.ts';
import { locations } from '../schema/reference.ts';
import { visitCadenceRules, visitCadenceSettings, visitCadenceOverrides, visitCadenceLog, visitReminderStamps } from '../schema/visitCadence.ts';
import { shiftDay } from '../../components/shared/calendar/calendarDates.ts';
import { isInPersonType } from '../../utils/visitLocation.ts';
import { TIME_OFF_VISIT_TYPE } from '../../utils/locationTracking.ts';
import { LEVELS, isTrackable } from '../../utils/visitCadence.ts';
import type { Level, Override, Rules, Weeks, Week } from '../../utils/visitCadence.ts';

/** What a stamp is for (the table's check constraint lists the same). */
export type ReminderKind = 'rep' | 'summary' | 'manual' | 'follow_up';

const chunk = <T>(list: T[], size = 2000): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

// ── A branch's rules and settings ────────────────────────────────────────

export type BranchSetup = {
  location: string;
  rules: Rules;
  /** The day the branch's rules were first saved; blank when it has none yet (nothing is tracked). */
  trackingSince: string;
  reminderDays: number[];
  summaryDay: number | null;
  updatedBy: string;
  updatedAt: Date | null;
};

const emptySetup = (location: string): BranchSetup => ({ location, rules: {}, trackingSince: '', reminderDays: [], summaryDay: null, updatedBy: '', updatedAt: null });

/** Every branch that has saved rules or settings, by name. A branch not in the map has nothing set. */
export async function allBranchSetups(db?: Db): Promise<Map<string, BranchSetup>> {
  const d = db ?? await appDb();
  const [rules, settings] = await Promise.all([d.select().from(visitCadenceRules), d.select().from(visitCadenceSettings)]);
  const out = new Map<string, BranchSetup>();
  for (const s of settings) {
    out.set(s.location, { location: s.location, rules: {}, trackingSince: s.trackingSince, reminderDays: [...s.reminderDays].sort((a, b) => a - b), summaryDay: s.summaryDay, updatedBy: s.updatedBy, updatedAt: s.updatedAt });
  }
  for (const r of rules) {
    const setup = out.get(r.location) ?? emptySetup(r.location);
    setup.rules[r.level as Level] = r.weeks;
    out.set(r.location, setup);
  }
  return out;
}

export async function branchSetup(location: string, db?: Db): Promise<BranchSetup> {
  return (await allBranchSetups(db)).get(location) ?? emptySetup(location);
}

export type BranchChange = { location: string; rules: Record<Level, Weeks>; reminderDays: number[]; summaryDay: number | null; by: string; today: string };

const lineOf = (before: BranchSetup, after: { rules: Record<Level, Weeks>; reminderDays: number[]; summaryDay: number | null }) => {
  const parts: string[] = [];
  for (const level of LEVELS) {
    const was = before.rules[level] ?? null, now = after.rules[level];
    if (was !== now) parts.push(`Level ${level}: ${was ?? 'not tracked'} → ${now ?? 'not tracked'}${typeof now === 'number' ? ' weeks' : ''}`);
  }
  if (before.reminderDays.join() !== after.reminderDays.join()) parts.push(`Reminder days: ${before.reminderDays.join(', ') || 'none'} → ${after.reminderDays.join(', ') || 'none'}`);
  if (before.summaryDay !== after.summaryDay) parts.push(`Manager summary day: ${before.summaryDay ?? 'off'} → ${after.summaryDay ?? 'off'}`);
  return parts.join('; ');
};

/** Saves a branch's four rhythms and reminder settings in one transaction, keeping the day tracking began. Returns what was saved and the change line ('' = nothing changed). */
export async function saveBranch(input: BranchChange, db?: Db): Promise<{ setup: BranchSetup; change: string }> {
  const d = db ?? await appDb();
  const before = await branchSetup(input.location, d);
  const change = lineOf(before, input);
  const trackingSince = before.trackingSince || input.today;
  await d.transaction(async (tx) => {
    await tx.delete(visitCadenceRules).where(eq(visitCadenceRules.location, input.location));
    await tx.insert(visitCadenceRules).values(LEVELS.map((level) => ({ location: input.location, level, weeks: input.rules[level], setBy: input.by })));
    await tx.insert(visitCadenceSettings).values({ location: input.location, trackingSince, reminderDays: input.reminderDays, summaryDay: input.summaryDay, updatedBy: input.by })
      .onConflictDoUpdate({ target: visitCadenceSettings.location, set: { reminderDays: input.reminderDays, summaryDay: input.summaryDay, updatedBy: input.by, updatedAt: new Date() } });
    if (change || !before.trackingSince) {
      await tx.insert(visitCadenceLog).values({ id: newId(), location: input.location, kind: 'rules', summary: change || 'Started tracking', detail: { rules: input.rules, reminderDays: input.reminderDays, summaryDay: input.summaryDay }, byName: input.by });
    }
  });
  return { setup: await branchSetup(input.location, d), change };
}

// ── A customer's override ────────────────────────────────────────────────

export type StoredOverride = Override & { reason: string; setBy: string; setAt: Date };

export async function overridesFor(customerIds: string[], db?: Db): Promise<Map<string, StoredOverride>> {
  const d = db ?? await appDb();
  const out = new Map<string, StoredOverride>();
  for (const ids of chunk(customerIds)) {
    const rows = await d.select().from(visitCadenceOverrides).where(inArray(visitCadenceOverrides.customerId, ids));
    for (const r of rows) out.set(r.customerId, { mode: r.mode as Override['mode'], weeks: r.weeks, until: r.until ?? '', reason: r.reason, setBy: r.setBy, setAt: r.setAt });
  }
  return out;
}

export async function setOverride(input: { customerId: string; location: string; override: Override; reason: string; by: string }, db?: Db) {
  const d = db ?? await appDb();
  const row = { mode: input.override.mode, weeks: input.override.weeks, until: input.override.until || null, reason: input.reason, setBy: input.by, setAt: new Date() };
  await d.transaction(async (tx) => {
    await tx.insert(visitCadenceOverrides).values({ customerId: input.customerId, ...row }).onConflictDoUpdate({ target: visitCadenceOverrides.customerId, set: row });
    await tx.insert(visitCadenceLog).values({
      id: newId(), location: input.location, customerId: input.customerId, kind: 'override_set', byName: input.by,
      summary: `${input.override.mode === 'none' ? 'Not tracked' : `Every ${input.override.weeks} weeks`}${input.override.until ? ` until ${input.override.until}` : ''} — ${input.reason}`,
      detail: { override: input.override, reason: input.reason }
    });
  });
}

/** Removes an override (the customer follows its Level again). False when there was none. */
export async function clearOverride(input: { customerId: string; location: string; by: string }, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  return d.transaction(async (tx) => {
    const gone = await tx.delete(visitCadenceOverrides).where(eq(visitCadenceOverrides.customerId, input.customerId)).returning({ id: visitCadenceOverrides.customerId });
    if (!gone.length) return false;
    await tx.insert(visitCadenceLog).values({ id: newId(), location: input.location, customerId: input.customerId, kind: 'override_cleared', summary: 'Follows its Level again', byName: input.by });
    return true;
  });
}

/** The changes made to one customer's schedule, newest first. */
export async function historyOf(customerId: string, limit = 20, db?: Db) {
  const d = db ?? await appDb();
  return d.select({ kind: visitCadenceLog.kind, summary: visitCadenceLog.summary, by: visitCadenceLog.byName, at: visitCadenceLog.at })
    .from(visitCadenceLog).where(eq(visitCadenceLog.customerId, customerId)).orderBy(desc(visitCadenceLog.at)).limit(limit);
}

/** Every override at a branch, for the settings screen's list. */
export async function overridesAt(location: string, db?: Db) {
  const d = db ?? await appDb();
  return d.select({ customerId: visitCadenceOverrides.customerId, company: customers.company, contactName: customers.contactName, mode: visitCadenceOverrides.mode, weeks: visitCadenceOverrides.weeks, until: visitCadenceOverrides.until, reason: visitCadenceOverrides.reason, setBy: visitCadenceOverrides.setBy, setAt: visitCadenceOverrides.setAt })
    .from(visitCadenceOverrides).innerJoin(customers, eq(customers.id, visitCadenceOverrides.customerId))
    .innerJoin(locations, eq(locations.id, customers.locationId)).where(eq(locations.name, location)).orderBy(asc(customers.company));
}

// ── Who is on a rep's list, and what the week holds ──────────────────────

export type Tracked = {
  id: string; company: string; contactName: string; city: string; level: string; location: string; repId: string;
  isActive: boolean; status: string; customerType: string | null;
};

const customerColumns = {
  id: customers.id, company: customers.company, contactName: customers.contactName, city: customers.city, level: customers.level,
  location: locations.name, repId: customers.salesRepId, isActive: customers.isActive, status: customers.status, customerType: customers.customerType
};

/** The customers these reps own today that belong on a weekly list (active, not closed out, not an office account). */
export async function trackedCustomers(repIds: string[], db?: Db): Promise<Tracked[]> {
  const d = db ?? await appDb();
  const out: Tracked[] = [];
  for (const ids of chunk(repIds)) {
    const rows = await d.select(customerColumns).from(customers).innerJoin(locations, eq(locations.id, customers.locationId)).where(inArray(customers.salesRepId, ids));
    for (const r of rows) if (r.repId && isTrackable(r)) out.push({ ...r, repId: r.repId });
  }
  return out;
}

/** One customer, for its profile (any status), or null. */
export async function customerRow(customerId: string, db?: Db): Promise<Tracked | null> {
  const d = db ?? await appDb();
  const [r] = await d.select(customerColumns).from(customers).innerJoin(locations, eq(locations.id, customers.locationId)).where(eq(customers.id, customerId)).limit(1);
  return r ? { ...r, repId: r.repId ?? '' } : null;
}

let inPersonCache: { at: number; names: string[] } | null = null;
/** The visit type names in the table that count as in person (cached a few minutes: the list of types barely changes). */
export async function inPersonTypes(db?: Db): Promise<string[]> {
  if (inPersonCache && Date.now() - inPersonCache.at < 5 * 60_000) return inPersonCache.names;
  const d = db ?? await appDb();
  const rows = await d.selectDistinct({ type: visits.visitType }).from(visits);
  const names = rows.map((r) => r.type).filter((t) => isInPersonType(t));
  inPersonCache = { at: Date.now(), names };
  return names;
}
export const forgetInPersonTypes = () => { inPersonCache = null; };

export type WeekInput = { lastBefore: string; visitedIn: boolean; plannedOn: string };

/**
 * For each customer: its last in-person visit before the week began, whether any in-person visit by anyone fell
 * inside the week, and the day of the next calendar entry (a visit or drop-off, not cancelled) from `today` to the
 * week's end. A customer with nothing of any of these still gets an entry.
 */
export async function weekInputs(customerIds: string[], week: Week, today: string, db?: Db): Promise<Map<string, WeekInput>> {
  const d = db ?? await appDb();
  const out = new Map<string, WeekInput>(customerIds.map((id) => [id, { lastBefore: '', visitedIn: false, plannedOn: '' }]));
  if (!customerIds.length) return out;
  const types = await inPersonTypes(d);
  const upTo = `${shiftDay(week.end, 1)} 00:00:00`;
  for (const ids of chunk(customerIds)) {
    if (types.length) {
      const before = await d.select({ id: visits.customerId, last: sql<string>`max(${visits.visitDate})` }).from(visits)
        .where(and(inArray(visits.customerId, ids), inArray(visits.visitType, types), lt(visits.visitDate, week.start))).groupBy(visits.customerId);
      for (const r of before) out.get(r.id)!.lastBefore = String(r.last);
      const inside = await d.selectDistinct({ id: visits.customerId }).from(visits)
        .where(and(inArray(visits.customerId, ids), inArray(visits.visitType, types), gte(visits.visitDate, week.start), lt(visits.visitDate, shiftDay(week.end, 1))));
      for (const r of inside) out.get(r.id)!.visitedIn = true;
    }
    const planned = await d.select({ id: schedules.customerId, at: schedules.startsAt }).from(schedules)
      .where(and(inArray(schedules.customerId, ids), ne(schedules.status, 'Cancelled'), inArray(schedules.activityType, ['Visit', 'Drop-off']),
        gte(schedules.startsAt, `${today} 00:00:00`), lt(schedules.startsAt, upTo))).orderBy(asc(schedules.startsAt));
    for (const r of planned) {
      const e = r.id ? out.get(r.id) : null;
      if (e && !e.plannedOn) e.plannedOn = String(r.at).slice(0, 10);
    }
  }
  return out;
}

/** The last in-person visit a customer has ever had ('' = none). */
export async function lastInPersonVisit(customerId: string, db?: Db): Promise<string> {
  const d = db ?? await appDb();
  const types = await inPersonTypes(d);
  if (!types.length) return '';
  const [r] = await d.select({ last: sql<string | null>`max(${visits.visitDate})` }).from(visits).where(and(eq(visits.customerId, customerId), inArray(visits.visitType, types)));
  return r?.last ? String(r.last) : '';
}

/** Days each person logged Personal Time Off inside the week (by whoever logged it). */
export async function timeOffDays(userIds: string[], week: Week, db?: Db): Promise<Map<string, Set<string>>> {
  const d = db ?? await appDb();
  const out = new Map<string, Set<string>>();
  for (const ids of chunk(userIds)) {
    const rows = await d.select({ id: visits.createdById, day: visits.visitDate }).from(visits)
      .where(and(inArray(visits.createdById, ids), eq(visits.visitType, TIME_OFF_VISIT_TYPE), gte(visits.visitDate, week.start), lt(visits.visitDate, shiftDay(week.end, 1))));
    for (const r of rows) if (r.id) out.set(r.id, (out.get(r.id) ?? new Set<string>()).add(String(r.day)));
  }
  return out;
}

// ── Reminders ────────────────────────────────────────────────────────────

/**
 * Claims a reminder: true the first time for this person, kind and day, false on every later try. Call it
 * before sending (a crash after it loses one reminder, never doubles one).
 */
export async function claimReminder(userId: string, kind: ReminderKind, day: string, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const rows = await d.insert(visitReminderStamps).values({ userId, kind, day }).onConflictDoNothing().returning({ id: visitReminderStamps.userId });
  return rows.length > 0;
}

/** Gives a claim back when nothing was sent (nobody to reach), so a later try can send. */
export async function releaseReminder(userId: string, kind: ReminderKind, day: string, db?: Db) {
  const d = db ?? await appDb();
  await d.delete(visitReminderStamps).where(and(eq(visitReminderStamps.userId, userId), eq(visitReminderStamps.kind, kind), eq(visitReminderStamps.day, day)));
}

export async function reminderSent(userId: string, kind: ReminderKind, day: string, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const rows = await d.select({ id: visitReminderStamps.userId }).from(visitReminderStamps)
    .where(and(eq(visitReminderStamps.userId, userId), eq(visitReminderStamps.kind, kind), eq(visitReminderStamps.day, day))).limit(1);
  return rows.length > 0;
}

/**
 * Makes sure a branch has a day tracking began (without touching its rules), so a customer given an override before
 * the branch set its Level rhythms still has a steady first due day. Does nothing when the branch already has one.
 */
export async function ensureTracking(location: string, today: string, by: string, db?: Db) {
  const d = db ?? await appDb();
  await d.insert(visitCadenceSettings).values({ location, trackingSince: today, updatedBy: by }).onConflictDoNothing();
}
