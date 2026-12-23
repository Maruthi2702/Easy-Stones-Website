/**
 * The Dashboard's follow-up read on Postgres (PGlite) sends only visits that carry a follow-up
 * (ISS-P-01), and every rule that reads it — the Follow-ups tab, its counts, "done this week", the
 * Visits tab's panel, the tile — gives the same answer it gave over the old read of every visit.
 * The old read is reproduced as the same query with no follow-up filter (every visit in scope).
 */
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { openDb, migrateDb, type OpenDb } from '../client.ts';
import { customers, visits, visitFollowUpEvents } from '../schema/customers.ts';
import { locations, users, roles } from '../schema/reference.ts';
import { dashboardVisits } from './dashboard.postgres.ts';
import { followUpsInView, followUpCounts, withStatus, doneThisWeek, FOLLOW_UP_RANGE_IDS } from '../../utils/followUpList.ts';
import { pickPanelFollowUps } from '../../utils/followUpPanel.ts';
import type { Loose } from '../../types/records.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const today = '2026-12-22';
const rep = hex(100), other = hex(101);
let pg: OpenDb;

const visit = (n: number, fields: Loose = {}) => ({
  id: hex(1000 + n), customerId: hex(500 + (n % 2)), position: n, visitDate: fields.visitDate ?? '2026-12-10',
  visitType: 'Phone Call', notes: '', outcome: '', followUp: '', followUpDate: null,
  createdById: n % 3 === 0 ? other : rep, createdByName: 'Rep', createdAt: '2026-12-10T10:00:00.000', ...fields
});

const rows = [
  visit(0),                                                                   // no follow-up at all
  visit(1, { notes: 'Bid sent' }),                                            // notes only
  visit(2, { followUp: 'Call back', followUpDate: '2026-12-22' }),            // due today
  visit(3, { followUp: 'Send samples', followUpDate: '2026-12-01' }),         // overdue
  visit(4, { followUp: 'Visit again' }),                                      // note, no due day (falls back to visit day)
  visit(5, { followUpDate: '2026-12-30' }),                                   // due day, no note
  visit(6, { followUp: '   ' }),                                              // whitespace only: not a follow-up by the rules
  visit(7, { followUp: 'Ordered', followUpDate: '2026-12-20', followUpDoneAt: '2026-12-21T09:00:00.000', followUpDoneOn: '2026-12-21', followUpOutcome: 'Ordered' }),
  visit(8, { followUpDoneAt: '2026-12-21T11:00:00.000', followUpDoneOn: '2026-12-21' }), // a done stamp with the note cleared later
  visit(9, { followUp: 'Old', followUpDate: '2025-01-05', visitDate: '2025-01-01' }),     // long overdue
  visit(10, { followUp: 'Next year', followUpDate: '2027-02-01' })
];

beforeAll(async () => {
  pg = await openDb('pglite:memory');
  await migrateDb(pg.db, 'pglite:memory');
  const db = pg.db as Loose;
  await db.insert(locations).values([{ id: hex(1), name: 'Seattle' }]);
  await db.insert(roles).values({ id: hex(9), name: 'sales_rep', displayName: 'Sales rep' }).onConflictDoNothing();
  await db.insert(users).values([rep, other].map((id, i) => ({ id, username: `rep${i}`, displayName: `Rep ${i}`, passwordHash: 'x', role: 'sales_rep', homeLocationId: hex(1) })));
  await db.insert(customers).values([0, 1].map((i) => ({ id: hex(500 + i), company: `Company ${i}`, contactName: 'Contact', email: `c${i}@example.test`, locationId: hex(1), city: 'Kent', phone: '2065550100' })));
  await db.insert(visits).values(rows);
  await db.insert(visitFollowUpEvents).values([
    { visitId: hex(1003), position: 0, action: 'snooze', at: '2026-11-20T10:00:00.000', on: '2026-11-20', by: rep, byName: 'Rep', from: '2026-11-25', to: '2026-12-01' },
    { visitId: hex(1003), position: 1, action: 'note', at: '2026-11-21T10:00:00.000', on: '2026-11-21', by: rep, byName: 'Rep', note: 'Left a message' }
  ]);
}, 60_000);
afterAll(async () => { await pg?.close(); });

const ids = (list: Loose[]) => list.map((r) => String(r._id ?? r.id)).sort();

describe('Dashboard follow-up read (Postgres)', () => {
  it('sends only visits with a note, a due day or a done stamp', async () => {
    const got = await dashboardVisits(pg.db, { people: '*', startDate: null, endDate: null, filterType: 'followup' });
    expect(ids(got)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => hex(1000 + n)).sort());
    expect(got.find((r) => r._id === hex(1003))?.followUpHistory).toHaveLength(2);
    expect(got[0]).toHaveProperty('phone', '2065550100');
  });

  it.each(['*', 'rep only'] as const)('every rule gives the same answer as over every visit (%s)', async (who) => {
    const people = who === '*' ? '*' as const : new Set([rep]);
    const fresh = await dashboardVisits(pg.db, { people, startDate: null, endDate: null, filterType: 'followup' });
    const everything = await dashboardVisits(pg.db, { people, startDate: null, endDate: null });
    expect(everything.length).toBeGreaterThan(fresh.length);
    for (const range of FOLLOW_UP_RANGE_IDS) {
      const q = { range, from: range === 'custom' ? '2026-12-01' : '', to: range === 'custom' ? '2026-12-31' : '' };
      const a = followUpsInView(fresh, q, today), b = followUpsInView(everything, q, today);
      expect(ids(a)).toEqual(ids(b));
      expect(followUpCounts(a, today)).toEqual(followUpCounts(b, today));
      expect(ids(withStatus(a, 'pending'))).toEqual(ids(withStatus(b, 'pending')));
    }
    expect(doneThisWeek(fresh, today)).toBe(doneThisWeek(everything, today));
    expect(pickPanelFollowUps(fresh, today)).toEqual(pickPanelFollowUps(everything, today));
  });

  it("keeps Today's special case (due today or later only)", async () => {
    const day = new Date(`${today}T00:00:00Z`), end = new Date(`${today}T23:59:59Z`);
    const got = await dashboardVisits(pg.db, { people: '*', startDate: day, endDate: end, filterType: 'followup' });
    expect(ids(got)).toEqual([2, 5, 10].map((n) => hex(1000 + n)).sort());
  });

  it('reads the history of many visits with one parameter (no per-visit placeholders)', async () => {
    const many = Array.from({ length: 1500 }, (_, i) => visit(100 + i, { followUp: 'Call', followUpDate: '2026-12-23', createdById: rep }));
    for (let i = 0; i < many.length; i += 500) await (pg.db as Loose).insert(visits).values(many.slice(i, i + 500));
    const got = await dashboardVisits(pg.db, { people: '*', startDate: null, endDate: null, filterType: 'followup' });
    expect(got.length).toBeGreaterThanOrEqual(1500);
    expect(got.find((r) => r._id === hex(1003))?.followUpHistory?.map((e: Loose) => e.action)).toEqual(['snooze', 'note']);
  });
});
