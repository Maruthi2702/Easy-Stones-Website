// Visit schedule's data layer on an in-memory Postgres: a branch's rules save and replace, an override is kept with its
// history, and a week's inputs are read from in-person visits only.
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { createCustomer } from '../customers/writes/core.postgres.ts';
import {
  allBranchSetups, branchSetup, saveBranch, overridesFor, setOverride, clearOverride, historyOf, overridesAt, trackedCustomers,
  weekInputs, lastInPersonVisit, timeOffDays, claimReminder, releaseReminder, reminderSent, forgetInPersonTypes
} from './index.ts';
import { weekOf } from '../../utils/visitCadence.ts';

const WEEK = weekOf('2026-11-30'); // Sun Nov 29 – Sat Dec 5
const TODAY = '2026-11-30';

describe('visit schedule data layer', () => {
  let client: PGlite, db: Db;
  const maria = '0000000000000000000000a1', daniel = '0000000000000000000000a2';
  const c1 = '0000000000000000000000c1', c2 = '0000000000000000000000c2', c3 = '0000000000000000000000c3', c4 = '0000000000000000000000c4', c5 = '0000000000000000000000c5';
  let visitNo = 0;
  const visit = (customerId: string, visitDate: string, visitType: string, by = maria) =>
    db.insert(schema.visits).values({ id: (0xb00000 + ++visitNo).toString(16).padStart(24, '0'), customerId, position: visitNo, visitDate, visitType, createdAt: `${visitDate} 10:00:00`, createdById: by } as never);

  beforeAll(async () => {
    client = new PGlite();
    db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
    await migrateDb(db, 'pglite:memory');
    await db.insert(schema.locations).values([{ id: '000000000000000000000001', name: 'Seattle' }, { id: '000000000000000000000002', name: 'Atlanta' }]);
    await db.insert(schema.roles).values({ id: 'ab'.repeat(12), name: 'sales_rep', displayName: 'Sales Representative' } as never);
    await db.insert(schema.users).values([
      { id: maria, username: 'maria', passwordHash: 'x', role: 'sales_rep' }, { id: daniel, username: 'daniel', passwordHash: 'x', role: 'sales_rep' }
    ] as never);
    const make = (id: string, company: string, rep: string | null, location = 'Seattle', extra: Record<string, unknown> = {}) => createCustomer(db, {
      id, fields: { company, contactName: 'T', email: `${id}@x.test`, location, ...extra },
      rep: { salesRep: rep, salesRepName: '' }, geo: {}, createdBy: null
    } as never);
    await make(c1, 'Cascade Stoneworks', maria);
    await make(c2, 'Pioneer Countertops', maria);
    await make(c3, 'Peachtree Marble', daniel, 'Atlanta');
    await make(c4, 'Closed Account', maria, 'Seattle', { status: 'Inactive' });
    await make(c5, 'Nobody Owns Me', null);
  }, 60_000);
  afterAll(async () => { await client?.close(); });

  it('has nothing for a branch until it is saved, then keeps the four rhythms and the day tracking began', async () => {
    expect((await branchSetup('Seattle', db)).trackingSince).toBe('');
    const saved = await saveBranch({ location: 'Seattle', rules: { 1: 4, 2: 3, 3: null, 4: 1 }, reminderDays: [4, 1], summaryDay: 1, by: 'krish', today: '2026-11-30' }, db);
    expect(saved.setup).toMatchObject({ trackingSince: '2026-11-30', rules: { 1: 4, 2: 3, 3: null, 4: 1 }, reminderDays: [1, 4], summaryDay: 1 });
    expect(saved.change).toContain('Level 1');

    // A later save changes the rules but not the day tracking began.
    const again = await saveBranch({ location: 'Seattle', rules: { 1: 6, 2: 3, 3: null, 4: 1 }, reminderDays: [1], summaryDay: null, by: 'krish', today: '2026-12-15' }, db);
    expect(again.setup).toMatchObject({ trackingSince: '2026-11-30', rules: { 1: 6 }, reminderDays: [1], summaryDay: null });
    expect(again.change).toContain('Level 1: 4 → 6 weeks');
    expect((await saveBranch({ location: 'Seattle', rules: { 1: 6, 2: 3, 3: null, 4: 1 }, reminderDays: [1], summaryDay: null, by: 'krish', today: '2026-12-15' }, db)).change).toBe('');

    // Another branch is untouched.
    expect((await allBranchSetups(db)).has('Atlanta')).toBe(false);
  });

  it('keeps an override with its reason, replaces it, clears it, and writes every change to the history', async () => {
    await setOverride({ customerId: c1, location: 'Seattle', override: { mode: 'every', weeks: 8, until: '' }, reason: 'Visits quarterly by agreement', by: 'krish' }, db);
    expect((await overridesFor([c1, c2], db)).get(c1)).toMatchObject({ mode: 'every', weeks: 8, until: '', reason: 'Visits quarterly by agreement', setBy: 'krish' });
    expect((await overridesFor([c1, c2], db)).has(c2)).toBe(false);

    await setOverride({ customerId: c1, location: 'Seattle', override: { mode: 'none', weeks: null, until: '2026-12-31' }, reason: 'Closing the shop', by: 'jeremy' }, db);
    expect((await overridesFor([c1], db)).get(c1)).toMatchObject({ mode: 'none', weeks: null, until: '2026-12-31', setBy: 'jeremy' });
    expect((await overridesAt('Seattle', db)).map((r) => r.company)).toEqual(['Cascade Stoneworks']);
    expect(await overridesAt('Atlanta', db)).toEqual([]);

    expect(await clearOverride({ customerId: c1, location: 'Seattle', by: 'krish' }, db)).toBe(true);
    expect(await clearOverride({ customerId: c1, location: 'Seattle', by: 'krish' }, db)).toBe(false);
    const history = await historyOf(c1, 10, db);
    expect(history.map((h) => h.kind).sort()).toEqual(['override_cleared', 'override_set', 'override_set']);
    expect(history.some((h) => h.summary.includes('Closing the shop'))).toBe(true);
  });

  it('refuses a rhythm the table does not allow', async () => {
    await expect(setOverride({ customerId: c2, location: 'Seattle', override: { mode: 'every', weeks: 5, until: '' }, reason: 'Not a real rhythm', by: 'x' }, db)).rejects.toThrow();
  });

  it('lists the customers a rep owns today that belong on a list, leaving out closed and unowned ones', async () => {
    const mine = await trackedCustomers([maria], db);
    expect(mine.map((c) => c.id).sort()).toEqual([c1, c2].sort());
    expect(mine.every((c) => c.location === 'Seattle')).toBe(true);
    expect((await trackedCustomers([maria, daniel], db)).map((c) => c.id).sort()).toEqual([c1, c2, c3].sort());
    expect(await trackedCustomers([], db)).toEqual([]);
  });

  it('reads a week from in-person visits only, by anyone, with the last one before the week', async () => {
    forgetInPersonTypes();
    await visit(c1, '2026-11-01', 'Scheduled in Person Sales Meeting');
    await visit(c1, '2026-11-20', 'Quick Note'); // a note is not a visit
    await visit(c1, '2026-11-25', 'Important Remote Meeting/Call'); // nor a call
    await visit(c2, '2026-10-10', 'Resource Placement');
    await visit(c2, '2026-12-01', 'Unscheduled in Person Sales Call', daniel); // another rep's visit counts, inside the week
    await visit(c3, '2026-12-08', 'Formal Presentation'); // after the week: ignored

    const inputs = await weekInputs([c1, c2, c3, c5], WEEK, TODAY, db);
    expect(inputs.get(c1)).toEqual({ lastBefore: '2026-11-01', visitedIn: false, plannedOn: '' });
    expect(inputs.get(c2)).toEqual({ lastBefore: '2026-10-10', visitedIn: true, plannedOn: '' });
    expect(inputs.get(c3)).toEqual({ lastBefore: '', visitedIn: false, plannedOn: '' });
    expect(inputs.get(c5)).toEqual({ lastBefore: '', visitedIn: false, plannedOn: '' });
    expect(await lastInPersonVisit(c1, db)).toBe('2026-11-01');
    expect(await lastInPersonVisit(c5, db)).toBe('');
  });

  it('sees a calendar entry still ahead this week as planned, but not a cancelled or past one', async () => {
    const entry = (n: number, customerId: string, startsAt: string, status = 'Scheduled', activityType = 'Visit') =>
      db.insert(schema.schedules).values({ id: (0xe00000 + n).toString(16).padStart(24, '0'), userId: maria, customerId, startsAt, activityType, status } as never);
    await entry(1, c1, '2026-12-03 09:30:00');
    await entry(2, c1, '2026-12-02 09:30:00'); // earlier day wins
    await entry(3, c2, '2026-12-02 09:30:00', 'Cancelled');
    await entry(4, c3, '2026-11-29 09:30:00'); // before today
    await entry(5, c3, '2026-12-04 09:30:00', 'Scheduled', 'Call'); // a call isn't a visit
    const inputs = await weekInputs([c1, c2, c3], WEEK, TODAY, db);
    expect(inputs.get(c1)!.plannedOn).toBe('2026-12-02');
    expect(inputs.get(c2)!.plannedOn).toBe('');
    expect(inputs.get(c3)!.plannedOn).toBe('');
  });

  it('finds the days someone logged Personal Time Off inside the week', async () => {
    await visit(c1, '2026-12-01', 'Personal Time Off', daniel);
    await visit(c1, '2026-12-02', 'Personal Time Off', daniel);
    await visit(c1, '2026-12-09', 'Personal Time Off', daniel); // next week
    const off = await timeOffDays([maria, daniel], WEEK, db);
    expect([...(off.get(daniel) ?? [])].sort()).toEqual(['2026-12-01', '2026-12-02']);
    expect(off.has(maria)).toBe(false);
  });

  it('lets a reminder be claimed once per person, kind and day, and given back', async () => {
    expect(await claimReminder(maria, 'rep', '2026-11-30', db)).toBe(true);
    expect(await claimReminder(maria, 'rep', '2026-11-30', db)).toBe(false);
    expect(await claimReminder(maria, 'rep', '2026-12-03', db)).toBe(true);
    expect(await claimReminder(maria, 'manual', '2026-11-30', db)).toBe(true);
    // The morning follow-up push is stamped the same way (migration 0056 widened the kind check).
    expect(await claimReminder(maria, 'follow_up', '2026-11-30', db)).toBe(true);
    expect(await claimReminder(maria, 'follow_up', '2026-11-30', db)).toBe(false);
    expect(await claimReminder(daniel, 'follow_up', '2026-11-30', db)).toBe(true);
    expect(await reminderSent(maria, 'rep', '2026-11-30', db)).toBe(true);
    await releaseReminder(maria, 'rep', '2026-11-30', db);
    expect(await reminderSent(maria, 'rep', '2026-11-30', db)).toBe(false);
    expect(await claimReminder(maria, 'rep', '2026-11-30', db)).toBe(true);
  });
});
