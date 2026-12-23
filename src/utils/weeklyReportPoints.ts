/**
 * Weekly Report points (2026-12-22; docs/WEEKLY_REPORT_RULES.md): cleaning what the screen sends, what a delete remembers, the
 * "Refresh from my log keeps my edits" merge, the facts-only draft shown when Claude is down or slow, and the code-written
 * "by the numbers" line. Pure; tested in weeklyReportPoints.test.ts.
 */
import { MONTH_SHORT } from '../components/shared/calendar/calendarDates.ts';
import {
  AI_POINTS_MAX, POINT_TEXT_MAX, REF_PATTERN, SECTION_IDS, SECTION_POINTS_MAX, SECTION_REFS, emptySections
} from './weeklyReport.ts';
import type { FactNumbers, Facts, Point, PointOrigin, SectionId, Sections } from './weeklyReport.ts';

// ── Words ────────────────────────────────────────────────────────────────

/** One line of plain text: control characters and zero-width marks out, runs of space and new lines folded, cut to `max`. */
export const cleanText = (raw: unknown, max = POINT_TEXT_MAX): string =>
  String(raw ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** "Mon Dec 15". */
export const dayName = (iso: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return `${WEEKDAY[d.getUTCDay()]} ${MONTH_SHORT[d.getUTCMonth()]} ${d.getUTCDate()}`;
};
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
export const money = (cents: number) => `$${Math.round(cents / 100).toLocaleString('en-US')}`;

/**
 * The line under "What I accomplished", written by code from the counts (never by Claude):
 * "12 visits (7 Showroom, 3 Jobsite, 2 Call) to 9 customers · 1 new customer · 2 displays and 6 binders placed · 4 follow-ups closed"
 */
export function numbersLine(n: FactNumbers): string {
  const parts: string[] = [];
  if (!n.visitsTotal) parts.push('No visits logged');
  else {
    const by = n.visitsByType.map((t) => `${t.count} ${t.label}`).join(', ');
    parts.push(`${plural(n.visitsTotal, 'visit')}${by ? ` (${by})` : ''} to ${plural(n.customersSeen, 'customer')}`);
  }
  if (n.newCustomers) parts.push(`${plural(n.newCustomers, 'new customer')}`);
  const placed = [n.displaysPlaced ? plural(n.displaysPlaced, 'display') : '', n.bindersPlaced ? plural(n.bindersPlaced, 'binder') : ''].filter(Boolean);
  if (placed.length) parts.push(`${placed.join(' and ')} placed`);
  if (n.followUpsClosed) parts.push(`${plural(n.followUpsClosed, 'follow-up')} closed`);
  return parts.join(' · ');
}

/** "June sales $84,200 of $120,000 goal (70%), as of the SPS upload on Dec 21". */
export function salesLine(s: Facts['sales']): string {
  if (!s) return '';
  const base = `${s.monthName} sales ${money(s.salesCents)}`;
  const goal = s.goalCents != null && s.goalCents > 0 ? ` of ${money(s.goalCents)} goal (${Math.round((s.salesCents / s.goalCents) * 100)}%)` : '';
  return `${base}${goal}, as of the SPS upload on ${dayName(s.asOf)}`;
}

// ── Points ───────────────────────────────────────────────────────────────

export const newPointId = (): string => `p${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const ORIGINS: readonly PointOrigin[] = ['ai', 'facts', 'rep'];

/** What identifies a point for "the rep deleted this one": the lines it cites, else the first words. */
export const signatureOf = (p: Pick<Point, 'refs' | 'text'>): string =>
  p.refs.length ? [...new Set(p.refs)].sort().join('|') : `t:${cleanText(p.text, 80).toLowerCase()}`;

/** Every point the screen sends, made safe to store: ids, words, refs of the right shape, origins we know. */
export function cleanSection(raw: unknown, section: SectionId): Point[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Point[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const text = cleanText(r.text);
    if (!text) continue;
    let id = typeof r.id === 'string' && ID.test(r.id) ? r.id : newPointId();
    if (seen.has(id)) id = newPointId();
    seen.add(id);
    const allowed = SECTION_REFS[section];
    const refs = [...new Set(Array.isArray(r.refs) ? r.refs.filter((x): x is string => typeof x === 'string' && REF_PATTERN.test(x) && allowed.includes(x[0] as never)) : [])].slice(0, 30);
    const point: Point = { id, text, refs, origin: ORIGINS.includes(r.origin as PointOrigin) ? (r.origin as PointOrigin) : 'rep' };
    if (typeof r.customerId === 'string' && ID.test(r.customerId)) point.customerId = r.customerId;
    if (r.edited === true) point.edited = true;
    if (section === 'ideas') point.kept = r.kept === true;
    out.push(point);
    if (out.length >= SECTION_POINTS_MAX) break;
  }
  return out;
}

export function cleanSections(raw: unknown): Sections {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = emptySections();
  for (const id of SECTION_IDS) out[id] = cleanSection(src[id], id);
  return out;
}

/** A stored value read back (a row made before a field existed, or hand-edited): always the five lists. */
export const readSections = (raw: unknown): Sections => cleanSections(raw);

export const pointCount = (s: Sections): number => SECTION_IDS.reduce((n, id) => n + s[id].length, 0);
/** The first four sections hold the report; ideas alone don't make one. */
export const hasContent = (s: Sections): boolean => (['accomplished', 'plan', 'activities', 'issues'] as const).some((id) => s[id].length > 0);

/** What goes out: everything in sections 1–4 and only the ideas the rep kept. */
export function sectionsToSend(s: Sections): Sections {
  return { ...s, ideas: s.ideas.filter((p) => p.kept) };
}

/**
 * The rep's save, made safe against what is stored. The client may change words, order, ideas' Keep, delete and add — never a
 * point's origin or what it cites (an AI point stays an AI point; a point added by hand starts as the rep's, citing only lines the
 * week really holds). Changing the words of an AI point marks it edited so a refresh keeps it. Deleting an AI / facts point
 * remembers it (`dismissed`) so a refresh doesn't bring it back.
 */
export function applyEdit(prev: Sections, raw: unknown, dismissed: readonly string[], knownRefs: ReadonlySet<string>): { sections: Sections; dismissed: string[] } {
  const next = cleanSections(raw);
  const gone = new Set(dismissed);
  const out = emptySections();
  for (const id of SECTION_IDS) {
    const before = new Map(prev[id].map((p) => [p.id, p]));
    const sent = new Set<string>();
    out[id] = next[id].map((p) => {
      sent.add(p.id);
      const was = before.get(p.id);
      if (was) {
        const changed = was.text !== p.text;
        const point: Point = { id: was.id, text: p.text, refs: was.refs, origin: was.origin };
        if (was.customerId) point.customerId = was.customerId;
        if (was.edited || changed) point.edited = true;
        if (id === 'ideas') point.kept = p.kept === true;
        return point;
      }
      const refs = p.refs.filter((r) => knownRefs.has(r));
      const point: Point = { id: p.id, text: p.text, refs, origin: refs.length ? 'facts' : 'rep' };
      if (p.customerId) point.customerId = p.customerId;
      if (id === 'ideas') point.kept = true; // an idea the rep wrote is theirs to send
      return point;
    });
    for (const p of prev[id]) if (!sent.has(p.id) && p.origin !== 'rep') gone.add(signatureOf(p));
  }
  return { sections: out, dismissed: [...gone].slice(-400) };
}

/** Whether a point is the rep's to keep through a refresh: written, reworded, or an idea they kept. */
const isKept = (p: Point, id: SectionId) => p.origin === 'rep' || p.edited === true || (id === 'ideas' && p.kept === true);

/**
 * "Refresh from my log keeps my edits": the points the rep wrote, reworded or kept stay as they are; the untouched AI / facts
 * points are replaced by the new draft, minus anything the rep deleted before, anything a kept point already says (it cites the
 * same lines, or it is the same customer in section 3), and minus repeats. The rep's points come first, the new draft below.
 */
export function mergeRefresh(current: Sections, fresh: Sections, dismissed: readonly string[]): Sections {
  const gone = new Set(dismissed);
  const out = emptySections();
  for (const id of SECTION_IDS) {
    const keep = current[id].filter((p) => isKept(p, id));
    const covered = new Set(keep.flatMap((p) => p.refs));
    const signatures = new Set(keep.map(signatureOf));
    const customers = new Set(keep.map((p) => p.customerId).filter(Boolean));
    const add: Point[] = [];
    for (const p of fresh[id]) {
      const sig = signatureOf(p);
      if (gone.has(sig) || signatures.has(sig)) continue;
      if (p.refs.length && p.refs.every((r) => covered.has(r))) continue;
      if (id === 'activities' && p.customerId && customers.has(p.customerId)) continue;
      signatures.add(sig);
      add.push(p);
    }
    out[id] = [...keep, ...add].slice(0, SECTION_POINTS_MAX);
  }
  return out;
}

// ── The facts-only draft (Claude down, slow or not set up) ───────────────

const nameOf = (f: Facts, customerId: string) => f.customers[customerId]?.name || 'a customer';
const fact = (id: string, text: string, refs: string[], customerId?: string): Point => ({ id, text: cleanText(text), refs, origin: 'facts', ...(customerId ? { customerId } : {}) });

/**
 * The week's facts under the five headings, written by code (no AI): what the log holds, so a rep who didn't wait for Claude
 * still has a report to work from. Every point cites its log lines, and there are no ideas.
 */
export function factsDraft(f: Facts, makeId: () => string = newPointId): Sections {
  const s = emptySections();

  // 1. Accomplished: one point per visit type, then what was placed and closed.
  const byType = new Map<string, Facts['visits']>();
  for (const v of f.visits) byType.set(v.label || v.type, [...(byType.get(v.label || v.type) ?? []), v]);
  for (const [label, list] of byType) {
    const names = [...new Set(list.map((v) => nameOf(f, v.customerId)))];
    const shown = names.slice(0, 4).join(', ');
    s.accomplished.push(fact(makeId(), `${plural(list.length, label.toLowerCase().includes('visit') ? label : `${label} visit`)}: ${shown}${names.length > 4 ? `, and ${names.length - 4} more` : ''}.`, list.map((v) => v.ref).slice(0, 30)));
  }
  if (f.resources.length) {
    const d = f.numbers.displaysPlaced, b = f.numbers.bindersPlaced;
    const what = [d ? plural(d, 'display') : '', b ? plural(b, 'binder') : ''].filter(Boolean).join(' and ') || plural(f.resources.length, 'resource');
    s.accomplished.push(fact(makeId(), `Placed ${what}.`, f.resources.map((r) => r.ref).slice(0, 30)));
  }
  if (f.followUpsClosed.length) s.accomplished.push(fact(makeId(), `Closed ${plural(f.followUpsClosed.length, 'follow-up')}.`, f.followUpsClosed.map((x) => x.ref).slice(0, 30)));

  // 2. Plan for next week: the calendar, follow-ups due, customers overdue on the schedule.
  for (const c of f.next.calendar) s.plan.push(fact(makeId(), `${dayName(c.day)}${c.time ? ` ${c.time}` : ''}: ${c.type || 'Visit'} with ${nameOf(f, c.customerId)}${c.notes ? ` — ${clip(c.notes, 120)}` : ''}.`, [c.ref], c.customerId));
  for (const d of f.next.followUpsDue) s.plan.push(fact(makeId(), `${d.overdue ? 'Overdue follow-up' : 'Follow up'} with ${nameOf(f, d.customerId)} (due ${dayName(d.dueOn)})${d.note ? `: ${clip(d.note, 140)}` : ''}.`, [d.ref], d.customerId));
  for (const o of f.next.overdueCustomers) s.plan.push(fact(makeId(), `${nameOf(f, o.customerId)} is ${o.daysOverdue > 0 ? `${plural(o.daysOverdue, 'day')} overdue` : 'due'} for a visit (was due ${dayName(o.dueOn)}).`, [o.ref], o.customerId));

  // 3. Activities: one point per customer, its visits in order.
  const perCustomer = new Map<string, Facts['visits']>();
  for (const v of f.visits) perCustomer.set(v.customerId, [...(perCustomer.get(v.customerId) ?? []), v]);
  for (const [customerId, list] of perCustomer) {
    const text = list.map((v) => `${dayName(v.day)} ${v.label || v.type}${v.notes ? `: ${clip(v.notes, 220)}` : ''}${v.outcome ? ` Outcome: ${clip(v.outcome, 140)}` : ''}`).join(' · ');
    s.activities.push(fact(makeId(), `${nameOf(f, customerId)} — ${text}`, list.map((v) => v.ref), customerId));
  }
  for (const l of f.leads) s.activities.push(fact(makeId(), `Took the multifamily lead “${clip(l.title, 90)}”${l.city ? ` in ${l.city}` : ''} (${dayName(l.day)}).`, [l.ref]));

  // 4. Issues: lost sales.
  for (const l of f.lostSales) {
    const value = l.valueCents != null && l.valueCents > 0 ? ` (${money(l.valueCents)})` : '';
    const bits = [l.reason ? `reason: ${l.reason}` : '', l.competitor ? `went to ${l.competitor}` : ''].filter(Boolean).join('; ');
    s.issues.push(fact(makeId(), `Lost sale: ${l.customerName || nameOf(f, l.customerId)} — ${l.product}${value}${bits ? `; ${bits}` : ''}.`, [l.ref], l.customerId || undefined));
  }
  for (const id of SECTION_IDS) s[id] = s[id].slice(0, SECTION_POINTS_MAX);
  return s;
}

/**
 * Customers the rep saw this week that no point in "Sales activities" mentions, with a one-tap line the screen offers
 * ("Not mentioned yet: Acme · Bob's Tile"). The line is the same one the facts-only draft writes.
 */
export function unmentionedCustomers(sections: Sections, f: Facts, makeId: () => string = newPointId): { customerId: string; name: string; point: Point }[] {
  const said = new Set(sections.activities.flatMap((p) => [p.customerId ?? '', ...p.refs]));
  const draft = factsDraft(f, makeId).activities;
  return draft
    .filter((p) => p.customerId && !said.has(p.customerId) && !p.refs.some((r) => said.has(r)))
    .map((p) => ({ customerId: p.customerId!, name: nameOf(f, p.customerId!), point: p }));
}

/** The customers a set of refs belongs to, for the "one customer" check on an AI point. */
export function customersOfRefs(f: Facts, refs: readonly string[]): Set<string> {
  const lookup = new Map<string, string>();
  for (const v of f.visits) lookup.set(v.ref, v.customerId);
  for (const r of f.resources) lookup.set(r.ref, r.customerId);
  for (const x of f.followUpsClosed) lookup.set(x.ref, x.customerId);
  for (const l of f.lostSales) if (l.customerId) lookup.set(l.ref, l.customerId);
  for (const c of f.next.calendar) lookup.set(c.ref, c.customerId);
  for (const d of f.next.followUpsDue) lookup.set(d.ref, d.customerId);
  for (const o of f.next.overdueCustomers) lookup.set(o.ref, o.customerId);
  return new Set(refs.map((r) => lookup.get(r)).filter((x): x is string => Boolean(x)));
}

/** Every log line the week holds, as refs (what a point may cite, and what a new point's refs are checked against). */
export function knownRefsOf(f: Facts): Set<string> {
  return new Set([
    ...f.visits.map((x) => x.ref), ...f.resources.map((x) => x.ref), ...f.followUpsClosed.map((x) => x.ref), ...f.leads.map((x) => x.ref),
    ...f.lostSales.map((x) => x.ref), ...f.next.calendar.map((x) => x.ref), ...f.next.followUpsDue.map((x) => x.ref), ...f.next.overdueCustomers.map((x) => x.ref)
  ]);
}

export { AI_POINTS_MAX };
