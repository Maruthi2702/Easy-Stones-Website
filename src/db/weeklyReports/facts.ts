/**
 * The week's facts for one person's Weekly Report (rules: src/utils/weeklyReport.ts `Facts`; docs/WEEKLY_REPORT_RULES.md).
 * Reads the Postgres tables directly, like workDays.ts: this area has no MongoDB copy. Everything is THE PERSON'S OWN: their visits
 * (`created_by_id`), resources they placed, follow-ups they closed, leads they took, lost sales they logged, their calendar. The
 * Daily Report (the branch's sheet) is never read. Every count here is made by code from the full lists; the lists carried on
 * are capped for size and say how many were left out.
 *
 *   Days     visits, resources, calendar entries and follow-ups are stored as plain days / local clock times, so the week is just
 *            the two day strings. Moments (a new customer's created time, a lost sale's time, a lead's history) are read against
 *            the week's two instants on the person's BRANCH clock (`weekInstants`), so a 11:58 PM Saturday sale is in the week and a
 *            12:01 AM Sunday one is not.
 *   Left out Personal Time Off (named on the report, not counted), the in-office admin day, and visits to an office account.
 */
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, sql } from 'drizzle-orm';
import type { Db } from '../copy/plan.ts';
import { appDb } from '../appDb.ts';
import { customers, resources, schedules, visits } from '../schema/customers.ts';
import { lostSales } from '../schema/misc.ts';
import { projectLeads } from '../schema/projectLeads.ts';
import { resourceTypes, visitTypes } from '../schema/reference.ts';
import * as goalsData from '../salesGoals/index.ts';
import { shiftDay, MONTH_NAMES } from '../../components/shared/calendar/calendarDates.ts';
import { dayInZone, emptyFacts, nextWeekOf, weekInstants, isOnLeave } from '../../utils/weeklyReport.ts';
import type { FactCustomer, Facts, Week } from '../../utils/weeklyReport.ts';
import { TIME_OFF_VISIT_TYPE } from '../../utils/locationTracking.ts';
import { OFFICE_CUSTOMER_TYPE, isOfficeVisitType } from '../../utils/officeAccounts.ts';
import { modaKindOf } from '../../utils/modaTotals.ts';
import { matchReportReps } from '../../utils/salesGoals.ts';
import { isSalesRep } from '../../utils/salesReps.ts';
import { cleanText } from '../../utils/weeklyReportPoints.ts';
import type { Loose } from '../../types/records.ts';

/** How much of each list is carried (the numbers always count everything). */
export const CAPS = { visits: 400, resources: 100, followUpsClosed: 100, leads: 50, lostSales: 60, calendar: 100, followUpsDue: 60, overdueCustomers: 60 } as const;
/** A follow-up due this long before next week is too old to be a plan. */
export const DUE_LOOKBACK_DAYS = 60;
const NOTE_KEPT = 2000;

export type FactsPerson = {
  id: string; name: string; /** What a lead's history may call them (Display Name, username). */ names: string[]; branch: string; zone: string;
  /** The staff record the visit schedule reads (`_id`, location, assignedLocations…). */ doc: Loose;
};

export type FactsDeps = {
  db?: Db;
  /** The staff directory with permissions, for matching the SPS report's name to this person. */
  staff?: Loose[];
  /** The visit schedule's list for next week (src/services/visitWeek.ts `personWeeks`); injected so this file has no server imports. */
  nextWeekList?: (person: FactsPerson, week: Week, now: Date) => Promise<Facts['next']['overdueCustomers']>;
};

const companyOf = (c: { company: string; contactName: string }) => cleanText(c.company || c.contactName || 'Unknown customer', 120);
const clock12 = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return '';
  return `${h! % 12 || 12}:${String(m).padStart(2, '0')} ${h! < 12 ? 'AM' : 'PM'}`;
};
const cap = <T>(list: T[], max: number, key: keyof Facts['omitted'], omitted: Facts['omitted']): T[] => {
  if (list.length > max) omitted[key] = list.length - max;
  return list.slice(0, max);
};

