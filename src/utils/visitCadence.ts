import type { Loose } from '../types/records.ts';
/**
 * Visit schedule (2026-11-30, on `feat/visit-schedule`; claude.ai artifact **Weekly Visit Targets**,
 * https://claude.ai/artifact/2x9HNqHf2CSxc4yvZXfUDB — the owner's answers on it set every rule here).
 * Shared by the server and the screens.
 *
 * Each **branch** says how often a customer of each **Level** is visited (a rhythm in whole weeks, or not
 * tracked); a customer's own **override** wins over the Level's rule. From that and the customer's last
 * in-person visit comes a **weekly list** (Sunday–Saturday, `WEEK_STARTS_ON`): who is due, who is done, who
 * is overdue — and the rep's weekly number ("9 of 12") is just that list counted.
 *
 *   • Which rule: the customer's branch (owner: the branch knows how it treats its accounts; a customer's rep
 *     changes often). A level with no rule, or a branch with none, is simply not tracked.
 *   • Which visits count: in-person types only (`isInPersonType`); a visit by anyone ticks the customer off.
 *   • Due day: last in-person visit before the week + the rhythm. A customer never visited, or whose due day
 *     fell before the branch started tracking, gets a first due day spread over its first rhythm
 *     (`spreadOffset`), so week one is not one giant backlog.
 *   • The week's list is fixed from the last visit **before** Sunday, so ticking customers off never
 *     shrinks the target. Overdue = due before today and not visited this week.
 *   • Planned = on the rep's calendar for the rest of the week. It quiets the later reminder but is **not**
 *     done until a visit is logged (owner's pick).
 *   • Time off: a rep who logged Personal Time Off on all five workdays is On leave that week — no
 *     reminders, shown as On leave instead of missing. A partial week changes nothing but the day a
 *     reminder falls on (it goes the next working day).
 */
import { shiftDay, weekBounds } from '../components/shared/calendar/calendarDates.ts';
import { statusMeta } from './customerList.ts';
import { OFFICE_CUSTOMER_TYPE } from './officeAccounts.ts';
import { viewerLocations, ALL_PEOPLE } from './teamScope.ts';
import { canSetVisitSchedule } from './customerAccess.ts';

/** The rhythms a branch can pick, in whole weeks. */
export const CADENCE_WEEKS: readonly number[] = Object.freeze([1, 2, 3, 4, 6, 8, 12]);
export const LEVELS = Object.freeze([1, 2, 3, 4] as const);
export type Level = 1 | 2 | 3 | 4;
/** A rhythm in weeks, or null = not tracked. */
export type Weeks = number | null;
/** One branch's rule for each Level. A level missing here is not tracked. */
export type Rules = Partial<Record<Level, Weeks>>;
export type Override = { mode: 'every' | 'none'; weeks: Weeks; until: string };

export const MIN_REASON = 5;
export const MAX_REASON = 200;
export const REMINDER_KINDS = ['first', 'later'] as const;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (v: unknown): v is string => typeof v === 'string' && ISO.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
export const isWeeks = (n: unknown): n is number => typeof n === 'number' && CADENCE_WEEKS.includes(n);

/** Whole days from `a` to `b` (negative when b is earlier). */
export const diffDays = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** The customer's Level 1–4 from its stored text ("Level - 2"); anything else counts as Level 3, as the Route Planner does. */
export const levelOf = (level: unknown): Level => {
  const n = parseInt(String(level ?? '').match(/\d+/)?.[0] ?? '', 10);
  return n >= 1 && n <= 4 ? (n as Level) : 3;
};

/** Whether a customer is on the weekly lists at all: active, not closed out, not an office account. */
export const isTrackable = (c: { isActive?: boolean | null; status?: string | null; customerType?: string | null }) =>
  c.isActive !== false && !statusMeta(c.status).closed && c.customerType !== OFFICE_CUSTOMER_TYPE;

// ── The rhythm ───────────────────────────────────────────────────────────

/** An override is live until its `until` day has passed (blank = no end). */
export const overrideLive = (ov: Override | null | undefined, today: string) => Boolean(ov) && (!ov!.until || today <= ov!.until);

export type Rhythm = { weeks: Weeks; source: 'override' | 'level' | 'none' };

/** What a customer's rhythm is today and why. */
export function rhythmFor(level: unknown, rules: Rules | null | undefined, override: Override | null | undefined, today: string): Rhythm {
  if (overrideLive(override, today)) return { weeks: override!.mode === 'none' ? null : override!.weeks, source: 'override' };
  const w = rules?.[levelOf(level)];
  return typeof w === 'number' ? { weeks: w, source: 'level' } : { weeks: null, source: 'none' };
}

