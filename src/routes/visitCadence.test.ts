import type { Loose } from '../types/records.ts';
// Visit schedule API on an in-memory Postgres: only holders of Set visit schedule change a branch (and only their own),
// a rep sees only their own list, Team goals sees the team, and a manager's Remind goes once per rep per day.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

const world = vi.hoisted(() => ({ team: new Set<string>(), staff: [] as Loose[] }));
vi.mock('../services/teamDirectory.ts', () => ({ scopeOfRequest: async () => world.team }));
vi.mock('../db/staff/index.ts', async () => {
  const { seededRepRoleSwitches } = await import('../testing/salesRepSwitch.ts');
  return {
    findUsers: async () => world.staff, locationNames: async () => ['Seattle', 'Atlanta'],
    rolesList: async () => Object.entries(seededRepRoleSwitches()).map(([name, permissions]) => ({ name, permissions }))
  };
});
import express from 'express';
import request from 'supertest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import { useAppDbForTests } from '../db/appDb.ts';
import type { Db } from '../db/copy/plan.ts';
import { createCustomer } from '../db/customers/writes/core.postgres.ts';
import { eq } from 'drizzle-orm';
import { forgetInPersonTypes } from '../db/visitCadence/index.ts';
import createVisitCadenceRouter from './visitCadence.ts';

const MARIA = '0000000000000000000000a1', DANIEL = '0000000000000000000000a2', ABBY = '0000000000000000000000a3', MGR = '0000000000000000000000b1', ATL_MGR = '0000000000000000000000b2', NOPHONE = '0000000000000000000000a5';
const C = (n: number) => `00000000000000000000c0${String(n).padStart(2, '0')}`;
const as = (id: string, permissions: string[], assignedLocations: string[] = ['Seattle']) =>
  ({ 'x-test-user': JSON.stringify({ id, username: `u${id.slice(-2)}`, permissions, assignedLocations, location: assignedLocations[0] }) });

const HOLDER = ['view_customers', 'view_customer_profile', 'set_visit_schedule', 'view_dashboard', 'view_team_goals'];
const REP = ['view_dashboard', 'view_goals'];
// Monday Nov 30 2026, 10:00 in Seattle: the week of Sun Nov 29 – Sat Dec 5.
const NOW = new Date('2026-11-30T18:00:00Z');

const sent: { email: string[]; push: string[][] } = { email: [], push: [] };
let client: PGlite, db: Db, app: express.Express;

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  useAppDbForTests(db);
  await db.insert(schema.locations).values([{ id: '000000000000000000000001', name: 'Seattle' }, { id: '000000000000000000000002', name: 'Atlanta' }]);
  await db.insert(schema.roles).values({ id: 'ab'.repeat(12), name: 'sales_rep', displayName: 'Sales Representative' } as never);
  await db.insert(schema.users).values([MARIA, DANIEL, ABBY, NOPHONE].map((id, i) => ({ id, username: `rep${i}`, passwordHash: 'x', role: 'sales_rep' })) as never);
  const make = (n: number, company: string, rep: string, level: string, location = 'Seattle', extra: Record<string, unknown> = {}) => createCustomer(db, {
    id: C(n), fields: { company, contactName: 'T', email: `${C(n)}@x.test`, location, level, ...extra }, rep: { salesRep: rep, salesRepName: '' }, geo: {}, createdBy: null
  } as never);
  await make(1, 'Cascade Stoneworks', MARIA, 'Level - 1');   // visited Nov 1 → every 4 weeks → due Nov 29: overdue
  await make(2, 'Pioneer Countertops', MARIA, 'Level - 3');  // Level 3 has no rhythm: not tracked
  await make(3, 'Rainier Surfaces', MARIA, 'Level - 2');     // visited Nov 10 → every 3 weeks → due Dec 1: due
  await make(4, 'Lakeview Interiors', DANIEL, 'Level - 4');  // visited Nov 27 → weekly → due Dec 4, visited Nov 30: done
  await make(5, 'Peachtree Marble', ABBY, 'Level - 1', 'Atlanta');
  await make(6, 'No Phone Co', NOPHONE, 'Level - 1');
  let n = 0;
  const visit = (customerId: string, visitDate: string, visitType: string, by = MARIA) =>
    db.insert(schema.visits).values({ id: (0xb00000 + ++n).toString(16).padStart(24, '0'), customerId, position: n, visitDate, visitType, createdAt: `${visitDate} 10:00:00`, createdById: by } as never);
  await visit(C(1), '2026-11-01', 'Scheduled in Person Sales Meeting');
  await visit(C(3), '2026-11-10', 'Unscheduled in Person Sales Call');
  await visit(C(4), '2026-11-27', 'Resource Placement', DANIEL);
  await visit(C(4), '2026-11-30', 'Formal Presentation', DANIEL);
  await visit(C(6), '2026-11-01', 'Scheduled in Person Sales Meeting', NOPHONE);
  forgetInPersonTypes();

  world.team = new Set([MARIA, DANIEL, MGR, NOPHONE]);
  const person = (id: string, username: string, displayName: string, location: string, extra: Loose = {}) =>
    ({ _id: id, username, displayName, role: 'sales_rep', location, assignedLocations: [location], isActive: true, email: `${username}@example.com`, ...extra });
  world.staff = [
    person(MARIA, 'maria', 'Maria Ortiz', 'Seattle'), person(DANIEL, 'daniel', 'Daniel Kim', 'Seattle'),
    person(ABBY, 'abby', 'Abby Atlanta', 'Atlanta'), person(NOPHONE, 'nophone', 'Nora NoPhone', 'Seattle', { email: '' }),
    person(MGR, 'mgr', 'Jeremy Manager', 'Seattle', { role: 'manager' }), person(ATL_MGR, 'atl', 'Ada Atlanta', 'Atlanta', { role: 'manager' })
  ];
  app = express();
  app.use(express.json());
  app.use('/api/visit-cadence', createVisitCadenceRouter({
    authenticate: (req: Loose, _res: Loose, next: () => void) => { req.user = JSON.parse(req.headers['x-test-user'] || '{}'); req.userId = req.user.id; next(); },
    requireSalesPage: (_req: Loose, _res: Loose, next: () => void) => next(),
    senders: {
      sendEmail: async ({ to }) => { sent.email.push(to); return { success: true }; },
      sendPush: async (ids) => { sent.push.push(ids); return { sent: 0 }; }
    },
    now: () => NOW
  }));
}, 120_000);
afterAll(async () => { useAppDbForTests(null); await client?.close(); });

