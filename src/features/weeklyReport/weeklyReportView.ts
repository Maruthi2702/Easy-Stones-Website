import { formatRangeText, shiftDay } from '../../components/shared/calendar/calendarDates';
import { SECTIONS } from '../../utils/weeklyReport';
import type { Facts, Point, SectionId, Sections, Standing, Week } from '../../utils/weeklyReport';
import { customersOfRefs, dayName, newPointId } from '../../utils/weeklyReportPoints';
import type { OpenAnswer, ReportView, TeamRow } from './weeklyReportApi';
import type { TeamCounts } from '../../utils/weeklyReport';

/** What the Weekly Report screen decides without asking the server: saving, the copy kept on the phone, editing a point, where a point came from. */

export const SAVE_DEBOUNCE_MS = 600;
export const POLL_MS = 2000;
export const POLL_GIVE_UP_MS = 100_000;
export const OFFLINE_RETRY_MS = 15_000;

export const weekHeading = (week: Week) => formatRangeText(week.start, week.end);
export const stepWeek = (start: string, by: number) => shiftDay(start, by * 7);

// ── Saving ───────────────────────────────────────────────────────────────

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'offline' | 'conflict' | 'error';

export function saveLabel(state: SaveState, savedAt: number | null, now: number): string {
  if (state === 'dirty' || state === 'saving') return 'Saving…';
  if (state === 'offline') return 'Offline — your changes are kept on this device';
  if (state === 'conflict') return 'Changed somewhere else';
  if (state === 'error') return 'Couldn’t save — trying again';
  if (state === 'saved' && savedAt) {
    const s = Math.max(0, Math.round((now - savedAt) / 1000));
    return s < 5 ? 'Saved' : s < 60 ? `Saved ${s}s ago` : `Saved ${Math.round(s / 60)} min ago`;
  }
  return '';
}

// ── The copy kept on this device ─────────────────────────────────────────

export type LocalCopy = { sections: Sections; baseUpdatedAt: string; savedAt: string };
export type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export const localKey = (reportId: string) => `weeklyReport:v1:${reportId}`;

export function readLocalCopy(store: Store | null, reportId: string): LocalCopy | null {
  try {
    const raw = store?.getItem(localKey(reportId));
    if (!raw) return null;
    const copy = JSON.parse(raw) as Partial<LocalCopy>;
    if (!copy || typeof copy.baseUpdatedAt !== 'string' || !copy.sections || typeof copy.sections !== 'object') return null;
    return { sections: copy.sections as Sections, baseUpdatedAt: copy.baseUpdatedAt, savedAt: String(copy.savedAt || '') };
  } catch { return null; }
}
export function writeLocalCopy(store: Store | null, reportId: string, copy: LocalCopy): void {
  try { store?.setItem(localKey(reportId), JSON.stringify(copy)); } catch { /* a full or private store: the server copy still saves */ }
}
export function clearLocalCopy(store: Store | null, reportId: string): void {
  try { store?.removeItem(localKey(reportId)); } catch { /* nothing to do */ }
}

// ── Editing points ───────────────────────────────────────────────────────

const mapSection = (s: Sections, id: SectionId, fn: (list: Point[]) => Point[]): Sections => ({ ...s, [id]: fn(s[id]) });

/** New words for a point; one the writer or the log made becomes the rep's to keep (a refresh won't replace it). */
export const editPoint = (s: Sections, id: SectionId, pointId: string, text: string): Sections =>
  mapSection(s, id, (list) => list.map((p) => (p.id === pointId ? { ...p, text, ...(p.origin === 'rep' ? {} : { edited: true }) } : p)));

export const addPoint = (s: Sections, id: SectionId, text = '', makeId: () => string = newPointId, extra: Partial<Point> = {}): Sections =>
  mapSection(s, id, (list) => [...list, { id: makeId(), text, refs: [], origin: 'rep', ...extra }]);

