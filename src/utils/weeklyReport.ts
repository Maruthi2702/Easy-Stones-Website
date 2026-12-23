/**
 * Weekly Report (2026-12-22; rules in docs/WEEKLY_REPORT_RULES.md). Pure rules shared by the server (src/routes/weeklyReports.ts,
 * src/services/weeklyReports.ts, the draft and reminder jobs) and the screen (src/features/weeklyReport/): no database, no DOM.
 *
 *   The week     Sunday to Saturday (the app's own week, `WEEK_STARTS_ON`) on the person's BRANCH clock, never the viewer's.
 *   Due          Saturday 11:59 PM on that clock. Sent after it is "Sent late". A week that is over can still be sent.
 *   Access       three switches on a role (Users & Roles → Weekly Report), nobody holds them until an admin ticks them, and no
 *                role's name is ever read: Write my own / See my team's / See everyone's. Without all three, no route exists (404).
 *   Who reads    your own (Write), your team's (See my team's: the branch's people plus whoever has you as "Reports to"), or all.
 *   Facts        the week's numbers and the log lines they came from, built by code (src/db/weeklyReports/facts.ts). Claude only
 *                writes words about them; every number comes from here.
 */
import { shiftDay, weekBounds, isValidISO } from '../components/shared/calendar/calendarDates.ts';
import { ALL_PEOPLE, inTeam, teammatesOf } from './teamScope.ts';
import type { Loose } from '../types/records.ts';

export const WEEKLY_REPORT = {
  /** Write my own: the page, the report, the draft and Send. */
  WRITE: 'write_weekly_report',
  /** See my team's: the people on the viewer's branches and the people who report to the viewer. */
  TEAM: 'view_team_weekly_reports',
  /** See everyone's. */
  ALL: 'view_all_weekly_reports'
} as const;
export const WEEKLY_REPORT_KEYS: readonly string[] = Object.values(WEEKLY_REPORT);

type Who = { permissions?: readonly string[] | null } | null | undefined;
const has = (user: Who, key: string) => Boolean(user?.permissions?.includes(key));

export const canWriteWeeklyReport = (user: Who) => has(user, WEEKLY_REPORT.WRITE);
export const canSeeTeamReports = (user: Who) => has(user, WEEKLY_REPORT.TEAM);
export const canSeeAllReports = (user: Who) => has(user, WEEKLY_REPORT.ALL);
/** Any one of the three opens the page; with none, every route answers 404 so the feature's existence isn't confirmed. */
export const canOpenWeeklyReport = (user: Who) => canWriteWeeklyReport(user) || canSeeTeamReports(user) || canSeeAllReports(user);

/** Whose reports a viewer may read: everyone, or a set of staff ids (always including themselves when they write their own). */
export type Readable = typeof ALL_PEOPLE | ReadonlySet<string>;

/**
 * `staff` rows carry `_id` / `id`, `location`, `assignedLocations` and `reportsToId` (the server's directory). The team is the
 * branch's people (teamScope.ts: by the REP's branch) plus anyone who names the viewer as "Reports to".
 */
export function readableBy(viewer: Loose | null | undefined, staff: readonly Loose[]): Readable {
  if (canSeeAllReports(viewer)) return ALL_PEOPLE;
  const me = String(viewer?.id ?? viewer?._id ?? '');
  const ids = new Set<string>();
  if (canSeeTeamReports(viewer)) {
    const team = teammatesOf(viewer, staff as Loose[]);
    if (team === ALL_PEOPLE) return ALL_PEOPLE;
    for (const id of team) ids.add(id);
    for (const p of staff) if (me && String(p.reportsToId ?? '') === me) ids.add(String(p.id ?? p._id));
  }
  if (me && canWriteWeeklyReport(viewer)) ids.add(me);
  else ids.delete(me);
  return ids;
}

/** Whether a viewer may open `ownerId`'s report. A report you may not read is a 404, never a 403. */
export const mayReadReport = (viewer: Loose | null | undefined, ownerId: unknown, staff: readonly Loose[]) =>
  inTeam(readableBy(viewer, staff), ownerId);

