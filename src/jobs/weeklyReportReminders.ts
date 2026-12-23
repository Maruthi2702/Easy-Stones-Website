import * as store from '../db/weeklyReports/index.ts';
import { timeOffDays } from '../db/visitCadence/index.ts';
import { sendPushToUsers } from '../services/apns.ts';
import { sendEmail } from '../services/emailService.ts';
import { loadStaff, personOf } from '../services/weeklyReports.ts';
import { displayNameOf } from '../utils/salesReps.ts';
import { WEEKLY_REPORT, currentWeek, dayInZone, dueInstant, isOnLeave, previousWeekOf, standingOf, STANDING_LABEL } from '../utils/weeklyReport.ts';
import type { Week } from '../utils/weeklyReport.ts';
import { summaryEmailHtml, weekLabel } from '../utils/weeklyReportEmail.ts';
import type { Loose } from '../types/records.ts';

/**
 * The Weekly Report's two reminders (docs/WEEKLY_REPORT_RULES.md) — BUILT BUT OFF. Nothing is sent until the owner says
 * (CLAUDE.md: no reminder email or push), so the job does nothing unless `WEEKLY_REPORT_REMINDERS=on`, and its schedule in aws-infra
 * stays paused (`api.workers.schedulesEnabled`) until then too.
 *
 *   Saturday 9 AM  a push to each person who writes a report and hasn't sent this week's ("due tonight at 11:59 PM"); not to anyone on
 *                  leave that week. Any hour from 9 AM to 8 PM that Saturday counts, so a missed run is made up.
 *   Monday 9 AM    one email to each person who is somebody's "Reports to": who sent, who sent late, who hasn't, for the week that just
 *                  ended (nothing for a manager with no one expected).
 *
 * Both are on the person's own branch clock and are CLAIMED in the database (`weekly_report_reminders`) before anything is sent, so a
 * second run, a retry or two servers send nothing twice; a send that fails after its claim is released and tried at the next run.
 */
export const REMINDERS_ENV = 'WEEKLY_REPORT_REMINDERS';
const SATURDAY_FROM = 9, SATURDAY_TO = 20, MONDAY_FROM = 9, MONDAY_TO = 20;

const hourIn = (at: Date, zone: string) => Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(at));
const weekdayIn = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 Sunday … 6 Saturday

export type ReminderDeps = {
  data?: Pick<typeof store, 'reportFor' | 'reportsForWeek' | 'claimReminder' | 'releaseReminder'>;
  staff?: () => Promise<Loose[]>;
  timeOff?: typeof timeOffDays;
  push?: typeof sendPushToUsers;
  mail?: typeof sendEmail;
  enabled?: () => boolean;
};

export async function runWeeklyReportReminders(
  at: Date = new Date(),
  { data = store, staff = loadStaff, timeOff = timeOffDays, push = sendPushToUsers, mail = sendEmail, enabled = () => process.env[REMINDERS_ENV] === 'on' }: ReminderDeps = {}
): Promise<string> {
  if (!enabled()) return 'off';
  const list = await staff();
  const writers = list.filter((p) => p.isActive !== false && (p.permissions as string[] | undefined)?.includes(WEEKLY_REPORT.WRITE));
  let pushed = 0, mailed = 0;

  // ── Saturday: this week's report isn't sent ──
  const saturday = writers.filter((p) => {
    const { zone } = personOf(p);
    const h = hourIn(at, zone);
    return weekdayIn(dayInZone(at, zone)) === 6 && h >= SATURDAY_FROM && h <= SATURDAY_TO;
  });
  if (saturday.length) {
    const byWeek = new Map<string, { week: Week; people: Loose[] }>();
    for (const p of saturday) {
      const week = currentWeek(at, personOf(p).zone);
      (byWeek.get(week.start) ?? byWeek.set(week.start, { week, people: [] }).get(week.start)!).people.push(p);
    }
    for (const { week, people } of byWeek.values()) {
      const off = await timeOff(people.map((p) => String(p._id)), week);
      for (const p of people) {
        const id = String(p._id);
        if (isOnLeave(off.get(id) ?? [], week)) continue;
        if ((await data.reportFor(id, week.start))?.status === 'sent') continue;
        if (!(await data.claimReminder(id, week.start, 'rep_saturday', at))) continue;
        try {
          await push([id], { title: 'Weekly Report', body: 'Your Weekly Report is due tonight at 11:59 PM.', path: '/sales?tab=weekly_report' });
          pushed++;
        } catch (error) {
          console.error('Weekly report push failed:', (error as Error).message);
          await data.releaseReminder(id, week.start, 'rep_saturday');
        }
      }
    }
  }

  // ── Monday: the managers' summary of the week that just ended ──
  const bosses = new Map<string, Loose[]>();
  for (const p of writers) {
    const boss = String(p.reportsToId ?? '');
    if (boss) (bosses.get(boss) ?? bosses.set(boss, []).get(boss)!).push(p);
  }
  for (const [bossId, team] of bosses) {
    const boss = list.find((p) => String(p._id) === bossId);
    const email = String(boss?.email || '').trim();
    if (!boss || boss.isActive === false || !email) continue;
    const { zone } = personOf(boss);
    const h = hourIn(at, zone);
    if (weekdayIn(dayInZone(at, zone)) !== 1 || h < MONDAY_FROM || h > MONDAY_TO) continue;
    const week = previousWeekOf(currentWeek(at, zone));
    const [reports, off] = await Promise.all([data.reportsForWeek(week.start, team.map((p) => String(p._id))), timeOff(team.map((p) => String(p._id)), week)]);
    const byUser = new Map(reports.map((r) => [r.userId, r]));
    const rows = team.map((p) => {
      const r = byUser.get(String(p._id)) ?? null;
      const standing = standingOf({ report: r, onLeave: isOnLeave(off.get(String(p._id)) ?? [], week), now: at, due: dueInstant(week, personOf(p).zone) });
      return { name: displayNameOf(p), standing, read: Boolean(r?.readAt && r.recipients.to?.id === bossId) };
    }).filter((r) => r.standing !== 'leave').sort((a, b) => a.name.localeCompare(b.name));
    if (!rows.length) continue;
    if (!(await data.claimReminder(bossId, week.start, 'manager_monday', at))) continue;
    try {
      const result = await mail({
        to: email, subject: `Weekly Reports: ${weekLabel(week)}`, kind: 'weekly_report',
        html: summaryEmailHtml({ week, rows: rows.map((r) => ({ ...r, standing: STANDING_LABEL[r.standing] })) })
      });
      if (!result.success) throw new Error(result.error || 'not sent');
      mailed++;
    } catch (error) {
      console.error('Weekly report summary failed:', (error as Error).message);
      await data.releaseReminder(bossId, week.start, 'manager_monday');
    }
  }
  return `pushed ${pushed}, emailed ${mailed}`;
}
