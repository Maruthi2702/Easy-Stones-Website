import { describe, it, expect } from 'vitest';
import { dueMapOf, withDue, repIdsOf, dueLabel, dueKeyOf, matchesChip, chipCountsOf, applyChip, hasDueData, DUE_COLORS, DUE_KEYS } from './dueVisits';
import type { PersonWeek } from '../../api/visitCadence';
import type { Pin } from './types';

const item = (customerId: string, status: 'overdue' | 'due' | 'done', extra: Record<string, unknown> = {}) => ({
    customerId, company: customerId, contactName: '', city: '', level: '3', location: 'Seattle',
    weeks: 4, source: 'level' as const, status, dueOn: '2026-12-04', daysOverdue: status === 'overdue' ? 6 : 0, plannedOn: '', ...extra
});
const person = (items: ReturnType<typeof item>[], onLeave = false): PersonWeek => ({
    id: 'r1', name: 'Rep', branch: 'Seattle', today: '2026-12-02', week: { start: '2026-11-29', end: '2026-12-05' },
    you: true, canRemind: false, onLeave, daysOff: [], summary: { target: 0, done: 0, overdue: 0, planned: 0, left: 0, unplanned: 0 },
    lastWeek: { target: 0, done: 0, onLeave: false, missed: [] }, items, notDue: 0
});
const pin = (id: string, extra: Record<string, unknown> = {}) => ({ _id: id, coordinates: { lat: 47.6, lng: -122.3 }, recency: { key: 'recent', days: 5, label: '5 days ago' }, ...extra }) as unknown as Pin & { recency: { key: 'never' | 'overdue' | 'due' | 'recent' } };

describe('dueMapOf', () => {
    it('keys each listed customer by id', () => {
        const map = dueMapOf([person([item('a', 'overdue'), item('b', 'due'), item('c', 'done')])]);
        expect([...map.keys()]).toEqual(['a', 'b', 'c']);
        expect(map.get('a')).toMatchObject({ status: 'overdue', daysOverdue: 6 });
    });
    it('counts nobody due for a rep on leave', () => {
        expect(dueMapOf([person([item('a', 'overdue')], true)]).size).toBe(0);
    });
    it('handles no answer', () => {
        expect(dueMapOf(null).size).toBe(0);
        expect(dueMapOf(undefined).size).toBe(0);
    });
});

describe('withDue', () => {
    it('attaches what the schedule says and leaves others alone', () => {
        const map = dueMapOf([person([item('a', 'due')])]);
        const out = withDue([pin('a'), pin('b')], map);
        expect(out[0].due?.status).toBe('due');
        expect(out[1].due).toBeUndefined();
    });
    it('returns the same list when the schedule has nothing', () => {
        const pins = [pin('a')];
        expect(withDue(pins, new Map())).toBe(pins);
    });
});

describe('repIdsOf', () => {
    it('keeps ticked reps, sorted, and drops Unassigned and unticked ones', () => {
        const a = 'a'.repeat(24), b = 'b'.repeat(24);
        expect(repIdsOf({ [b]: true, [a]: true, unassigned: true, [`c${'c'.repeat(23)}`]: false })).toEqual([a, b]);
    });
});

describe('labels and keys', () => {
    it('words each state', () => {
        expect(dueLabel(undefined)).toBe('');
        expect(dueLabel({ status: 'done', dueOn: '', daysOverdue: 0, plannedOn: '' })).toBe('Visited this week');
        expect(dueLabel({ status: 'overdue', dueOn: '2026-11-27', daysOverdue: 1, plannedOn: '' })).toBe('Overdue by 1 day');
        expect(dueLabel({ status: 'overdue', dueOn: '2026-11-27', daysOverdue: 12, plannedOn: '' })).toBe('Overdue by 12 days');
        expect(dueLabel({ status: 'due', dueOn: '2026-12-04', daysOverdue: 0, plannedOn: '' })).toBe('Due Fri, Dec 4');
    });
    it('a pin the schedule doesn\'t list is "none", and every state has a colour in both themes', () => {
        expect(dueKeyOf({})).toBe('none');
        for (const theme of ['dark', 'light'] as const) for (const key of DUE_KEYS) expect(DUE_COLORS[theme][key]).toMatch(/^#/);
    });
});

describe('chips', () => {
    const due = (status: 'overdue' | 'due' | 'done', plannedOn = '') => ({ status, dueOn: '', daysOverdue: 0, plannedOn });
    const pins = [
        pin('o', { due: due('overdue') }),
        pin('d', { due: due('due') }),
        pin('p', { due: due('due', '2026-12-03') }),
        pin('x', { due: due('done') }),
        pin('n', { recency: { key: 'never', days: null, label: 'Never visited' } }),
        pin('q')
    ];
    it('due = still to visit; done and untracked are not', () => {
        expect(pins.filter(p => matchesChip(p, 'due')).map(p => p._id)).toEqual(['o', 'd', 'p']);
    });
    it('overdue, not planned, never visited', () => {
        expect(pins.filter(p => matchesChip(p, 'overdue')).map(p => p._id)).toEqual(['o']);
        expect(pins.filter(p => matchesChip(p, 'unplanned')).map(p => p._id)).toEqual(['o', 'd']);
        expect(pins.filter(p => matchesChip(p, 'never')).map(p => p._id)).toEqual(['n']);
    });
    it('counts and applies', () => {
        expect(chipCountsOf(pins)).toEqual({ due: 3, overdue: 1, unplanned: 2, never: 1 });
        expect(applyChip(pins, null)).toBe(pins);
        expect(applyChip(pins, 'overdue').map(p => p._id)).toEqual(['o']);
    });
});

describe('hasDueData', () => {
    it('needs the schedule to say something about a loaded customer', () => {
        const map = dueMapOf([person([item('a', 'due')])]);
        expect(hasDueData(map, [pin('a')])).toBe(true);
        expect(hasDueData(map, [pin('z')])).toBe(false);
        expect(hasDueData(new Map(), [pin('a')])).toBe(false);
    });
});