export async function buildFacts(person: FactsPerson, week: Week, now: Date, deps: FactsDeps = {}): Promise<Facts> {
  const d = deps.db ?? await appDb();
  const next = nextWeekOf(week);
  const { from, to } = weekInstants(week, person.zone);
  const facts = emptyFacts(week, { id: person.id, name: person.name }, person.branch, person.zone, now.toISOString());
  const customersSeen = new Map<string, FactCustomer>();
  const remember = (id: string | null, c: { company: string; contactName: string; city: string }) => { if (id) customersSeen.set(id, { name: companyOf(c), city: cleanText(c.city, 60) }); };

  const customerCols = { company: customers.company, contactName: customers.contactName, city: customers.city, customerType: customers.customerType };
  const [labels, resourceLabels, visitRows, resourceRows, newCustomerRows, closedRows, leadRows, lostRows, calendarRows, dueRows] = await Promise.all([
    d.select({ name: visitTypes.name, label: visitTypes.label }).from(visitTypes),
    d.select({ name: resourceTypes.name, label: resourceTypes.label, family: resourceTypes.family }).from(resourceTypes),
    d.select({ id: visits.id, customerId: visits.customerId, day: visits.visitDate, type: visits.visitType, contact: visits.customerContactName, notes: visits.notes, outcome: visits.outcome, followUp: visits.followUp, followUpDate: visits.followUpDate, ...customerCols })
      .from(visits).innerJoin(customers, eq(customers.id, visits.customerId))
      .where(and(eq(visits.createdById, person.id), gte(visits.visitDate, week.start), lte(visits.visitDate, week.end)))
      .orderBy(asc(visits.visitDate), asc(visits.createdAt), asc(visits.id)),
    d.select({ id: resources.id, customerId: resources.customerId, day: resources.resourceDate, type: resources.resourceType, title: resources.title, qty: resources.qty, ...customerCols })
      .from(resources).innerJoin(customers, eq(customers.id, resources.customerId))
      .where(and(eq(resources.uploadedById, person.id), gte(resources.resourceDate, week.start), lte(resources.resourceDate, week.end)))
      .orderBy(asc(resources.resourceDate), asc(resources.id)),
    d.select({ id: customers.id, customerType: customers.customerType }).from(customers)
      .where(and(eq(customers.createdById, person.id), gte(customers.createdAt, from), lt(customers.createdAt, to))),
    d.select({ id: visits.id, customerId: visits.customerId, doneOn: visits.followUpDoneOn, note: visits.followUp, outcome: visits.followUpOutcome, ...customerCols })
      .from(visits).innerJoin(customers, eq(customers.id, visits.customerId))
      .where(and(eq(visits.followUpDoneById, person.id), isNotNull(visits.followUpDoneAt), gte(visits.followUpDoneOn, week.start), lte(visits.followUpDoneOn, week.end)))
      .orderBy(asc(visits.followUpDoneOn), asc(visits.id)),
    d.select({ id: projectLeads.id, title: projectLeads.title, city: projectLeads.city, history: projectLeads.history }).from(projectLeads)
      .where(sql`${projectLeads.history}::text like '%Took this lead%'`),
    d.select({ id: lostSales.id, customerId: lostSales.customerId, customerName: lostSales.customerName, product: lostSales.productName, reason: lostSales.reason, competitor: lostSales.competitorName, value: lostSales.totalLostValue, notes: lostSales.notes, lostAt: lostSales.lostAt })
      .from(lostSales).where(and(eq(lostSales.salesRepId, person.id), gte(lostSales.lostAt, from), lt(lostSales.lostAt, to))).orderBy(asc(lostSales.lostAt), asc(lostSales.id)),
    d.select({ id: schedules.id, customerId: schedules.customerId, at: schedules.startsAt, type: schedules.activityType, notes: schedules.notes, ...customerCols })
      .from(schedules).leftJoin(customers, eq(customers.id, schedules.customerId))
      .where(and(eq(schedules.userId, person.id), sql`${schedules.status} <> 'Cancelled'`, gte(schedules.startsAt, `${next.start} 00:00:00`), lt(schedules.startsAt, `${shiftDay(next.end, 1)} 00:00:00`)))
      .orderBy(asc(schedules.startsAt), asc(schedules.id)),
    d.select({ id: visits.id, customerId: visits.customerId, dueOn: sql<string>`coalesce(${visits.followUpDate}, ${visits.visitDate})::text`, note: visits.followUp, ...customerCols })
      .from(visits).innerJoin(customers, eq(customers.id, visits.customerId))
      .where(and(eq(visits.createdById, person.id), isNull(visits.followUpDoneAt),
        sql`(${visits.followUp} <> '' or ${visits.followUpDate} is not null)`,
        sql`coalesce(${visits.followUpDate}, ${visits.visitDate}) <= ${next.end}::date`,
        sql`coalesce(${visits.followUpDate}, ${visits.visitDate}) >= ${shiftDay(next.start, -DUE_LOOKBACK_DAYS)}::date`))
      .orderBy(sql`coalesce(${visits.followUpDate}, ${visits.visitDate})`, asc(visits.id))
  ]);

  const visitLabel = new Map(labels.map((l) => [l.name, l.label]));
  const resourceInfo = new Map(resourceLabels.map((r) => [r.name, r]));

  // ── Visits: Personal Time Off is named, office work is left out, the rest is counted ──
  const timeOff = new Set<string>();
  const counted = visitRows.filter((v) => {
    if (v.type === TIME_OFF_VISIT_TYPE) { timeOff.add(v.day); return false; }
    return !isOfficeVisitType(v.type) && v.customerType !== OFFICE_CUSTOMER_TYPE;
  });
  facts.timeOff = [...timeOff].sort();
  facts.onLeave = isOnLeave(timeOff, week);
  const byType = new Map<string, number>();
  for (const v of counted) byType.set(v.type, (byType.get(v.type) ?? 0) + 1);
  facts.numbers.visitsTotal = counted.length;
  facts.numbers.visitsByType = [...byType].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([type, count]) => ({ type, label: visitLabel.get(type) ?? type, count }));
  facts.numbers.customersSeen = new Set(counted.map((v) => v.customerId)).size;
  facts.visits = cap(counted.map((v) => {
    remember(v.customerId, v);
    return {
      ref: `v:${v.id}`, id: v.id, customerId: v.customerId, day: v.day, type: v.type, label: visitLabel.get(v.type) ?? v.type, contact: cleanText(v.contact, 80),
      notes: cleanText(v.notes, NOTE_KEPT), outcome: cleanText(v.outcome, NOTE_KEPT), followUp: cleanText(v.followUp, 600), followUpDate: v.followUpDate ?? ''
    };
  }), CAPS.visits, 'visits', facts.omitted);

  // ── Resources placed ──
  const placed = resourceRows.filter((r) => r.customerType !== OFFICE_CUSTOMER_TYPE);
  for (const r of placed) {
    const kind = modaKindOf(resourceInfo.get(r.type ?? '')?.family);
    const qty = r.qty ?? 1;
    if (kind === 'display') facts.numbers.displaysPlaced += qty;
    else if (kind === 'binders') facts.numbers.bindersPlaced += qty;
  }
  facts.resources = cap(placed.map((r) => {
    remember(r.customerId, r);
    const info = resourceInfo.get(r.type ?? '');
    return { ref: `r:${r.id}`, id: r.id, customerId: r.customerId, day: r.day ?? week.start, type: r.type ?? '', label: info?.label ?? r.type ?? 'Resource', family: info?.family ?? 'other', qty: r.qty ?? 1, title: cleanText(r.title, 120) };
  }), CAPS.resources, 'resources', facts.omitted);

  facts.numbers.newCustomers = newCustomerRows.filter((c) => c.customerType !== OFFICE_CUSTOMER_TYPE).length;

  // ── Follow-ups closed ──
  const closed = closedRows.filter((r) => r.customerType !== OFFICE_CUSTOMER_TYPE);
  facts.numbers.followUpsClosed = closed.length;
  facts.followUpsClosed = cap(closed.map((r) => {
    remember(r.customerId, r);
    return { ref: `f:${r.id}`, visitId: r.id, customerId: r.customerId, doneOn: r.doneOn ?? week.end, note: cleanText(r.note, 300), outcome: cleanText(r.outcome, 600) };
  }), CAPS.followUpsClosed, 'followUpsClosed', facts.omitted);

  // ── Multifamily leads this person took in the week ──
  const mine = new Set(person.names.map((n) => n.trim().toLowerCase()).filter(Boolean));
  const taken: Facts['leads'] = [];
  for (const l of leadRows) {
    const lines = Array.isArray(l.history) ? (l.history as { at?: string; by?: string; event?: string }[]) : [];
    const line = lines.filter((h) => h.event === 'Took this lead' && mine.has(String(h.by ?? '').trim().toLowerCase()) && h.at && new Date(h.at) >= from && new Date(h.at) < to).pop();
    if (line) taken.push({ ref: `p:${l.id}`, id: l.id, title: cleanText(l.title, 160), city: cleanText(l.city, 60), day: dayInZone(new Date(line.at!), person.zone) });
  }
  facts.leads = cap(taken.sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id)), CAPS.leads, 'leads', facts.omitted);

  // ── Lost sales they logged ──
  facts.lostSales = cap(lostRows.map((l) => {
    const value = l.value == null ? null : Math.round(Number(l.value) * 100);
    if (l.customerId && !customersSeen.has(l.customerId)) customersSeen.set(l.customerId, { name: cleanText(l.customerName, 120), city: '' });
    return {
      ref: `l:${l.id}`, id: l.id, customerId: l.customerId ?? '', customerName: cleanText(l.customerName, 120), product: cleanText(l.product, 120), reason: cleanText(l.reason, 120),
      competitor: cleanText(l.competitor, 100), valueCents: value != null && Number.isFinite(value) ? value : null, day: dayInZone(l.lostAt, person.zone), notes: cleanText(l.notes, 600)
    };
  }), CAPS.lostSales, 'lostSales', facts.omitted);

  // ── Next week: calendar, follow-ups due, customers due on the visit schedule ──
  facts.next.calendar = cap(calendarRows.flatMap((c) => {
    if (c.customerId) remember(c.customerId, { company: c.company ?? '', contactName: c.contactName ?? '', city: c.city ?? '' });
    return [{ ref: `s:${c.id}`, id: c.id, customerId: c.customerId ?? '', day: String(c.at).slice(0, 10), time: clock12(String(c.at).slice(11, 16)), type: cleanText(c.type, 30), notes: cleanText(c.notes, 300) }];
  }), CAPS.calendar, 'calendar', facts.omitted);
  facts.next.followUpsDue = cap(dueRows.filter((r) => r.customerType !== OFFICE_CUSTOMER_TYPE).map((r) => {
    remember(r.customerId, r);
    return { ref: `d:${r.id}`, visitId: r.id, customerId: r.customerId, dueOn: r.dueOn, note: cleanText(r.note, 300), overdue: r.dueOn < next.start };
  }), CAPS.followUpsDue, 'followUpsDue', facts.omitted);

  if (deps.nextWeekList && !facts.onLeave) {
    const list = await deps.nextWeekList(person, next, now);
    const ids = list.map((x) => x.customerId).filter((id) => !customersSeen.has(id));
    if (ids.length) {
      const rows = await d.select({ id: customers.id, company: customers.company, contactName: customers.contactName, city: customers.city }).from(customers).where(inArray(customers.id, ids));
      for (const r of rows) remember(r.id, r);
    }
    facts.next.overdueCustomers = cap(list.filter((x) => customersSeen.has(x.customerId)), CAPS.overdueCustomers, 'overdueCustomers', facts.omitted);
  }

  facts.customers = Object.fromEntries(customersSeen);
  facts.sales = await salesVsGoal(person, week, deps.staff ?? [], d);
  return facts;
}

