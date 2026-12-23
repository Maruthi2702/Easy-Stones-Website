import { describe, expect, it } from 'vitest';
import { FLAG_ORDER, FLAG_WORDS, namesById, peopleFlags, reportsToName, staffWithPermissions } from './peopleFlags';
import type { RoleRecord, UserRecord } from '../types';

const u = (id: string, role: string, locs: string[], reportsToId: string | null = null, extra: Partial<UserRecord> = {}): UserRecord =>
    ({ _id: id, username: id, displayName: id.toUpperCase(), role, location: locs[0] === '*' ? '' : locs[0], assignedLocations: locs, reportsToId, ...extra });
const roles: RoleRecord[] = [
    { _id: 'r1', name: 'boss', displayName: 'Boss', permissions: ['view_all_visits'] },
    { _id: 'r2', name: 'mgr', displayName: 'Manager', permissions: ['view_branch_visits'] },
    { _id: 'r3', name: 'rep', displayName: 'Rep', permissions: ['write_weekly_report'] }
];

describe('the Users page warnings', () => {
    it('joins each person to their role’s switches, and gives a role it can’t read none', () => {
        const staff = staffWithPermissions([u('a', 'mgr', ['Kent']), u('b', 'gone_role', ['Kent'])], roles);
        expect(staff[0].permissions).toEqual(['view_branch_visits']);
        expect(staff[1].permissions).toEqual([]);
        expect(staff[0].id).toBe('a');
    });

    it('counts each warning and lists it on the person, worst first', () => {
        const users = [
            u('ceo', 'boss', ['*']),
            u('kmgr', 'mgr', ['Kent'], 'ceo'),
            u('zoe', 'rep', ['Kent'], 'ceo'), // skips the Kent manager
            u('sam', 'rep', ['Kent']), // writes a Weekly Report with no Reports to
            u('old', 'mgr', ['Kent'], 'ceo', { isActive: false }),
            u('kim', 'rep', ['Kent'], 'old') // manager deactivated
        ];
        const { byId, counts } = peopleFlags(users, roles);
        expect(counts).toEqual({ needsReportsTo: 1, managerInactive: 1, onLoop: 0, skipping: 1 });
        expect(byId.get('sam')).toEqual(['needsReportsTo']);
        expect(byId.get('kim')).toEqual(['managerInactive']);
        expect(byId.get('zoe')).toEqual(['skipping']);
        expect(byId.has('ceo')).toBe(false);
        expect(byId.has('old')).toBe(false);
    });

    it('flags both people on a loop', () => {
        const { byId, counts } = peopleFlags([u('a', 'rep', ['Kent'], 'b'), u('b', 'rep', ['Kent'], 'a')], roles);
        expect(counts.onLoop).toBe(2);
        expect(byId.get('a')).toEqual(['onLoop']);
    });

    it('gives nothing on an empty list', () => {
        expect(peopleFlags([], []).byId.size).toBe(0);
    });

    it('words every warning, singular and plural', () => {
        for (const f of FLAG_ORDER) {
            expect(FLAG_WORDS[f].chip(1)).toMatch(/^1 /);
            expect(FLAG_WORDS[f].chip(3)).toMatch(/^3 /);
            expect(FLAG_WORDS[f].row).toBeTruthy();
        }
        expect(FLAG_WORDS.needsReportsTo.chip(1)).toBe('1 needs a Reports to');
        expect(FLAG_WORDS.needsReportsTo.chip(2)).toBe('2 need a Reports to');
    });

    it('names the manager, says no one, and says when the manager is no longer on the list', () => {
        const users = [u('a', 'rep', ['Kent'], 'b'), u('b', 'mgr', ['Kent']), u('c', 'rep', ['Kent'], 'zzz'), u('d', 'rep', ['Kent'], null, { displayName: ' ' })];
        const names = namesById(users);
        expect(reportsToName(users[0], names)).toBe('B');
        expect(reportsToName(users[1], names)).toBe('');
        expect(reportsToName(users[2], names)).toBe('Someone no longer on the list');
        expect(names.get('d')).toBe('d');
    });
});