const RULES = { 1: 4, 2: 3, 3: null, 4: 1 };
const put = (headers: Record<string, string>, location: string, body: unknown) => request(app).put(`/api/visit-cadence/setup/${location}`).set(headers).send(body as object);

describe('a branch’s settings', () => {
  it('lets only a holder of the switch set them, and only for their own branches', async () => {
    const body = { rules: RULES, reminderDays: [4, 1], summaryDay: 1 };
    await put(as(MARIA, REP), 'Seattle', body).expect(403);
    await put(as(MGR, ['view_customers']), 'Seattle', body).expect(403);
    await put(as(ATL_MGR, HOLDER, ['Atlanta']), 'Seattle', body).expect(403);
    const res = await put(as(MGR, HOLDER), 'Seattle', body).expect(200);
    expect(res.body).toMatchObject({ location: 'Seattle', started: true, rules: { 1: 4, 2: 3, 3: null, 4: 1 }, reminderDays: [1, 4], summaryDay: 1 });
    expect(res.body.trackingSince).toBe('2026-11-30');
    // The day Seattle began tracking was today; the rest of these tests are about a branch that began long ago.
    await db.update(schema.visitCadenceSettings).set({ trackingSince: '2026-01-05' }).where(eq(schema.visitCadenceSettings.location, 'Seattle'));
    await put(as(MGR, [...HOLDER], ['*']), 'Atlanta', { rules: { 1: 8, 2: 4, 3: 2, 4: 2 }, reminderDays: [2], summaryDay: null }).expect(200);
  });

  it('refuses a rhythm that is not on the list, a bad day and an unknown branch', async () => {
    await put(as(MGR, HOLDER), 'Seattle', { rules: { ...RULES, 1: 5 }, reminderDays: [], summaryDay: null }).expect(400);
    await put(as(MGR, HOLDER), 'Seattle', { rules: RULES, reminderDays: [9], summaryDay: null }).expect(400);
    await put(as(MGR, HOLDER), 'Seattle', { rules: RULES, reminderDays: [], summaryDay: 12 }).expect(400);
    await put(as(MGR, [...HOLDER], ['*']), 'Nowhere', { rules: RULES, reminderDays: [], summaryDay: null }).expect(404);
  });

  it('reads back a branch’s settings and its overrides for a holder only', async () => {
    const res = await request(app).get('/api/visit-cadence/setup?location=Seattle').set(as(MGR, HOLDER)).expect(200);
    expect(res.body).toMatchObject({ location: 'Seattle', rules: { 1: 4 }, branches: ['Seattle'], overrides: [] });
    await request(app).get('/api/visit-cadence/setup?location=Atlanta').set(as(MGR, HOLDER)).expect(403);
    await request(app).get('/api/visit-cadence/setup').set(as(MARIA, REP)).expect(403);
  });
});