export function removePoint(s: Sections, id: SectionId, pointId: string): { sections: Sections; removed: { point: Point; index: number } | null } {
  const index = s[id].findIndex((p) => p.id === pointId);
  if (index < 0) return { sections: s, removed: null };
  return { sections: mapSection(s, id, (list) => list.filter((p) => p.id !== pointId)), removed: { point: s[id][index]!, index } };
}
export const restorePoint = (s: Sections, id: SectionId, point: Point, index: number): Sections =>
  mapSection(s, id, (list) => (list.some((p) => p.id === point.id) ? list : [...list.slice(0, index), point, ...list.slice(index)]));

export const keepIdea = (s: Sections, pointId: string, kept: boolean): Sections =>
  mapSection(s, 'ideas', (list) => list.map((p) => (p.id === pointId ? { ...p, kept } : p)));

export const sectionsEqual = (a: Sections, b: Sections) => JSON.stringify(a) === JSON.stringify(b);
/** Points that would be dropped from the email: blank ones. */
export const withoutBlanks = (s: Sections): Sections =>
  Object.fromEntries(Object.entries(s).map(([id, list]) => [id, (list as Point[]).filter((p) => p.text.trim())])) as Sections;

// ── Where a point came from ──────────────────────────────────────────────

export type SourceLine = { ref: string; kind: string; day: string; customer: string; title: string; detail: string };
const KIND_WORD: Record<string, string> = { v: 'Visit', r: 'Placed', f: 'Follow-up closed', p: 'Lead taken', l: 'Lost sale', s: 'On your calendar', d: 'Follow-up due', c: 'Overdue for a visit' };

/** The log lines a point cites, as short rows for "Where is this from?". A line that is gone (a refresh dropped it) is left out. */
export function sourcesOf(facts: Facts | null, refs: readonly string[]): SourceLine[] {
  if (!facts) return [];
  const name = (id: string) => facts.customers[id]?.name ?? '';
  const out: SourceLine[] = [];
  for (const ref of refs) {
    const kind = ref[0]!;
    const base = { ref, kind: KIND_WORD[kind] ?? 'Log' };
    if (kind === 'v') { const v = facts.visits.find((x) => x.ref === ref); if (v) out.push({ ...base, day: dayName(v.day), customer: name(v.customerId), title: v.label || v.type, detail: [v.notes, v.outcome && `Outcome: ${v.outcome}`].filter(Boolean).join(' · ') }); }
    else if (kind === 'r') { const r = facts.resources.find((x) => x.ref === ref); if (r) out.push({ ...base, day: dayName(r.day), customer: name(r.customerId), title: `${r.label || r.type} × ${r.qty}`, detail: r.title }); }
    else if (kind === 'f') { const f = facts.followUpsClosed.find((x) => x.ref === ref); if (f) out.push({ ...base, day: dayName(f.doneOn), customer: name(f.customerId), title: f.note || 'Follow-up', detail: f.outcome }); }
    else if (kind === 'p') { const p = facts.leads.find((x) => x.ref === ref); if (p) out.push({ ...base, day: dayName(p.day), customer: p.city, title: p.title, detail: '' }); }
    else if (kind === 'l') { const l = facts.lostSales.find((x) => x.ref === ref); if (l) out.push({ ...base, day: dayName(l.day), customer: l.customerName, title: l.product, detail: [l.reason && `Reason: ${l.reason}`, l.competitor && `Competitor: ${l.competitor}`].filter(Boolean).join(' · ') }); }
    else if (kind === 's') { const s = facts.next.calendar.find((x) => x.ref === ref); if (s) out.push({ ...base, day: `${dayName(s.day)}${s.time ? ` ${s.time}` : ''}`, customer: name(s.customerId), title: s.type || 'Visit', detail: s.notes }); }
    else if (kind === 'd') { const d = facts.next.followUpsDue.find((x) => x.ref === ref); if (d) out.push({ ...base, day: dayName(d.dueOn), customer: name(d.customerId), title: d.note || 'Follow-up', detail: d.overdue ? 'Already overdue' : '' }); }
    else if (kind === 'c') { const c = facts.next.overdueCustomers.find((x) => x.ref === ref); if (c) out.push({ ...base, day: dayName(c.dueOn), customer: name(c.customerId), title: c.daysOverdue > 0 ? `${c.daysOverdue} days overdue` : 'Due', detail: c.level }); }
  }
  return out;
}

