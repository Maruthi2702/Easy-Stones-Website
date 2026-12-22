// @vitest-environment jsdom
// The planner's data hook (useSalesPlannerData): Next / Previous in the Month
// view from the 29th–31st moves exactly one month (Oct 31 used to jump to Dec 1),
// the Day and Week steps, and "today" moving on with the clock — the Today tag's
// day, the "N stops today" count — when the planner is left open past midnight
// or a sleeping tab is shown again. The schedule's cache is a stand-in.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import type { PlannerItem } from './plannerSchedule';

let items: PlannerItem[] = [];
vi.mock('./plannerSchedule', () => ({
    getCachedPlannerRange: () => items,
    loadPlannerRange: () => Promise.resolve(items),
    subscribePlannerSchedule: () => () => {},
    setPlannerUser: () => {},
    plannerRangeKey: (a: string, b: string, v = '') => `${a}|${b}|${v}`
}));

const { default: useSalesPlannerData } = await import('./useSalesPlannerData');
const { dayKey } = await import('./salesPlanner');

const stop = (id: string, startTime: string): PlannerItem => ({ _id: id, startTime, activityType: 'Visit', status: 'Scheduled' });

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    items = [];
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

function mount(at: Date) {
    vi.setSystemTime(at);
    const hook = renderHook(() => useSalesPlannerData('u1'));
    return hook;
}

describe('Next / Previous', () => {
    it('the Month view moves one month from the 31st, forward and back', () => {
        const { result } = mount(new Date(2026, 9, 31, 10, 0));
        act(() => { result.current.setViewMode('month'); result.current.setCurrentDate(new Date(2026, 9, 31)); });

        act(() => result.current.stepPeriod(1));
        expect(dayKey(result.current.currentDate)).toBe('2026-11-30');
        expect(dayKey(result.current.range.start)).toBe('2026-11-01');

        act(() => result.current.stepPeriod(1));
        expect(dayKey(result.current.currentDate)).toBe('2026-12-30');

        act(() => result.current.stepPeriod(-1));
        act(() => result.current.stepPeriod(-1));
        expect(dayKey(result.current.currentDate).slice(0, 7)).toBe('2026-10');
    });

    it('from Jan 29–31 lands in February, never March', () => {
        const { result } = mount(new Date(2026, 0, 31, 10, 0));
        act(() => { result.current.setViewMode('month'); result.current.setCurrentDate(new Date(2026, 0, 29)); });
        act(() => result.current.stepPeriod(1));
        expect(dayKey(result.current.currentDate)).toBe('2026-02-28');
    });

    it('the Day and Week views move a day and a week', () => {
        const { result } = mount(new Date(2026, 9, 31, 10, 0));
        act(() => { result.current.setViewMode('day'); result.current.setCurrentDate(new Date(2026, 9, 31)); });
        act(() => result.current.stepPeriod(1));
        expect(dayKey(result.current.currentDate)).toBe('2026-11-01');
        act(() => result.current.setViewMode('week'));
        act(() => result.current.stepPeriod(-1));
        expect(dayKey(result.current.currentDate)).toBe('2026-10-25');
    });

    it('a step from a timer (the edge flip mid-drag) reads the latest day, not the one it started on', () => {
        const { result } = mount(new Date(2026, 9, 31, 10, 0));
        act(() => { result.current.setViewMode('month'); result.current.setCurrentDate(new Date(2026, 9, 31)); });
        const step = result.current.stepPeriod;
        act(() => { step(1); step(1); });
        expect(dayKey(result.current.currentDate)).toBe('2026-12-30');
    });
});

describe('today, with the planner left open', () => {
    it('moves on within a minute of midnight, with the count of today\'s stops', () => {
        items = [stop('a', '2026-12-22T15:00:00.000'), stop('b', '2026-12-23T09:00:00.000'), stop('c', '2026-12-23T11:00:00.000')];
        const { result } = mount(new Date(2026, 11, 22, 23, 59, 30));
        act(() => { result.current.setViewMode('week'); result.current.setCurrentDate(new Date(2026, 11, 22)); });
        expect(dayKey(result.current.today)).toBe('2026-12-22');
        expect(result.current.todayCount).toBe(1);

        act(() => { vi.advanceTimersByTime(60_000); });
        expect(dayKey(result.current.today)).toBe('2026-12-23');
        expect(result.current.todayCount).toBe(2);
    });

    it('keeps the same Date for today through the day, so nothing redraws for it each minute', () => {
        const { result } = mount(new Date(2026, 11, 22, 10, 0));
        const first = result.current.today;
        act(() => { vi.advanceTimersByTime(5 * 60_000); });
        expect(result.current.today).toBe(first);
    });

    it('a tab woken after a night asleep reads the day again as soon as it is shown', () => {
        const { result } = mount(new Date(2026, 11, 22, 18, 0));
        expect(dayKey(result.current.today)).toBe('2026-12-22');
        // Asleep: the clock moved on and no tick ran.
        vi.setSystemTime(new Date(2026, 11, 23, 7, 30));
        let state = 'hidden';
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(dayKey(result.current.today)).toBe('2026-12-22'); // going hidden reads nothing
        state = 'visible';
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(dayKey(result.current.today)).toBe('2026-12-23');
    });

    it('says no count for today while today is not on screen', () => {
        items = [stop('a', '2026-12-22T15:00:00.000')];
        const { result } = mount(new Date(2026, 11, 22, 10, 0));
        act(() => { result.current.setViewMode('week'); result.current.setCurrentDate(new Date(2027, 2, 3)); });
        expect(result.current.todayCount).toBeNull();
    });
});