/** The wording for a rhythm: "Every week", "Every 4 weeks", "Not tracked". */
export const weeksLabel = (w: Weeks) => (w == null ? 'Not tracked' : w === 1 ? 'Every week' : `Every ${w} weeks`);

// ── Reading what a person typed ──────────────────────────────────────────

/** A branch's four rhythms from a request body: each Level 1–4 a number from the list, or null / "off". */
export function readRules(raw: unknown): { ok: true; rules: Record<Level, Weeks> } | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, message: 'Send a rhythm for each Level.' };
  const out = {} as Record<Level, Weeks>;
  for (const level of LEVELS) {
    const v = (raw as Loose)[level];
    if (v === null || v === undefined || v === '' || v === 'off') { out[level] = null; continue; }
    const n = Number(v);
    if (!isWeeks(n)) return { ok: false, message: `Level ${level}: pick ${CADENCE_WEEKS.join(', ')} weeks, or Not tracked.` };
    out[level] = n;
  }
  return { ok: true, rules: out };
}

/** The weekdays reminders go out (0 = Sunday … 6 = Saturday), without repeats, in order; none = no reminders. */
export function readReminderDays(raw: unknown): { ok: true; days: number[] } | { ok: false; message: string } {
  if (!Array.isArray(raw)) return { ok: false, message: 'Send the days reminders go out.' };
  const days = [...new Set(raw.map(Number))];
  if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return { ok: false, message: 'Reminder days are 0 (Sunday) to 6 (Saturday).' };
  return { ok: true, days: days.sort((a, b) => a - b) };
}

/** The manager summary's weekday (0–6), or null for off. */
export function readSummaryDay(raw: unknown): { ok: true; day: number | null } | { ok: false; message: string } {
  if (raw === null || raw === undefined || raw === '' || raw === 'off') return { ok: true, day: null };
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 6 ? { ok: true, day: n } : { ok: false, message: 'The summary day is 0 (Sunday) to 6 (Saturday), or off.' };
}

/** An override from a request body: Custom (weeks from the list) or Not tracked, an optional end day not in the past, and a reason. */
export function readOverride(raw: unknown, today: string): { ok: true; override: Override; reason: string } | { ok: false; message: string } {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Loose;
  if (b.mode !== 'every' && b.mode !== 'none') return { ok: false, message: 'Pick Custom or Not tracked.' };
  let weeks: Weeks = null;
  if (b.mode === 'every') {
    const n = Number(b.weeks);
    if (!isWeeks(n)) return { ok: false, message: `Pick ${CADENCE_WEEKS.join(', ')} weeks.` };
    weeks = n;
  }
  const until = b.until === undefined || b.until === null ? '' : String(b.until);
  if (until && !isDay(until)) return { ok: false, message: 'The end day isn’t a real date.' };
  if (until && until < today) return { ok: false, message: 'The end day is already past.' };
  const reason = String(b.reason ?? '').trim();
  if (reason.length < MIN_REASON) return { ok: false, message: `Add a reason of at least ${MIN_REASON} characters.` };
  if (reason.length > MAX_REASON) return { ok: false, message: `Keep the reason under ${MAX_REASON} characters.` };
  return { ok: true, override: { mode: b.mode, weeks, until }, reason };
}

// ── Who may change a branch ──────────────────────────────────────────────

/** Changing a branch's rules, or a customer at it, needs the switch and the branch among your assigned locations (All locations reaches any). */
export const mayChangeScheduleAt = (user: Loose | null | undefined, location: string) => {
  if (!canSetVisitSchedule(user) || !location) return false;
  const mine = viewerLocations(user);
  return mine === ALL_PEOPLE || mine.includes(location);
};

// ── Due days and the weekly list ─────────────────────────────────────────

/** A steady number from 0 to span−1 for a customer id (FNV-1a), so the same customer always lands on the same day. */
export function spreadOffset(id: string, span: number): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return span > 0 ? h % span : 0;
}

/**
 * The day a customer's next visit is due: its last in-person visit + the rhythm. With no visit, or one so old
 * that the due day was already before the branch began tracking, the first due day is spread over the first rhythm.
 */
export function dueDay(input: { last: string; weeks: number; trackingSince: string; id: string }): string {
  const span = input.weeks * 7;
  if (input.last) {
    const due = shiftDay(input.last, span);
    if (!input.trackingSince || due >= input.trackingSince) return due;
  }
  return shiftDay(input.trackingSince || input.last || '1970-01-01', spreadOffset(input.id, span));
}