/** Only the person it belongs to writes it (the Write switch); a manager reads, never edits. */
export const mayWriteReport = (viewer: Loose | null | undefined, ownerId: unknown) =>
  canWriteWeeklyReport(viewer) && Boolean(ownerId) && String(viewer?.id ?? viewer?._id ?? '') === String(ownerId);

// ── The week ─────────────────────────────────────────────────────────────

export type Week = { start: string; end: string };

export const weekOf = (day: string): Week | null => (isValidISO(day) ? weekBounds(day) : null);
export const isWeekStart = (day: unknown): day is string => typeof day === 'string' && weekOf(day)?.start === day;
export const nextWeekOf = (w: Week): Week => ({ start: shiftDay(w.start, 7), end: shiftDay(w.end, 7) });
export const previousWeekOf = (w: Week): Week => ({ start: shiftDay(w.start, -7), end: shiftDay(w.end, -7) });

/** The day it is on a clock (YYYY-MM-DD). */
export const dayInZone = (now: Date, zone: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** How far a zone's wall clock is ahead of UTC at an instant, in ms. */
export function zoneOffsetMs(zone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(at).reduce<Record<string, string>>((acc, p) => { if (p.type !== 'literal') acc[p.type] = p.value; return acc; }, {});
  const wall = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
  return wall - Math.floor(at.getTime() / 1000) * 1000;
}

/** The instant a zone's clock reads `day` `time` (HH:MM:SS). Daylight saving is the platform's, never ours. */
export function zonedInstant(day: string, time: string, zone: string): Date {
  const target = Date.parse(`${day}T${time}Z`);
  let guess = target;
  for (let i = 0; i < 4; i++) {
    const next = target - zoneOffsetMs(zone, new Date(guess));
    if (next === guess) break;
    guess = next;
  }
  return new Date(guess);
}

/** The week that holds today on a clock. */
export const currentWeek = (now: Date, zone: string): Week => weekOf(dayInZone(now, zone))!;

/** The last moment that is still on time: Saturday 11:59:59.999 PM on the branch's clock. */
export const dueInstant = (week: Week, zone: string): Date => new Date(zonedInstant(shiftDay(week.end, 1), '00:00:00', zone).getTime() - 1);

/** Sent after the deadline. */
export const isLate = (sentAt: Date, week: Week, zone: string) => sentAt.getTime() > dueInstant(week, zone).getTime();

/** The first instant of the week on the branch's clock, and the first instant after it (the week's range as instants). */
export const weekInstants = (week: Week, zone: string) => ({
  from: zonedInstant(week.start, '00:00:00', zone),
  to: zonedInstant(shiftDay(week.end, 1), '00:00:00', zone)
});

/** A person has no report to write for a week that hasn't started. */
export const isFutureWeek = (week: Week, now: Date, zone: string) => week.start > dayInZone(now, zone);

/** Mon–Fri of a week (the days Personal Time Off counts against). */
export const workdaysOf = (week: Week): string[] =>
  Array.from({ length: 7 }, (_, i) => shiftDay(week.start, i)).filter((d) => { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); return w >= 1 && w <= 5; });

/** On leave: Personal Time Off logged on every workday. Such a week is left out of "Not sent" and never nagged. */
export const isOnLeave = (daysOff: Iterable<string>, week: Week): boolean => {
  const off = new Set(daysOff);
  return workdaysOf(week).every((d) => off.has(d));
};

// ── Where a report stands ────────────────────────────────────────────────

/** What the manager's table shows for one person's week. */
export type Standing = 'sent' | 'late' | 'overdue' | 'draft' | 'open' | 'leave';
export const STANDING_LABEL: Record<Standing, string> = {
  sent: 'Sent', late: 'Sent late', overdue: 'Not sent', draft: 'In progress', open: 'Not started', leave: 'On leave'
};

export function standingOf(
  { report, onLeave, now, due }: { report: { status: string; sentLate?: boolean } | null; onLeave: boolean; now: Date; due: Date }
): Standing {
  if (report?.status === 'sent') return report.sentLate ? 'late' : 'sent';
  if (onLeave) return 'leave';
  if (now.getTime() > due.getTime()) return 'overdue';
  return report ? 'draft' : 'open';
}