describe('a customer’s schedule and override', () => {
  const profile = (headers: Record<string, string>, n: number) => request(app).get(`/api/visit-cadence/customers/${C(n)}`).set(headers);

  it('shows the rhythm, why and when the next visit is due, to anyone who can open the profile', async () => {
    const res = await profile(as(MARIA, ['view_customers', 'view_customer_profile']), 1).expect(200);
    expect(res.body).toMatchObject({ weeks: 4, source: 'level', level: 1, location: 'Seattle', lastVisit: '2026-11-01', nextDue: '2026-11-29', override: null, canChange: false });
    expect((await profile(as(MARIA, ['view_customers', 'view_customer_profile']), 2).expect(200)).body).toMatchObject({ weeks: null, source: 'none', nextDue: '' });
    await profile(as(MARIA, ['view_customers']), 1).expect(403);
    await profile(as(MARIA, HOLDER), 99).expect(404);
  });

  it('lets a holder override one customer, with a reason, and clear it', async () => {
    const set = (headers: Record<string, string>, n: number, body: unknown) => request(app).put(`/api/visit-cadence/customers/${C(n)}/override`).set(headers).send(body as object);
    await set(as(MARIA, REP), 1, { mode: 'every', weeks: 8, reason: 'Visits quarterly by agreement' }).expect(403);
    await set(as(ATL_MGR, HOLDER, ['Atlanta']), 1, { mode: 'every', weeks: 8, reason: 'Visits quarterly by agreement' }).expect(403);
    await set(as(MGR, HOLDER), 1, { mode: 'every', weeks: 8, reason: 'abc' }).expect(400);
    await set(as(MGR, HOLDER), 1, { mode: 'every', weeks: 5, reason: 'Not a real rhythm' }).expect(400);
    const res = await set(as(MGR, HOLDER), 1, { mode: 'every', weeks: 8, reason: 'Visits quarterly by agreement' }).expect(200);
    expect(res.body).toMatchObject({ weeks: 8, source: 'override', nextDue: '2026-12-27', canChange: true });
    expect(res.body.override).toMatchObject({ mode: 'every', weeks: 8, reason: 'Visits quarterly by agreement', setBy: 'Jeremy Manager'.length ? expect.any(String) : '' });
    expect(res.body.history[0]).toMatchObject({ kind: 'override_set' });

    // It drops the customer off this week's list while it stands, and brings it back when cleared.
    const week = async () => (await request(app).get('/api/visit-cadence/week?reps=me').set(as(MARIA, REP)).expect(200)).body.people[0];
    expect((await week()).items.map((i: Loose) => i.company)).toEqual(['Rainier Surfaces']);
    await request(app).delete(`/api/visit-cadence/customers/${C(1)}/override`).set(as(MARIA, REP)).expect(403);
    const cleared = await request(app).delete(`/api/visit-cadence/customers/${C(1)}/override`).set(as(MGR, HOLDER)).expect(200);
    expect(cleared.body).toMatchObject({ weeks: 4, source: 'level', override: null });
    expect((await week()).items.map((i: Loose) => i.company)).toEqual(['Cascade Stoneworks', 'Rainier Surfaces']);
  });

  it('can make a customer not tracked', async () => {
    await request(app).put(`/api/visit-cadence/customers/${C(1)}/override`).set(as(MGR, HOLDER)).send({ mode: 'none', reason: 'Closing the shop', until: '2026-12-31' }).expect(200);
    const res = await profile(as(MGR, HOLDER), 1).expect(200);
    expect(res.body).toMatchObject({ weeks: null, source: 'override', nextDue: '' });
    await request(app).delete(`/api/visit-cadence/customers/${C(1)}/override`).set(as(MGR, HOLDER)).expect(200);
  });
});