export type Week = { start: string; end: string };
export const weekOf = (day: string): Week => weekBounds(day) ?? { start: day, end: day };
export const previousWeek = (w: Week): Week => ({ start: shiftDay(w.start, -7), end: shiftDay(w.end, -7) });

export type WeekStatus = 'off' | 'notdue' | 'done' | 'due' | 'overdue';
export type WeekFact = { id: string; status: WeekStatus; dueOn: string; daysOverdue: number; plannedOn: string };

/**
 * One customer's place in a week. `lastBefore` is the last in-person visit before the week began, `visitedIn`
 * whether one fell inside it, `plannedOn` the day of the rep's calendar entry (blank when none). `today` is the
 * day the question is asked on (the week's last day for a week that is over).
 */
export function weekFact(
  input: { id: string; weeks: Weeks; lastBefore: string; visitedIn: boolean; plannedOn?: string },
  week: Week, today: string, trackingSince: string
): WeekFact {
  const base = { id: input.id, dueOn: '', daysOverdue: 0, plannedOn: '' };
  if (input.weeks == null) return { ...base, status: 'off' };
  const dueOn = dueDay({ last: input.lastBefore, weeks: input.weeks, trackingSince, id: input.id });
  if (dueOn > week.end) return { ...base, dueOn, status: 'notdue' };
  if (input.visitedIn) return { ...base, dueOn, status: 'done' };
  const late = dueOn < today ? diffDays(dueOn, today) : 0;
  return { id: input.id, dueOn, status: late > 0 ? 'overdue' : 'due', daysOverdue: late, plannedOn: input.plannedOn ?? '' };
}

export type WeekSummary = { target: number; done: number; overdue: number; planned: number; left: number; unplanned: number };

/** A rep's number: customers on the week's list, how many are done, overdue, and still to go (planned or not). */
export function summarize(facts: readonly WeekFact[]): WeekSummary {
  const onList = facts.filter((f) => f.status === 'done' || f.status === 'due' || f.status === 'overdue');
  const left = onList.filter((f) => f.status !== 'done');
  return {
    target: onList.length,
    done: onList.length - left.length,
    overdue: left.filter((f) => f.status === 'overdue').length,
    planned: left.filter((f) => f.plannedOn).length,
    left: left.length,
    unplanned: left.filter((f) => !f.plannedOn).length
  };
}

// ── Time off ─────────────────────────────────────────────────────────────

const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
/** Monday–Friday of the week. */
export const workdaysOf = (week: Week): string[] =>
  Array.from({ length: 7 }, (_, i) => shiftDay(week.start, i)).filter((d) => { const w = weekdayOf(d); return w >= 1 && w <= 5; });

/** On leave: Personal Time Off logged on every workday of the week. */
export const onLeave = (daysOff: Iterable<string>, week: Week) => {
  const off = new Set(daysOff);
  return workdaysOf(week).every((d) => off.has(d));
};

/** The date inside the week that falls on a weekday (0 = Sunday … 6 = Saturday). */
export const dateForWeekday = (week: Week, weekday: number): string =>
  Array.from({ length: 7 }, (_, i) => shiftDay(week.start, i)).find((d) => weekdayOf(d) === weekday) ?? week.start;

/** The day a reminder due on `day` actually goes: that day, or — when it is time off — the next Monday–Friday that isn't; null when the week has none left. */
export function reminderDayFor(day: string, daysOff: ReadonlySet<string>, week: Week): string | null {
  if (!daysOff.has(day)) return day;
  for (let d = shiftDay(day, 1); d <= week.end; d = shiftDay(d, 1)) {
    const w = weekdayOf(d);
    if (w >= 1 && w <= 5 && !daysOff.has(d)) return d;
  }
  return null;
}

/**
 * What a branch's reminder days mean today: 'first' on the week's first reminder day (the week's list), 'later'
 * on any other (only what is left), null when today isn't one. `daysOff` moves a day that falls on time off.
 */
export function reminderToday(days: readonly number[], today: string, daysOff: ReadonlySet<string> = new Set()): 'first' | 'later' | null {
  if (!days.length) return null;
  const week = weekOf(today);
  const sends = [...days].sort((a, b) => a - b).map((d) => reminderDayFor(dateForWeekday(week, d), daysOff, week));
  const at = sends.indexOf(today);
  if (at < 0) return null;
  return at === 0 ? 'first' : 'later';
}