/** Tiles of the manager's table: how many of each, ignoring people on leave in "expected". */
export type TeamCounts = { expected: number; sent: number; late: number; overdue: number; pending: number; leave: number; read: number };
export function teamCounts(rows: readonly { standing: Standing; read: boolean }[]): TeamCounts {
  const c: TeamCounts = { expected: 0, sent: 0, late: 0, overdue: 0, pending: 0, leave: 0, read: 0 };
  for (const r of rows) {
    if (r.standing === 'leave') { c.leave++; continue; }
    c.expected++;
    if (r.standing === 'sent') c.sent++;
    else if (r.standing === 'late') c.late++;
    else if (r.standing === 'overdue') c.overdue++;
    else c.pending++;
    if (r.read && (r.standing === 'sent' || r.standing === 'late')) c.read++;
  }
  return c;
}

// ── The five sections ────────────────────────────────────────────────────

export const SECTION_IDS = ['accomplished', 'plan', 'activities', 'issues', 'ideas'] as const;
export type SectionId = typeof SECTION_IDS[number];

export const SECTIONS: readonly { id: SectionId; title: string; hint: string }[] = [
  { id: 'accomplished', title: 'What I accomplished', hint: 'The week in a few points' },
  { id: 'plan', title: 'Plan for next week', hint: 'Where you are going and who you will see' },
  { id: 'activities', title: 'Sales activities, opportunities, customer updates', hint: 'One point per customer' },
  { id: 'issues', title: 'Operational issues and recommendations', hint: 'Lost sales, delivery, stock, quality, pricing' },
  { id: 'ideas', title: 'Ideas', hint: 'Suggestions to try. Only the ones you keep are sent' }
];
export const sectionTitle = (id: SectionId) => SECTIONS.find((s) => s.id === id)!.title;

/**
 * What a point came from: a log line the point cites, written `<kind>:<id>`.
 *   v visit · r resource placed · f follow-up closed · p multifamily lead taken · l lost sale
 *   s calendar entry next week · d follow-up due next week · c customer overdue on the visit schedule
 */
export const REF_KINDS = ['v', 'r', 'f', 'p', 'l', 's', 'd', 'c'] as const;
export type RefKind = typeof REF_KINDS[number];
export const REF_PATTERN = /^[vrfplsdc]:[A-Za-z0-9_-]{1,40}$/;

/** Which log lines each section may cite. Ideas cite nothing. */
export const SECTION_REFS: Record<SectionId, readonly RefKind[]> = {
  accomplished: ['v', 'r', 'f'],
  plan: ['s', 'd', 'c'],
  activities: ['v', 'r', 'f', 'p'],
  issues: ['l', 'v'],
  ideas: []
};

export const POINT_TEXT_MAX = 1200;
export const SECTION_POINTS_MAX = 40;
/** The most AI points kept in a section (the rep can add more by hand). */
export const AI_POINTS_MAX: Record<SectionId, number> = { accomplished: 6, plan: 8, activities: 40, issues: 8, ideas: 3 };

export type PointOrigin = 'ai' | 'facts' | 'rep';
export type Point = {
  id: string;
  text: string;
  /** The log lines this point came from (`REF_KINDS`); a rep's own point may cite none. */
  refs: string[];
  /** The one customer a point is about (section 3), when it is. */
  customerId?: string;
  origin: PointOrigin;
  /** The rep changed the words, so a refresh keeps it. */
  edited?: boolean;
  /** Ideas only: sent when true. A suggestion starts false. */
  kept?: boolean;
};
export type Sections = Record<SectionId, Point[]>;
export const emptySections = (): Sections => ({ accomplished: [], plan: [], activities: [], issues: [], ideas: [] });

// ── The week's facts ─────────────────────────────────────────────────────

