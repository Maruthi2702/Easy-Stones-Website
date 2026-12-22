import { EMAIL_KINDS, kindLabel } from '../../utils/emailLog';
import type { EmailSummary, Recipient } from './emailLogApi';

/** The Email log screen's own rules (pure; tested in emailLogView.test.ts). Server rules live in src/utils/emailLog.ts. */

const pad = (n: number) => String(n).padStart(2, '0');
/** A local day as YYYY-MM-DD (the calendar picker's string). */
export const localDay = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The instants a local day covers: from ≤ sent < to. Built from the parts so a daylight-saving day is 23 or 25 hours long, not 24. */
export function dayRange(day: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return { from: new Date(y, mo - 1, d).toISOString(), to: new Date(y, mo - 1, d + 1).toISOString() };
}

const DAY_FORMAT = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const TIME_FORMAT = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const STAMP_FORMAT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** "Today", "Yesterday", "Mon, Dec 21", or "All days". */
export function dayLabel(day: string, today: string): string {
  if (!day) return 'All days';
  if (day === today) return 'Today';
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!parts) return day;
  const date = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  const before = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, Number(today.slice(8, 10)) - 1);
  return localDay(before) === day ? 'Yesterday' : DAY_FORMAT.format(date);
}

/** The time a row shows: just the time inside one day, the date too across all days. */
export const timeLabel = (iso: string, withDate: boolean): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return (withDate ? STAMP_FORMAT : TIME_FORMAT).format(d);
};

const KEPT_FORMAT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
/** "Kept until Jan 21, 2027." under an opened message ('' when the date is missing or not a date). */
export const keptUntilLabel = (iso: string | null | undefined): string => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? `Kept until ${KEPT_FORMAT.format(d)}.` : '';
};

/** How many addresses a list row spells out before "+N"; the rest are in the tooltip and the opened email. */
export const RECIPIENTS_SHOWN = 2;

/** The people a row shows: the first few, how many more, and all of them as one line for a tooltip. */
export function recipientsSummary(recipients: Recipient[], max = RECIPIENTS_SHOWN): { shown: Recipient[]; more: number; all: string } {
  const shown = recipients.slice(0, max);
  return { shown, more: recipients.length - shown.length, all: recipients.map(r => `${r.address}${r.role === 'cc' ? ' (cc)' : ''}`).join(', ') };
}

export type Filters = { day: string; kind: string; result: string; search: string };
export const startingFilters = (today: string): Filters => ({ day: today, kind: '', result: '', search: '' });

/** How many of the panel's filters are set (the Filters badge); the search box is not one. */
export const activeCount = (f: Filters, today: string): number => (f.day !== today ? 1 : 0) + (f.kind ? 1 : 0) + (f.result ? 1 : 0);
export const isFiltered = (f: Filters): boolean => Boolean(f.kind || f.result || f.search.trim());

export type Tile = { id: string; label: string; count: number; filter: { kind: string; result: string }; bad?: boolean };

/**
 * The summary tiles: All emails, one per feature that sent something in this day and search (plus the one picked, even at 0, so it
 * can be switched off), then Failed. A tile is also a filter.
 */
export function tilesFor(summary: EmailSummary, f: Pick<Filters, 'kind' | 'result'>): Tile[] {
  const tiles: Tile[] = [{ id: 'all', label: 'All emails', count: summary.total, filter: { kind: '', result: '' } }];
  for (const k of EMAIL_KINDS) {
    const count = summary.byKind[k.id] ?? 0;
    if (count > 0 || f.kind === k.id) tiles.push({ id: k.id, label: k.label, count, filter: { kind: k.id, result: '' } });
  }
  tiles.push({ id: 'failed', label: 'Failed', count: summary.failed, filter: { kind: '', result: 'failed' }, bad: true });
  return tiles;
}

/** Which tile is lit: Failed when that result is picked, else the feature, else All. */
export const litTile = (f: Pick<Filters, 'kind' | 'result'>): string => (f.result === 'failed' && !f.kind ? 'failed' : f.kind || (f.result ? '' : 'all'));

export { kindLabel };
