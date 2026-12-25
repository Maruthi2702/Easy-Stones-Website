import { describe, expect, it } from 'vitest';
import { allParents, chartFor, chartSize, openAtStart, worksAt } from './orgChartRows';
import type { UserRecord } from '../types';

const u = (id: string, locs: string[], reportsToId: string | null = null, extra: Partial<UserRecord> = {}): UserRecord =>
    ({ _id: id, username: id, displayName: id, role: 'rep', location: locs[0] === '*' ? '' : locs[0], assignedLocations: locs, reportsToId, ...extra });

const staff = [
    u('ceo', ['*']),
    u('kmgr', ['Kent'], 'ceo'), u('k1', ['Kent'], 'kmgr'), u('k2', ['Kent'], 'kmgr'),
    u('smgr', ['Seattle'], 'ceo'), u('s1', ['Seattle'], 'smgr'),
    u('alone', ['Boise']),
    u('gone', ['Kent'], 'ceo', { isActive: false })
];

describe('the org chart', () => {
    it('knows who works where (home, assigned, All locations)', () => {
        expect(worksAt(staff[0], 'Kent')).toBe(true);
        expect(worksAt(staff[1], 'Kent')).toBe(true);
        expect(worksAt(staff[1], 'Seattle')).toBe(false);
        expect(worksAt(staff[1], '')).toBe(true);
        expect(worksAt({ location: 'Kent' }, 'Kent')).toBe(true);
    });

    it('puts the biggest tree first, then people on their own, and leaves out the deactivated', () => {
        const rows = chartFor(staff);
        expect(rows.map((r) => r.id)).toEqual(['ceo', 'alone']);
        expect(rows[0].below).toBe(5);
        expect(chartSize(rows)).toBe(7);
    });

    it('narrows to one location and keeps the people above them, marked as elsewhere', () => {
        const rows = chartFor(staff, 'Seattle');
        expect(rows.map((r) => r.id)).toEqual(['ceo']);
        expect(rows[0].here).toBe(true); // All locations works everywhere
        expect(rows[0].reports.map((r) => r.id)).toEqual(['smgr']);
        expect(rows[0].reports[0].reports.map((r) => r.id)).toEqual(['s1']);
        expect(chartSize(rows)).toBe(3);
    });

    it('fades a manager who works elsewhere but has people here', () => {
        const people = [u('reg', ['Tacoma']), u('r1', ['Kent'], 'reg')];
        const rows = chartFor(people, 'Kent');
        expect(rows[0].here).toBe(false);
        expect(rows[0].reports[0].here).toBe(true);
    });

    it('shows only All locations people at a location nobody else works at, and nobody when there are none', () => {
        const rows = chartFor(staff, 'Denver');
        expect(rows.map((r) => r.id)).toEqual(['ceo']);
        expect(rows[0].reports).toEqual([]);
        expect(chartFor(staff.slice(1), 'Denver')).toEqual([]);
    });

    it('opens the top two levels at start, and Expand all opens every manager', () => {
        const rows = chartFor(staff);
        expect([...openAtStart(rows)].sort()).toEqual(['ceo', 'kmgr', 'smgr']);
        expect([...openAtStart(rows, 1)]).toEqual(['ceo']);
        expect([...allParents(rows)].sort()).toEqual(['ceo', 'kmgr', 'smgr']);
    });
});