export type FactCustomer = { name: string; city: string };
export type FactVisit = { ref: string; id: string; customerId: string; day: string; type: string; label: string; contact: string; notes: string; outcome: string; followUp: string; followUpDate: string };
export type FactResource = { ref: string; id: string; customerId: string; day: string; type: string; label: string; family: string; qty: number; title: string };
export type FactFollowUpDone = { ref: string; visitId: string; customerId: string; doneOn: string; note: string; outcome: string };
export type FactLead = { ref: string; id: string; title: string; city: string; day: string };
export type FactLostSale = { ref: string; id: string; customerId: string; customerName: string; product: string; reason: string; competitor: string; valueCents: number | null; day: string; notes: string };
export type FactCalendar = { ref: string; id: string; customerId: string; day: string; time: string; type: string; notes: string };
export type FactFollowUpDue = { ref: string; visitId: string; customerId: string; dueOn: string; note: string; overdue: boolean };
export type FactOverdue = { ref: string; customerId: string; dueOn: string; daysOverdue: number; level: string };
export type FactNumbers = {
  visitsTotal: number;
  visitsByType: { type: string; label: string; count: number }[];
  customersSeen: number;
  newCustomers: number;
  displaysPlaced: number;
  bindersPlaced: number;
  followUpsClosed: number;
};
/** Month-to-date sales and goal from the last SPS upload (never live: `asOf` says which upload). */
export type FactSales = { month: string; monthName: string; salesCents: number; goalCents: number | null; asOf: string };

export type Facts = {
  version: 1;
  builtAt: string;
  week: Week;
  nextWeek: Week;
  branch: string;
  zone: string;
  person: { id: string; name: string };
  /** Personal Time Off days in the week (named on the report; left out of every count). */
  timeOff: string[];
  onLeave: boolean;
  numbers: FactNumbers;
  sales: FactSales | null;
  customers: Record<string, FactCustomer>;
  visits: FactVisit[];
  resources: FactResource[];
  followUpsClosed: FactFollowUpDone[];
  leads: FactLead[];
  lostSales: FactLostSale[];
  next: { calendar: FactCalendar[]; followUpsDue: FactFollowUpDue[]; overdueCustomers: FactOverdue[] };
  /** How many of each list were left out because the week was too big to carry whole. */
  omitted: Partial<Record<'visits' | 'resources' | 'followUpsClosed' | 'leads' | 'lostSales' | 'calendar' | 'followUpsDue' | 'overdueCustomers', number>>;
};

export const emptyFacts = (week: Week, person: { id: string; name: string }, branch = '', zone = 'America/Los_Angeles', builtAt = new Date(0).toISOString()): Facts => ({
  version: 1, builtAt, week, nextWeek: nextWeekOf(week), branch, zone, person, timeOff: [], onLeave: false,
  numbers: { visitsTotal: 0, visitsByType: [], customersSeen: 0, newCustomers: 0, displaysPlaced: 0, bindersPlaced: 0, followUpsClosed: 0 },
  sales: null, customers: {}, visits: [], resources: [], followUpsClosed: [], leads: [], lostSales: [],
  next: { calendar: [], followUpsDue: [], overdueCustomers: [] }, omitted: {}
});

/**
 * A short fingerprint of what the log held when the draft was written, so the page can say "3 new things since this draft" without
 * comparing every line. Counts and the newest ids only: cheap, and good enough to say "your log has changed".
 */
export const factsSignature = (f: Pick<Facts, 'visits' | 'resources' | 'followUpsClosed' | 'leads' | 'lostSales' | 'next'>): string =>
  [f.visits.length, f.resources.length, f.followUpsClosed.length, f.leads.length, f.lostSales.length, f.next.calendar.length, f.next.followUpsDue.length,
    f.visits.map((v) => v.id).sort().slice(-3).join(','), f.visits.map((v) => `${v.notes.length}.${v.outcome.length}`).join('')].join('|');

// ── Limits and wording shared by both sides ──────────────────────────────

/** A reopen needs a reason (kept in the log and shown to the manager). */
export const REOPEN_REASON_MIN = 5;
export const REOPEN_REASON_MAX = 200;
export const cleanReason = (raw: unknown): string => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, REOPEN_REASON_MAX);
export const reasonProblem = (reason: string): string | null => (reason.length < REOPEN_REASON_MIN ? 'Say why you are reopening it (a few words).' : null);

/** A send that began and never finished is retried after this (the claim goes stale). */
export const SEND_CLAIM_MS = 2 * 60_000;
/** A draft still "running" this long after it started is treated as failed (the job never answered). */
export const DRAFT_STALE_MS = 90_000;