/** The badge beside a point: where its words came from, and that the rep has made them their own. */
export const originBadge = (p: Point): { label: string; tone: 'ai' | 'log' | 'you' } | null =>
  p.origin === 'rep' ? null : p.edited ? { label: 'Edited by you', tone: 'you' } : p.origin === 'ai' ? { label: 'AI draft', tone: 'ai' } : { label: 'From your log', tone: 'log' };

/** "Based on 2 visits · 1 placement": what a point rests on, in a few words (the full lines open under "Why is this here?"). */
const BASED_WORD: Record<string, [string, string]> = {
  v: ['visit', 'visits'], r: ['placement', 'placements'], f: ['closed follow-up', 'closed follow-ups'], p: ['lead', 'leads'],
  l: ['lost sale', 'lost sales'], s: ['calendar entry', 'calendar entries'], d: ['follow-up due', 'follow-ups due'], c: ['overdue customer', 'overdue customers']
};
export function basedOn(refs: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const r of refs) { const k = r[0] ?? ''; if (BASED_WORD[k]) counts.set(k, (counts.get(k) ?? 0) + 1); }
  const parts = [...counts].slice(0, 2).map(([k, n]) => `${n} ${BASED_WORD[k]![n === 1 ? 0 : 1]}`);
  return parts.length ? `Based on ${parts.join(' · ')}` : '';
}

// ── The customer lists under sections 1 and 2 ────────────────────────────

export type CustomerChip = { customerId: string; name: string; note: string; mentioned: boolean; overdue: boolean };

/** Every customer a point speaks of: named outright, or through a log line it cites. */
function mentionedIds(sections: Sections, facts: Facts): Set<string> {
  const ids = new Set<string>();
  for (const list of Object.values(sections) as Point[][]) {
    for (const p of list) {
      if (p.customerId) ids.add(p.customerId);
      for (const id of customersOfRefs(facts, p.refs)) ids.add(id);
    }
  }
  return ids;
}

/** "Customers visited": who the week's visits were with, most visits first, and whether the report says anything about them. */
export function visitedCustomers(facts: Facts, sections: Sections): CustomerChip[] {
  const counts = new Map<string, number>();
  for (const v of facts.visits) counts.set(v.customerId, (counts.get(v.customerId) ?? 0) + 1);
  const said = mentionedIds(sections, facts);
  return [...counts]
    .map(([customerId, n]) => ({ customerId, name: facts.customers[customerId]?.name ?? 'A customer', note: `${n} visit${n === 1 ? '' : 's'}`, mentioned: said.has(customerId), overdue: false }))
    .sort((a, b) => Number.parseInt(b.note, 10) - Number.parseInt(a.note, 10) || a.name.localeCompare(b.name));
}

/** "Customers to visit next week": the ones booked on the calendar (in date order), then the ones overdue on the visit schedule. */
export function nextWeekCustomers(facts: Facts, sections: Sections): CustomerChip[] {
  const said = mentionedIds(sections, facts);
  const seen = new Set<string>();
  const out: CustomerChip[] = [];
  const booked = [...facts.next.calendar].sort((a, b) => `${a.day} ${a.time}`.localeCompare(`${b.day} ${b.time}`));
  for (const c of booked) {
    if (!c.customerId || seen.has(c.customerId)) continue;
    seen.add(c.customerId);
    out.push({ customerId: c.customerId, name: facts.customers[c.customerId]?.name ?? 'A customer', note: `${dayName(c.day)}${c.time ? ` ${c.time}` : ''}`, mentioned: said.has(c.customerId), overdue: false });
  }
  for (const o of facts.next.overdueCustomers) {
    if (!o.customerId || seen.has(o.customerId)) continue;
    seen.add(o.customerId);
    out.push({ customerId: o.customerId, name: facts.customers[o.customerId]?.name ?? 'A customer', note: o.daysOverdue > 0 ? `${o.daysOverdue} day${o.daysOverdue === 1 ? '' : 's'} overdue` : 'Due', mentioned: said.has(o.customerId), overdue: true });
  }
  return out;
}

