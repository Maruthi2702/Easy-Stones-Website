import { describe, it, expect } from 'vitest';
import { cycleOf, inText } from './visitCycle';

describe('inText', () => {
    it('says days up to two weeks, then weeks', () => {
        expect(inText(0)).toBe('today');
        expect(inText(1)).toBe('tomorrow');
        expect(inText(-1)).toBe('yesterday');
        expect(inText(-3)).toBe('3 days ago');
        expect(inText(9)).toBe('in 9 days');
        expect(inText(14)).toBe('in 2 weeks');
        expect(inText(42)).toBe('in 6 weeks');
    });
});

describe('cycleOf', () => {
    it('starts at the left of the bar on the day of the last visit', () => {
        const c = cycleOf({ lastVisit: '2026-12-01', nextDue: '2027-01-12', today: '2026-12-01' })!;
        expect(c).toMatchObject({ tone: 'ok', pill: 'On track', inText: 'in 6 weeks', left: 42, pct: 0, todayText: 'Today · day 0 of 42' });
    });

    it('moves along the bar and turns to "Due soon" in the last week', () => {
        const mid = cycleOf({ lastVisit: '2026-12-01', nextDue: '2027-01-12', today: '2026-12-22' })!;
        expect(mid.pct).toBe(50);
        expect(mid.pill).toBe('On track');
        const soon = cycleOf({ lastVisit: '2026-12-01', nextDue: '2027-01-12', today: '2027-01-08' })!;
        expect(soon).toMatchObject({ tone: 'warn', pill: 'Due soon', left: 4 });
    });

    it('says due today, and then how late once it is past', () => {
        expect(cycleOf({ lastVisit: '2026-12-01', nextDue: '2027-01-12', today: '2027-01-12' })).toMatchObject({ tone: 'warn', pill: 'Due today', pct: 100 });
        const late = cycleOf({ lastVisit: '2026-11-01', nextDue: '2026-11-29', today: '2026-11-30' })!;
        expect(late).toMatchObject({ tone: 'late', pill: 'Overdue by 1 day', pct: 100, todayText: 'Today · 1 day late' });
        expect(cycleOf({ lastVisit: '2026-11-01', nextDue: '2026-11-29', today: '2026-12-04' })!.pill).toBe('Overdue by 5 days');
    });

    it('draws no bar for a customer never visited, but still says when it is due', () => {
        const c = cycleOf({ lastVisit: '', nextDue: '2027-01-12', today: '2026-12-01' })!;
        expect(c.pct).toBeNull();
        expect(c.todayText).toBe('Today');
        expect(c.pill).toBe('On track');
    });

    it('has nothing to say without a due day or a today', () => {
        expect(cycleOf({ lastVisit: '2026-12-01', nextDue: '', today: '2026-12-01' })).toBeNull();
        expect(cycleOf({ lastVisit: '2026-12-01', nextDue: '2027-01-12', today: '' })).toBeNull();
    });
});