/**
 * Month-to-date sales and goal, from the last SPS upload (never live): the month the week ends in, the goal this person has for
 * it, and the sales the report credits to them by name (same matching as Dashboard → Goals, a hand-made link wins). Null when no
 * goal is set for the month, there is no upload for the year, or the report doesn't name them.
 */
export async function salesVsGoal(person: FactsPerson, week: Week, staff: Loose[], d: Db): Promise<Facts['sales']> {
  const year = Number(week.end.slice(0, 4)), month = Number(week.end.slice(5, 7));
  const [goals, upload] = await Promise.all([goalsData.goalsFor(year, [person.id], d), goalsData.lastRepImport(year, d)]);
  const goal = goals.get(person.id)?.[month - 1];
  if (goal == null || !upload) return null;
  const bucket = await goalsData.salesByReportRep(year, d);
  const reps = staff.filter(isSalesRep);
  const matched = matchReportReps(reps, [...bucket.values()].map((b) => b.name));
  for (const [key, userId] of await goalsData.repLinks(d)) if (reps.some((u) => String(u._id) === userId)) matched.set(key, userId);
  let cents = 0, found = false;
  for (const [key, b] of bucket) if (matched.get(key) === person.id) { found = true; cents += b.months[month - 1] ?? 0; }
  if (!found) return null;
  return { month: `${year}-${String(month).padStart(2, '0')}`, monthName: MONTH_NAMES[month - 1]!, salesCents: cents, goalCents: goal, asOf: dayInZone(upload.importedAt, person.zone) };
}

/**
 * How many real visits a person logged in a week (Personal Time Off, the in-office admin day and office accounts left out): the
 * cheap question behind "you haven't sent last week's report" and "is it worth drafting this week". No lists, no notes.
 */
export async function activityCount(userId: string, week: Week, db?: Db): Promise<number> {
  const d = db ?? await appDb();
  const rows = await d.select({ type: visits.visitType, customerType: customers.customerType }).from(visits).innerJoin(customers, eq(customers.id, visits.customerId))
    .where(and(eq(visits.createdById, userId), gte(visits.visitDate, week.start), lte(visits.visitDate, week.end)));
  return rows.filter((r) => r.type !== TIME_OFF_VISIT_TYPE && !isOfficeVisitType(r.type) && r.customerType !== OFFICE_CUSTOMER_TYPE).length;
}
