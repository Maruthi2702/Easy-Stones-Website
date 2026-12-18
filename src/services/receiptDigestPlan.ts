/**
 * Works out who would get which card-receipt digest right now (rules: src/utils/receiptDigest.ts). It reads and sends nothing
 * else: the staff, the open receipts and who logged time off today. The dry run script prints it, and the hourly job (next step)
 * sends it, so the two can never disagree about what a person is owed.
 */
import type { Db } from '../db/copy/plan.ts';
import * as usersPg from '../db/staff/users.postgres.ts';
import { roles } from '../db/schema/reference.ts';
import { withPermissions } from './rolePermissions.ts';
import { pgListOpen } from '../db/cardReceipts/reminders.ts';
import { timeOffDays } from '../db/visitCadence/index.ts';
import { STAFF_FIELDS, idOf, type Person } from '../utils/receiptReminders.ts';
import { buildDigests, clockFor, type BuildResult, type DigestExpense } from '../utils/receiptDigest.ts';
import { workLocationsOf } from '../utils/teamScope.ts';

/** Of these people, who logged Personal Time Off on `day` (their own branch's day). */
export type TimeOffReader = (userIds: string[], day: string) => Promise<ReadonlySet<string>>;

const defaultTimeOff = (db: Db): TimeOffReader => async (ids, day) => {
  const off = await timeOffDays(ids, { start: day, end: day }, db);
  return new Set([...off].filter(([, days]) => days.has(day)).map(([id]) => id));
};

export type PlanOptions = {
  now?: Date;
  /** False lists what each person would get today whatever the hour. */
  enforceWindow?: boolean;
  /** Already read, when the caller has them. */
  staff?: readonly Person[];
  expenses?: readonly DigestExpense[];
  timeOff?: TimeOffReader;
};

export async function planDigests(db: Db, { now = new Date(), enforceWindow = true, staff, expenses, timeOff }: PlanOptions = {}): Promise<BuildResult> {
  const people = staff ?? withPermissions(
    (await usersPg.findUsers(db, {}, { select: STAFF_FIELDS })) as unknown as Person[],
    new Map((await db.select({ name: roles.name, permissions: roles.permissions }).from(roles)).map((r) => [r.name, r.permissions]))
  );
  const open = expenses ?? (await pgListOpen(db)) as unknown as DigestExpense[];
  if (!open.length) return { digests: [], held: [], stamps: [] };

  // Time off is read per branch day, so a person on Eastern time is asked about their own day.
  const read = timeOff ?? defaultTimeOff(db);
  const byDay = new Map<string, string[]>();
  for (const p of people) {
    if (p.isActive === false) continue;
    const day = clockFor(String(workLocationsOf(p as never)[0] ?? ''), now).today;
    byDay.set(day, [...(byDay.get(day) ?? []), idOf(p)]);
  }
  const onLeave = new Set<string>();
  for (const [day, ids] of byDay) for (const id of await read(ids, day)) onLeave.add(id);

  return buildDigests({ expenses: open, staff: people, now, onLeave, enforceWindow });
}