describe('the week’s list', () => {
  const week = (headers: Record<string, string>, reps = 'me') => request(app).get(`/api/visit-cadence/week?reps=${reps}`).set(headers);

  it('gives a rep their own list: overdue first, then due, with the counts', async () => {
    const res = await week(as(MARIA, REP)).expect(200);
    expect(res.body.people).toHaveLength(1);
    const me = res.body.people[0];
    expect(me).toMatchObject({ id: MARIA, you: true, name: 'Maria Ortiz', branch: 'Seattle', today: '2026-11-30', onLeave: false, canRemind: false });
    expect(me.week).toEqual({ start: '2026-11-29', end: '2026-12-05' });
    expect(me.items.map((i: Loose) => [i.company, i.status, i.daysOverdue])).toEqual([['Cascade Stoneworks', 'overdue', 1], ['Rainier Surfaces', 'due', 0]]);
    expect(me.summary).toEqual({ target: 2, done: 0, overdue: 1, planned: 0, left: 2, unplanned: 2 });
    expect(me.notDue).toBe(0);
  });

  it('never gives a rep a teammate’s list', async () => {
    const res = await week(as(MARIA, REP), `${DANIEL},team`).expect(200);
    expect(res.body.people.map((p: Loose) => p.id)).toEqual([]);
    const one = await week(as(MARIA, REP), DANIEL).expect(200);
    expect(one.body.people).toEqual([]);
  });

  it('gives a manager with Team goals the team, never another branch', async () => {
    const res = await week(as(MGR, HOLDER), 'team').expect(200);
    expect(res.body.canViewTeam).toBe(true);
    expect(res.body.people.map((p: Loose) => p.id).sort()).toEqual([MARIA, DANIEL, NOPHONE, MGR].sort()); // the manager sells too
    const daniel = res.body.people.find((p: Loose) => p.id === DANIEL);
    expect(daniel.items.map((i: Loose) => [i.company, i.status])).toEqual([['Lakeview Interiors', 'done']]);
    expect(daniel.summary).toMatchObject({ target: 1, done: 1, left: 0 });
    expect(daniel.canRemind).toBe(false);
    expect(res.body.people.find((p: Loose) => p.id === MARIA).canRemind).toBe(true);
    const abby = await week(as(MGR, HOLDER), ABBY).expect(200);
    expect(abby.body.people).toEqual([]);
  });

  it('does not call an old visit overdue on the day a branch starts tracking: the first due day is spread over its first rhythm', async () => {
    await db.update(schema.visitCadenceSettings).set({ trackingSince: '2026-11-30' }).where(eq(schema.visitCadenceSettings.location, 'Seattle'));
    try {
      const me = (await week(as(MARIA, REP)).expect(200)).body.people[0];
      expect(me.items.every((i: Loose) => i.status !== 'overdue')).toBe(true);
      for (const i of me.items) expect(i.dueOn >= '2026-11-30').toBe(true);
    } finally {
      await db.update(schema.visitCadenceSettings).set({ trackingSince: '2026-01-05' }).where(eq(schema.visitCadenceSettings.location, 'Seattle'));
    }
  });

  it('carries last week’s result', async () => {
    const maria = (await week(as(MARIA, REP)).expect(200)).body.people[0];
    expect(maria.lastWeek).toMatchObject({ onLeave: false });
    expect(maria.lastWeek.target).toBeGreaterThanOrEqual(0);
  });

  it('refuses someone who can see neither the Dashboard nor any goals', async () => {
    await week(as(MARIA, ['view_customers'])).expect(403);
  });
});

describe('a manager’s Remind', () => {
  const remind = (headers: Record<string, string>, userId: string) => request(app).post('/api/visit-cadence/remind').set(headers).send({ userId });

  it('needs Team goals, someone on your team, and not yourself', async () => {
    await remind(as(MARIA, REP), DANIEL).expect(403);
    await remind(as(MGR, HOLDER), ABBY).expect(404);
    await remind(as(MGR, HOLDER), MGR).expect(400);
    await remind(as(MGR, HOLDER), 'nope').expect(404);
  });

  it('sends the rep their list once a day, and says who it reached', async () => {
    const res = await remind(as(MGR, HOLDER), MARIA).expect(200);
    expect(res.body).toMatchObject({ ok: true, name: 'Maria Ortiz', email: true, left: 2 });
    expect(sent.email).toEqual(['maria@example.com']);
    expect(sent.push).toEqual([[MARIA]]);
    const again = await remind(as(MGR, HOLDER), MARIA).expect(409);
    expect(again.body.message).toContain('already reminded today');
    const list = (await request(app).get('/api/visit-cadence/week?reps=team').set(as(MGR, HOLDER))).body.people;
    expect(list.find((p: Loose) => p.id === MARIA).canRemind).toBe(false);
  });

  it('has nothing to send for a rep with nothing left', async () => {
    const res = await remind(as(MGR, HOLDER), DANIEL).expect(409);
    expect(res.body.message).toContain('nothing left');
  });

  it('gives the day back when the rep has no email and no phone, so a later try can send', async () => {
    const before = sent.email.length;
    const res = await remind(as(MGR, HOLDER), NOPHONE).expect(502);
    expect(res.body.message).toContain('no email address or phone');
    expect(sent.email).toHaveLength(before);
    const list = (await request(app).get('/api/visit-cadence/week?reps=team').set(as(MGR, HOLDER))).body.people;
    expect(list.find((p: Loose) => p.id === NOPHONE).canRemind).toBe(true);
  });
});
