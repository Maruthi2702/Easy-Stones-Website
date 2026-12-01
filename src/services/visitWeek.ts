import type { Loose } from '../types/records.ts';
/**
 * A week of visits for a group of reps (src/utils/visitCadence.ts), shared by the API, the reminders job and a
 * manager's Remind so they can never disagree: who owns which customers today, each one's rhythm (the branch's
 * rule for its Level, or its override), what the week's list holds, what last week's held, and whether the rep
 * was on time off. Each rep's "today" is the day on their own branch's clock.
 */
import { appDb } from '../db/appDb.ts';
import type { Db } from '../db/copy/plan.ts';
import * as data from '../db/visitCadence/index.ts';
import { branchZone } from '../config/branches.ts';
import { displayNameOf } from '../utils/salesReps.ts';
import { workLocationsOf } from '../utils/teamScope.ts';
import { onLeave, previousWeek, rhythmFor, summarize, weekFact, weekOf } from '../utils/visitCadence.ts';
import type { Week, WeekFact, WeekSummary, WeekStatus } from '../utils/visitCadence.ts';

/** The day (YYYY-MM-DD) it is on a branch's clock. */
export const dayInZone = (now: Date, zone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
export const todayAt = (branch: string, now: Date = new Date()) => dayInZone(now, branchZone(branch));
/** The hour (0–23) it is on a branch's clock. */
export const hourAt = (branch: string, now: Date = new Date()) => Number(new Intl.DateTimeFormat('en-US', { timeZone: branchZone(branch), hour: 'numeric', hourCycle: 'h23' }).format(now));

export type ItemView = {
  customerId: string; company: string; contactName: string; city: string; level: string; location: string;
  weeks: number | null; source: 'override' | 'level' | 'none'; status: WeekStatus; dueOn: string; daysOverdue: number; plannedOn: string;
};

export type PersonWeek = {
  id: string; name: string; branch: string; today: string; week: Week;
  onLeave: boolean; daysOff: string[];
  summary: WeekSummary;
  lastWeek: { target: number; done: number; onLeave: boolean; missed: string[] };
  /** The customers on this week's list, overdue first, then due, then done. */
  items: ItemView[];
  /** Customers the rep owns that are tracked but not due this week. */
  notDue: number;
};

const ORDER: Record<string, number> = { overdue: 0, due: 1, done: 2 };

/** The week for each of these staff members, in the order given. */
export async function personWeeks(people: Loose[], now: Date = new Date(), db?: Db): Promise<PersonWeek[]> {
  const d = db ?? await appDb();
  const ids = people.map((p) => String(p._id));
  const [setups, tracked] = await Promise.all([data.allBranchSetups(d), data.trackedCustomers(ids, d)]);
  const overrides = await data.overridesFor(tracked.map((c) => c.id), d);

  // People whose branch clocks say the same day share one set of queries.
  const dayOf = new Map(people.map((p) => [String(p._id), todayAt(workLocationsOf(p)[0] ?? '', now)]));
  const out = new Map<string, PersonWeek>();
  for (const today of new Set(dayOf.values())) {
    const group = people.filter((p) => dayOf.get(String(p._id)) === today);
    const week = weekOf(today), last = previousWeek(week);
    const groupIds = group.map((p) => String(p._id));
    const mine = tracked.filter((c) => groupIds.includes(c.repId));
    const customerIds = mine.map((c) => c.id);
    const [thisInputs, lastInputs, off, offLast] = await Promise.all([
      data.weekInputs(customerIds, week, today, d), data.weekInputs(customerIds, last, last.start, d),
      data.timeOffDays(groupIds, week, d), data.timeOffDays(groupIds, last, d)
    ]);

    for (const p of group) {
      const id = String(p._id);
      const facts: { c: (typeof mine)[number]; fact: WeekFact; rhythm: ReturnType<typeof rhythmFor> }[] = [];
      const lastFacts: { c: (typeof mine)[number]; fact: WeekFact }[] = [];
      for (const c of mine.filter((x) => x.repId === id)) {
        const setup = setups.get(c.location);
        const since = setup?.trackingSince || today;
        const ov = overrides.get(c.id);
        const rhythm = rhythmFor(c.level, setup?.rules, ov, today);
        const a = thisInputs.get(c.id)!, b = lastInputs.get(c.id)!;
        facts.push({ c, rhythm, fact: weekFact({ id: c.id, weeks: rhythm.weeks, lastBefore: a.lastBefore, visitedIn: a.visitedIn, plannedOn: a.plannedOn }, week, today, since) });
        lastFacts.push({ c, fact: weekFact({ id: c.id, weeks: rhythmFor(c.level, setup?.rules, ov, last.end).weeks, lastBefore: b.lastBefore, visitedIn: b.visitedIn }, last, last.end, since) });
      }
      const listed = facts.filter((x) => ORDER[x.fact.status] !== undefined);
      const lastListed = lastFacts.filter((x) => ORDER[x.fact.status] !== undefined);
      const daysOff = [...(off.get(id) ?? [])].sort();
      out.set(id, {
        id, name: displayNameOf(p), branch: workLocationsOf(p)[0] ?? '', today, week,
        onLeave: onLeave(daysOff, week), daysOff,
        summary: summarize(facts.map((x) => x.fact)),
        lastWeek: {
          target: lastListed.length, done: lastListed.filter((x) => x.fact.status === 'done').length,
          onLeave: onLeave(offLast.get(id) ?? [], last),
          missed: lastListed.filter((x) => x.fact.status !== 'done').map((x) => x.c.company).sort((x, y) => x.localeCompare(y))
        },
        items: listed.sort((x, y) => ORDER[x.fact.status]! - ORDER[y.fact.status]! || y.fact.daysOverdue - x.fact.daysOverdue || x.fact.dueOn.localeCompare(y.fact.dueOn) || x.c.company.localeCompare(y.c.company))
          .map(({ c, fact, rhythm }) => ({
            customerId: c.id, company: c.company, contactName: c.contactName, city: c.city, level: c.level, location: c.location,
            weeks: rhythm.weeks, source: rhythm.source, status: fact.status, dueOn: fact.dueOn, daysOverdue: fact.daysOverdue, plannedOn: fact.plannedOn
          })),
        notDue: facts.filter((x) => x.fact.status === 'notdue').length
      });
    }
  }
  return ids.map((id) => out.get(id)!);
}
