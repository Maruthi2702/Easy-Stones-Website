/**
 * The words of the visit schedule's reminders (src/utils/visitCadence.ts), and when each one is worth sending.
 * Three messages, all short:
 *   first   — a rep's list for the week, on the branch's first reminder day;
 *   later   — only what is left and not yet on the rep's calendar, on a later reminder day;
 *   manual  — a manager's Remind: the same list, said to come from them;
 *   summary — last week by rep, to managers, on the branch's summary day.
 * The email and the push carry the same facts; the push is one line (the title is always "Easy Surfaces").
 */
import type { Week, WeekSummary } from './visitCadence.ts';
import { MONTH_SHORT } from '../components/shared/calendar/calendarDates.ts';

/** Where a tap on the push opens: the Dashboard, whose Visits tab holds the "Visits due" panel. */
export const VISITS_PATH = '/sales?tab=dashboard';

export type ReminderKind = 'first' | 'later' | 'manual';
export type ReminderItem = { company: string; status: 'overdue' | 'due' | 'done'; daysOverdue: number; dueOn: string; plannedOn: string };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clip = (s: string, n = 220) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

const dayWords = (iso: string) => {
  const [, m, d] = iso.split('-').map(Number);
  return m && d ? `${MONTH_SHORT[m - 1]} ${d}` : iso;
};
export const weekLabel = (week: Week) => `${dayWords(week.start)} – ${dayWords(week.end)}`;

/** Whether this reminder is worth sending: the first when anything is left, a later one when something is left that isn't planned, a manager's when anything is left. */
export const worthSending = (kind: ReminderKind, s: WeekSummary) => (kind === 'later' ? s.unplanned > 0 : s.left > 0);

/** What a reminder lists: everything still owed, and for a later one only what is not on the calendar. Overdue first, longest first. */
export const itemsFor = (kind: ReminderKind, items: readonly ReminderItem[]) =>
  items.filter((i) => i.status !== 'done' && (kind !== 'later' || !i.plannedOn))
    .sort((a, b) => Number(b.status === 'overdue') - Number(a.status === 'overdue') || b.daysOverdue - a.daysOverdue || a.dueOn.localeCompare(b.dueOn) || a.company.localeCompare(b.company));

const rowSub = (i: ReminderItem) =>
  `${i.status === 'overdue' ? `Overdue ${plural(i.daysOverdue, 'day')}` : `Due ${dayWords(i.dueOn)}`}${i.plannedOn ? ` · planned ${dayWords(i.plannedOn)}` : ' · not on your calendar'}`;

export type VisitWords = { title: string; body: string; subject: string; headline: string; intro: string; rows: { title: string; sub: string }[]; more: number; button: string };

const MAX_ROWS = 15;

export function repWords(input: { kind: ReminderKind; summary: WeekSummary; items: readonly ReminderItem[]; byName?: string }): VisitWords {
  const { kind, summary: s } = input;
  const list = itemsFor(kind, input.items);
  const over = list.filter((i) => i.status === 'overdue').length;
  const first = `${plural(s.left, 'customer')} to visit this week`;
  const body = kind === 'first'
    ? `${first}.${s.overdue ? ` ${s.overdue} ${s.overdue === 1 ? 'is' : 'are'} overdue.` : ''} Tap to plan your week.`
    : kind === 'later'
      ? `${plural(s.left, 'customer')} still to visit.${s.unplanned ? ` ${s.unplanned} ${s.unplanned === 1 ? 'is' : 'are'} not on your calendar yet.` : ''}`
      : `${input.byName || 'Your manager'} asked you to check your visits: ${plural(s.left, 'customer')} still to visit${s.overdue ? `, ${s.overdue} overdue` : ''}.`;
  return {
    title: 'Easy Surfaces',
    body: clip(body),
    subject: kind === 'later' ? `${plural(s.left, 'customer')} still to visit this week` : kind === 'manual' ? 'Your visits this week' : `${first}`,
    headline: kind === 'first' ? first.replace(/^./, (c) => c.toUpperCase()) : kind === 'later' ? `${plural(s.unplanned || s.left, 'customer')} still to plan` : 'Your visits this week',
    intro: kind === 'manual' && input.byName ? `${input.byName} asked you to look at your visits. ${over ? `${over} ${over === 1 ? 'is' : 'are'} overdue. ` : ''}Plan them on your calendar so none slip.`
      : kind === 'later' ? 'These are still to visit and not on your calendar yet.' : `${s.done} of ${s.target} done so far${s.overdue ? `, ${s.overdue} overdue` : ''}. Plan the rest on your calendar so none slip.`,
    rows: list.slice(0, MAX_ROWS).map((i) => ({ title: i.company, sub: rowSub(i) })),
    more: Math.max(0, list.length - MAX_ROWS),
    button: 'Open Visits due'
  };
}

export type SummaryPerson = { name: string; done: number; target: number; onLeave: boolean; missed: readonly string[] };

/** A manager's weekly summary: last week's result for the team and who missed which customers. */
export function summaryWords(input: { branch: string; week: Week; people: readonly SummaryPerson[] }): VisitWords {
  const live = input.people.filter((p) => !p.onLeave);
  const done = live.reduce((n, p) => n + p.done, 0), target = live.reduce((n, p) => n + p.target, 0);
  const rows = input.people.map((p) => ({
    title: p.name,
    sub: p.onLeave ? 'On leave' : `${p.done} of ${p.target}${p.missed.length ? ` · missed ${p.missed.slice(0, 4).join(', ')}${p.missed.length > 4 ? ` and ${p.missed.length - 4} more` : ''}` : ''}`
  }));
  const missed = live.reduce((n, p) => n + p.missed.length, 0);
  return {
    title: `Weekly visits · ${input.branch}`,
    body: clip(`${done} of ${target} visits done last week.${missed ? ` ${plural(missed, 'customer')} missed.` : ''}`),
    subject: `Weekly visits · ${input.branch}: ${done} of ${target} done last week`,
    headline: `${done} of ${target} visits done last week`,
    intro: `${input.branch}, ${weekLabel(input.week)}.${missed ? ` ${plural(missed, 'customer')} were not visited.` : ' Everyone on the list was visited.'}`,
    rows, more: 0, button: 'Open Visits due'
  };
}
