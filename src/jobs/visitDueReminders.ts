import * as staffData from '../db/staff/index.ts';
import * as data from '../db/visitCadence/index.ts';
import { personWeeks, hourAt, todayAt } from '../services/visitWeek.ts';
import type { PersonWeek } from '../services/visitWeek.ts';
import { deliverVisitMessage } from '../services/visitReminders.ts';
import type { ReminderSenders } from '../services/receiptReminders.ts';
import { isSalesRep } from '../utils/salesReps.ts';
import { staffWithPermissions } from '../services/rolePermissions.ts';
import { teamLocationsOf, workLocationsOf } from '../utils/teamScope.ts';
import { reminderToday } from '../utils/visitCadence.ts';
import { repWords, summaryWords, worthSending } from '../utils/visitReminders.ts';
import type { ReminderItem, SummaryPerson } from '../utils/visitReminders.ts';
import type { Loose } from '../types/records.ts';

/**
 * Visit-schedule reminders (src/utils/visitCadence.ts; claude.ai artifact "Weekly Visit Targets"). Every hour, for
 * each branch whose local time is 8:00–12:59 AM:
 *   • each rep: on the branch's reminder days, the week's list on the first one and what is left and not planned
 *     on a later one — nothing when they are on leave for the week or nothing is worth saying;
 *   • each manager on the branch's team: on the branch's summary day, last week by rep and who missed whom.
 * A reminder is claimed **before** it is sent (visit_reminder_stamps), so a second run, a second server or a crash
 * never sends one twice; a claim is given back when nobody could be reached. Email through `sendEmail`, push
 * through `sendPushToUsers` (iPhone only for now). Nothing here throws: a reminder is never part of a save.
 */
export const SEND_FROM_HOUR = 8;
export const SEND_UNTIL_HOUR = 12;

export type VisitReminderDeps = {
  findStaff?: () => Promise<Loose[]>;
  findRoles?: () => Promise<Loose[]>;
  senders?: ReminderSenders;
  /** Whether the database is up; a run before that does nothing. */
  ready?: () => boolean;
};

export type VisitReminderRun = { branches: number; reps: number; managers: number; emails: number; pushes: number; skipped?: string };

let running = false;
const STAFF_FIELDS = '_id username displayName role location assignedLocations isActive email';
const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const toItems = (w: PersonWeek): ReminderItem[] => w.items.map((i) => ({ company: i.company, status: i.status as ReminderItem['status'], daysOverdue: i.daysOverdue, dueOn: i.dueOn, plannedOn: i.plannedOn }));

export async function runVisitDueReminders(now: Date = new Date(), deps: VisitReminderDeps = {}): Promise<VisitReminderRun> {
  const out: VisitReminderRun = { branches: 0, reps: 0, managers: 0, emails: 0, pushes: 0 };
  if (!(deps.ready ?? (() => Boolean(process.env.DATABASE_URL)))()) return { ...out, skipped: 'database not ready' };
  if (running) return { ...out, skipped: 'already running' };
  running = true;
  try {
    const setups = [...(await data.allBranchSetups()).values()].filter((s) => s.trackingSince && (s.reminderDays.length || s.summaryDay != null));
    const open = setups.filter((s) => { const h = hourAt(s.location, now); return h >= SEND_FROM_HOUR && h <= SEND_UNTIL_HOUR; });
    if (!open.length) return out;
    const staff = await (deps.findStaff ?? (() => staffWithPermissions(STAFF_FIELDS)))();
    const roles = await (deps.findRoles ?? (() => staffData.rolesList()))();
    const permsOf = new Map(roles.map((r) => [String(r.name), (Array.isArray(r.permissions) ? r.permissions : []) as string[]]));
    const summaries: { branch: string; today: string; week: ReturnType<typeof summaryWords>; people: SummaryPerson[] }[] = [];

    for (const setup of open) {
      out.branches++;
      const today = todayAt(setup.location, now);
      const reps = staff.filter((u) => u.isActive !== false && isSalesRep(u) && workLocationsOf(u)[0] === setup.location);
      const weeks = await personWeeks(reps, now);

      for (const w of weeks) {
        const kind = reminderToday(setup.reminderDays, w.today, new Set(w.daysOff));
        if (!kind || w.onLeave || !worthSending(kind, w.summary)) continue;
        if (!(await data.claimReminder(w.id, 'rep', w.today))) continue;
        const person = reps.find((u) => String(u._id) === w.id);
        const sent = await deliverVisitMessage({ id: w.id, email: String(person?.email ?? '') }, repWords({ kind, summary: w.summary, items: toItems(w) }), { senders: deps.senders });
        if (!sent.reached) { await data.releaseReminder(w.id, 'rep', w.today); continue; }
        out.reps++; if (sent.email) out.emails++; if (sent.push) out.pushes++;
      }

      if (setup.summaryDay != null && weekdayOf(today) === setup.summaryDay) {
        const people: SummaryPerson[] = weeks.map((w) => ({ name: w.name, done: w.lastWeek.done, target: w.lastWeek.target, onLeave: w.lastWeek.onLeave, missed: w.lastWeek.missed }))
          .filter((p) => p.target > 0 || p.onLeave);
        if (people.length && weeks[0]) {
          const lastWeek = { start: shift(weeks[0].week.start, -7), end: shift(weeks[0].week.end, -7) };
          summaries.push({ branch: setup.location, today, people, week: summaryWords({ branch: setup.location, week: lastWeek, people }) });
        }
      }
    }

    // One claim per manager per day however many branches they cover; each branch is its own email.
    if (summaries.length) {
      const managers = staff.filter((u) => u.isActive !== false && (permsOf.get(String(u.role)) ?? []).some((p) => p === 'view_team_goals' || p === 'set_sales_goals'));
      for (const m of managers) {
        const mine = summaries.filter((s) => teamLocationsOf(m).includes(s.branch));
        if (!mine.length) continue;
        const day = mine[0]!.today, id = String(m._id);
        if (!(await data.claimReminder(id, 'summary', day))) continue;
        let reached = false;
        for (const s of mine) {
          const sent = await deliverVisitMessage({ id, email: String(m.email ?? '') }, s.week, { senders: deps.senders });
          if (sent.reached) { reached = true; if (sent.email) out.emails++; if (sent.push) out.pushes++; }
        }
        if (reached) out.managers++; else await data.releaseReminder(id, 'summary', day);
      }
    }
    return out;
  } catch (error) {
    console.error('Visit reminders failed:', error);
    return { ...out, skipped: 'failed' };
  } finally {
    running = false;
  }
}

const shift = (day: string, days: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

/** Starts the hourly run (the first a few minutes after the server is up). */
export function startVisitDueReminders() {
  setTimeout(() => { void runVisitDueReminders(); }, 6 * 60 * 1000).unref();
  setInterval(() => { void runVisitDueReminders(); }, 60 * 60 * 1000).unref();
}
