import type { Loose } from '../types/records.ts';
// The visit-reminders job on an in-memory Postgres: each branch's chosen days at 8 AM on its clock, the week's list on the
// first day and what is left on a later one, nothing for someone on leave, a manager's weekly summary, never twice.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import { useAppDbForTests } from '../db/appDb.ts';
import type { Db } from '../db/copy/plan.ts';
import { createCustomer } from '../db/customers/writes/core.postgres.ts';
import { forgetInPersonTypes, saveBranch } from '../db/visitCadence/index.ts';
import { runVisitDueReminders } from './visitDueReminders.ts';
import { withRepSwitch } from '../testing/salesRepSwitch.ts';

const MARIA = '0000000000000000000000a1', DANIEL = '0000000000000000000000a2', NORA = '0000000000000000000000a5', MGR = '0000000000000000000000b1', ATL = '0000000000000000000000b2', PAT = '0000000000000000000000a6';
const C = (n: number) => `00000000000000000000c0${String(n).padStart(2, '0')}`;
// Seattle is Pacific: 18:00 UTC is 10:00 there in winter.
const at = (iso: string) => new Date(iso);
const MON = at('2026-11-30T18:00:00Z'), THU = at('2026-12-03T18:00:00Z'), TUE = at('2026-12-01T18:00:00Z');

const mail: { to: string; subject: string }[] = [];
const pushes: { ids: string[]; body: string }[] = [];
const senders = {
  sendEmail: async ({ to, subject }: { to: string; subject: string }) => { mail.push({ to, subject }); return { success: true }; },
  sendPush: async (ids: string[], m: { body: string }) => { pushes.push({ ids, body: m.body }); return { sent: 0 }; }
};
const person = (id: string, username: string, displayName: string, location: string, extra: Loose = {}) =>
  ({ _id: id, username, displayName, role: 'sales_rep', location, assignedLocations: [location], isActive: true, email: `${username}@example.com`, ...extra });
const staff = [
  person(MARIA, 'maria', 'Maria Ortiz', 'Seattle'), person(DANIEL, 'daniel', 'Daniel Kim', 'Seattle'), person(NORA, 'nora', 'Nora NoPhone', 'Seattle', { email: '' }),
  person(PAT, 'pat', 'Pat Away', 'Seattle'),
  person(MGR, 'mgr', 'Jeremy Manager', 'Seattle', { role: 'manager' }), person(ATL, 'atl', 'Ada Atlanta', 'Atlanta', { role: 'manager' })
];
const roles = [{ name: 'manager', permissions: ['view_team_goals'] }, { name: 'sales_rep', permissions: ['view_goals'] }];
const run = (now: Date) => runVisitDueReminders(now, { findStaff: async () => staff.map(withRepSwitch), findRoles: async () => roles, senders, ready: () => true });
const sentTo = (to: string) => mail.filter((m) => m.to === to);

let client: PGlite, db: Db;
beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  useAppDbForTests(db);
  await db.insert(schema.locations).values([{ id: '000000000000000000000001', name: 'Seattle' }, { id: '000000000000000000000002', name: 'Atlanta' }]);
  await db.insert(schema.roles).values({ id: 'ab'.repeat(12), name: 'sales_rep', displayName: 'Sales Representative' } as never);
  await db.insert(schema.users).values([MARIA, DANIEL, NORA, PAT].map((id, i) => ({ id, username: `rep${i}`, passwordHash: 'x', role: 'sales_rep' })) as never);
  const make = (n: number, company: string, rep: string, level: string) => createCustomer(db, {
    id: C(n), fields: { company, contactName: 'T', email: `${C(n)}@x.test`, location: 'Seattle', level }, rep: { salesRep: rep, salesRepName: '' }, geo: {}, createdBy: null
  } as never);
  await make(1, 'Cascade Stoneworks', MARIA, 'Level - 1'); // overdue
  await make(2, 'Rainier Surfaces', MARIA, 'Level - 2');   // due Tuesday
  await make(3, 'Lakeview Interiors', DANIEL, 'Level - 4'); // visited this week: done
  await make(4, 'No Phone Co', NORA, 'Level - 1');          // overdue, but no way to reach her
  await make(5, 'Away Stone', PAT, 'Level - 1');            // overdue, but Pat is on leave
  let n = 0;
  const visit = (customerId: string, visitDate: string, visitType: string, by: string) =>
    db.insert(schema.visits).values({ id: (0xb00000 + ++n).toString(16).padStart(24, '0'), customerId, position: n, visitDate, visitType, createdAt: `${visitDate} 10:00:00`, createdById: by } as never);
  await visit(C(1), '2026-11-01', 'Scheduled in Person Sales Meeting', MARIA);
  await visit(C(2), '2026-11-10', 'Unscheduled in Person Sales Call', MARIA);
  await visit(C(3), '2026-11-27', 'Resource Placement', DANIEL);
  await visit(C(3), '2026-11-30', 'Formal Presentation', DANIEL);
  await visit(C(4), '2026-11-01', 'Scheduled in Person Sales Meeting', NORA);
  await visit(C(5), '2026-11-01', 'Scheduled in Person Sales Meeting', PAT);
  for (const d of ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']) await visit(C(5), d, 'Personal Time Off', PAT);
  forgetInPersonTypes();
  await saveBranch({ location: 'Seattle', rules: { 1: 4, 2: 3, 3: null, 4: 1 }, reminderDays: [1, 4], summaryDay: 1, by: 'krish', today: '2026-01-05' }, db);
}, 120_000);
afterAll(async () => { useAppDbForTests(null); await client?.close(); });