// ── Sending ──────────────────────────────────────────────────────────────

export type SendCheck = { canSend: boolean; reason: string };
/** Why Send is greyed out, in words the rep can act on. */
export function sendCheck(answer: Pick<OpenAnswer, 'problems' | 'reportsTo' | 'report'>, busy: boolean, drafting: boolean): SendCheck {
  if (answer.report.status === 'sent') return { canSend: false, reason: 'Already sent.' };
  if (drafting) return { canSend: false, reason: 'The draft is still being written.' };
  if (answer.problems.includes('no_reports_to')) return { canSend: false, reason: 'No one is set to read your report yet. Ask an admin to set “Reports to” on your account.' };
  if (answer.problems.includes('no_manager_email')) return { canSend: false, reason: `${answer.reportsTo?.name ?? 'Your manager'} has no email on file. Ask an admin to add one.` };
  if (busy) return { canSend: false, reason: '' };
  return { canSend: true, reason: '' };
}

/** Sections with nothing in them, named, for the send check ("Nothing in Plan for next week"). */
export const emptySectionTitles = (s: Sections): string[] =>
  SECTIONS.filter((x) => x.id !== 'ideas' && !s[x.id].some((p) => p.text.trim())).map((x) => x.title);

export const keptIdeas = (s: Sections) => s.ideas.filter((p) => p.kept && p.text.trim()).length;

const clock = (iso: string) => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export function sentLine(r: ReportView): string {
  if (!r.sentAt) return '';
  const to = r.recipients.to?.name ? ` to ${r.recipients.to.name}` : '';
  const read = r.readAt ? ` · Read ${clock(r.readAt)}` : r.recipients.to ? ' · Not read yet' : '';
  return `Sent ${clock(r.sentAt)}${to}${read}`;
}

/** "Due Saturday 11:59 PM", "Due in 2 days", or how late it is. */
export function dueLine(dueAt: string, now: string, status: 'draft' | 'sent'): string {
  if (status === 'sent') return '';
  const left = Date.parse(dueAt) - Date.parse(now);
  if (left <= 0) return 'Past due — it will be marked late';
  const hours = left / 3_600_000;
  if (hours < 1) return 'Due in less than an hour';
  if (hours < 24) return `Due in ${Math.round(hours)} hour${Math.round(hours) === 1 ? '' : 's'}`;
  const days = Math.floor(hours / 24);
  return days <= 1 ? 'Due tomorrow night' : `Due in ${days} days`;
}

// ── The team ─────────────────────────────────────────────────────────────

export type Tile = 'all' | 'sent' | 'late' | 'overdue' | 'pending' | 'leave';
export const TILE_OF: Record<Standing, Tile> = { sent: 'sent', late: 'late', overdue: 'overdue', draft: 'pending', open: 'pending', leave: 'leave' };
export const tileLabel: Record<Tile, string> = { all: 'Everyone', sent: 'Sent', late: 'Sent late', overdue: 'Not sent', pending: 'Not due yet', leave: 'On leave' };

export function tilesFor(c: TeamCounts, rows: readonly TeamRow[]): { id: Tile; label: string; count: number }[] {
  return [
    { id: 'all', label: tileLabel.all, count: rows.length }, { id: 'sent', label: tileLabel.sent, count: c.sent }, { id: 'late', label: tileLabel.late, count: c.late },
    { id: 'overdue', label: tileLabel.overdue, count: c.overdue }, { id: 'pending', label: tileLabel.pending, count: c.pending }, { id: 'leave', label: tileLabel.leave, count: c.leave }
  ];
}

export function filterTeam(rows: readonly TeamRow[], tile: Tile, search: string): TeamRow[] {
  const needle = search.trim().toLowerCase();
  return rows.filter((r) => (tile === 'all' || TILE_OF[r.standing] === tile) && (!needle || `${r.name} ${r.branch} ${r.reportsTo}`.toLowerCase().includes(needle)));
}

export const standingTone = (s: Standing): 'ok' | 'warn' | 'bad' | 'muted' =>
  s === 'sent' ? 'ok' : s === 'late' ? 'warn' : s === 'overdue' ? 'bad' : 'muted';
