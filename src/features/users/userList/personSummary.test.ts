// The person panel's numbers: the Reports to chain (with a deactivated manager marked), direct reports, everyone
// below, and whose work the person sees on each people feature, counted by scopeOf like every screen.
import { describe, it, expect } from 'vitest';
import { personSummary, reachFor, seesLabel, type FeatureReach } from './personSummary';
import type { RoleRecord, UserRecord } from '../types';

const roles: RoleRecord[] = [
    { _id: 'r0', name: 'ceo', displayName: 'CEO', permissions: ['view_all_visits'] } as RoleRecord,
    { _id: 'r1', name: 'manager', displayName: 'Manager', permissions: ['view_people_visits'] } as RoleRecord,
    { _id: 'r2', name: 'branch', displayName: 'Branch', permissions: ['view_branch_visits'] } as RoleRecord,
    { _id: 'r3', name: 'rep', displayName: 'Rep', permissions: [] } as RoleRecord
];
const u = (id: string, role: string, extra: Partial<UserRecord> = {}): UserRecord =>
    ({ _id: id, username: id, displayName: id.toUpperCase(), role, assignedLocations: ['Kent'], location: 'Kent', isActive: true, ...extra } as UserRecord);
const users: UserRecord[] = [
    u('ceo', 'ceo', { assignedLocations: ['*'] }),
    u('mgr', 'manager', { reportsToId: 'ceo' }),
    u('gone', 'manager', { reportsToId: 'ceo', isActive: false }),
    u('ann', 'rep', { reportsToId: 'mgr' }),
    u('bob', 'rep', { reportsToId: 'mgr' }),
    u('cal', 'rep', { reportsToId: 'ann' }),
    u('dee', 'rep', { reportsToId: 'gone', location: 'Seattle', assignedLocations: ['Seattle'] }),
    u('bra', 'branch', { reportsToId: 'ceo' })
];
const visits = (r: FeatureReach[]) => r.find((f) => f.id === 'visits_view') as FeatureReach;

describe('personSummary', () => {
    it('reads the chain top down, lists direct reports A–Z and counts everyone below', () => {
        const s = personSummary(users.find((x) => x._id === 'mgr')!, users, roles);
        expect(s.chain.map((c) => c.id)).toEqual(['ceo']);
        expect(s.direct.map((d) => d.name)).toEqual(['ANN', 'BOB']);
        expect(s.belowCount).toBe(3);
    });
    it('marks a deactivated manager in the chain and leaves deactivated people out of direct reports', () => {
        const dee = personSummary(users.find((x) => x._id === 'dee')!, users, roles);
        expect(dee.chain).toEqual([{ id: 'ceo', name: 'CEO', inactive: false }, { id: 'gone', name: 'GONE', inactive: true }]);
        const ceo = personSummary(users[0], users, roles);
        expect(ceo.direct.map((d) => d.id)).toEqual(['bra', 'mgr']);
    });
    it('counts whose work each level sees, never the person themselves', () => {
        const by = (id: string) => visits(personSummary(users.find((x) => x._id === id)!, users, roles).reach);
        expect(by('ceo').sees).toBe('everyone');
        expect(by('mgr').sees).toBe(3);
        expect(by('ann').sees).toBe(0);
        expect(by('ann').levelLabel).toBeTruthy();
        expect(typeof by('bra').sees).toBe('number');
        expect(by('bra').sees).toBeGreaterThan(0);
    });
    it('a person missing from the staff list still gets a summary', () => {
        const ghost = u('zed', 'rep');
        const s = personSummary(ghost, users, roles);
        expect(s.chain).toEqual([]);
        expect(s.direct).toEqual([]);
        expect(s.belowCount).toBe(0);
    });
});

describe('reachFor and seesLabel', () => {
    it('is Off for a feature the switches leave off', () => {
        const reach = reachFor({ _id: 'x', id: 'x' }, [], []);
        const off = reach.find((r) => r.level === 'none');
        expect(off?.sees).toBeNull();
        expect(seesLabel(off!)).toBe('Off');
    });
    it('words every case', () => {
        const r = (sees: FeatureReach['sees']) => ({ id: 'a', label: '', card: '', level: 'own', levelLabel: '', sees });
        expect(seesLabel(r('everyone'))).toBe('Everyone');
        expect(seesLabel(r(0))).toBe('Only their own');
        expect(seesLabel(r(1))).toBe('1 person');
        expect(seesLabel(r(5))).toBe('5 people');
    });
});