describe('visit reminders', () => {
  it('sends nothing before 8 AM or after noon on the branch’s clock', async () => {
    expect(await run(at('2026-11-30T14:00:00Z'))).toMatchObject({ branches: 0, reps: 0 }); // 6 AM Seattle
    expect(await run(at('2026-11-30T21:00:00Z'))).toMatchObject({ branches: 0, reps: 0 }); // 1 PM Seattle
    expect(mail).toEqual([]);
  });

  it('sends a rep the week’s list on the first reminder day, and a manager the weekly summary', async () => {
    const res = await run(MON);
    expect(res).toMatchObject({ branches: 1, reps: 1, managers: 1 });
    const maria = sentTo('maria@example.com');
    expect(maria).toHaveLength(1);
    expect(maria[0]!.subject).toBe('2 customers to visit this week');
    expect(pushes.find((p) => p.ids[0] === MARIA)!.body).toBe('2 customers to visit this week. 1 is overdue. Tap to plan your week.');
    // Nothing for Daniel (nothing left), Pat (on leave) or Nora (no email, no phone: the claim is given back).
    expect(sentTo('daniel@example.com')).toEqual([]);
    expect(sentTo('pat@example.com')).toEqual([]);
    const summary = sentTo('mgr@example.com');
    expect(summary).toHaveLength(1);
    expect(summary[0]!.subject).toMatch(/^Weekly visits · Seattle: \d+ of \d+ done last week$/);
    expect(sentTo('atl@example.com')).toEqual([]);
  });

  it('never sends the same reminder twice, however many times it runs', async () => {
    const before = mail.length;
    await run(MON);
    await run(at('2026-11-30T19:00:00Z'));
    expect(mail).toHaveLength(before);
  });

  it('sends nothing on a day the branch did not choose', async () => {
    const before = mail.length;
    expect(await run(TUE)).toMatchObject({ reps: 0, managers: 0 });
    expect(mail).toHaveLength(before);
  });

  it('on a later day sends only what is left and not yet on the calendar', async () => {
    const res = await run(THU);
    expect(res.reps).toBe(1);
    const maria = sentTo('maria@example.com');
    expect(maria).toHaveLength(2);
    expect(maria[1]!.subject).toBe('2 customers still to visit this week');
    expect(pushes.filter((p) => p.ids[0] === MARIA).pop()!.body).toBe('2 customers still to visit. 2 are not on your calendar yet.');
  });

  it('says nothing on a later day once everything left is on the calendar', async () => {
    await db.update(schema.visitReminderStamps).set({ day: '2026-12-02' }).where(eq(schema.visitReminderStamps.day, '2026-12-03'));
    const entry = (n: number, customerId: string) => db.insert(schema.schedules).values({ id: (0xe00000 + n).toString(16).padStart(24, '0'), userId: MARIA, customerId, startsAt: '2026-12-04 09:30:00', activityType: 'Visit', status: 'Scheduled' } as never);
    await entry(1, C(1)); await entry(2, C(2));
    const before = mail.length;
    expect(await run(THU)).toMatchObject({ reps: 0 });
    expect(mail).toHaveLength(before);
  });

  it('sends nothing for a branch that switched reminders off', async () => {
    await saveBranch({ location: 'Seattle', rules: { 1: 4, 2: 3, 3: null, 4: 1 }, reminderDays: [], summaryDay: null, by: 'krish', today: '2026-01-05' }, db);
    const before = mail.length;
    expect(await run(at('2026-12-07T18:00:00Z'))).toMatchObject({ branches: 0, reps: 0, managers: 0 });
    expect(mail).toHaveLength(before);
  });
});
