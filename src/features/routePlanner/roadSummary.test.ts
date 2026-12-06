import { describe, it, expect } from 'vitest';
import { roadSummary, roadDay } from './roadSummary';
import { legsOfRoute } from './map/routeLine';
import type { DayStop, DaySummary } from './types';

const stop = (i: number): DayStop => ({
    _id: `c${i}`, coordinates: { lat: 47 + i / 10, lng: -122 }, recency: { key: 'never', days: null, label: '' },
    order: i, startTime: '', endTime: '', milesFromPrevious: 0
});
const day = [stop(1), stop(2), stop(3)];
// Laid out from straight lines: 12 miles, 30 minutes behind the wheel, done at 3:00 PM.
const straight: DaySummary = { stops: 3, miles: 12, drivingMinutes: 30, endsAt: '2026-12-07T15:00:00.000' };

describe('roadSummary', () => {
    it('takes the miles and driving time from the road legs, and moves the finish by the difference', () => {
        // Start point given: one leg into each stop. 20 mi in 50 min vs the 30 minutes estimated: 20 minutes later.
        const legs = [{ miles: 8, minutes: 20 }, { miles: 7, minutes: 15 }, { miles: 5, minutes: 14.2 }];
        expect(roadSummary(straight, day, legs, true)).toEqual({ stops: 3, miles: 20, drivingMinutes: 20 + 15 + 15, endsAt: '2026-12-07T15:20:00.000', road: true });
    });

    it('with no start point the first stop has no hop', () => {
        const legs = [{ miles: 6.04, minutes: 12 }, { miles: 4, minutes: 9 }];
        const got = roadSummary(straight, day, legs, false);
        expect(got.miles).toBe(10);
        expect(got.drivingMinutes).toBe(21);
        expect(got.road).toBe(true);
    });

    it('keeps the five-minute floor for a hop between neighbours, but not for no hop at all', () => {
        const legs = [{ miles: 0, minutes: 0 }, { miles: 0.2, minutes: 1 }, { miles: 0.3, minutes: 1 }];
        expect(roadSummary(straight, day, legs, true).drivingMinutes).toBe(10);
    });

    it('can finish earlier than the estimate', () => {
        const legs = [{ miles: 2, minutes: 6 }, { miles: 2, minutes: 6 }, { miles: 2, minutes: 6 }];
        expect(roadSummary(straight, day, legs, true).endsAt).toBe('2026-12-07T14:48:00.000');
    });

    it('leaves the straight-line summary alone with no answer, an empty day, or legs that do not fit the stops', () => {
        expect(roadSummary(straight, day, null, true)).toBe(straight);
        expect(roadSummary(straight, [], [{ miles: 1, minutes: 1 }], true)).toBe(straight);
        expect(roadSummary(straight, day, [{ miles: 1, minutes: 1 }], true)).toBe(straight);
        expect(roadSummary(straight, day, [{ miles: 1, minutes: 1 }, { miles: 1, minutes: 1 }, { miles: 1, minutes: 1 }], false)).toBe(straight);
    });
});

describe('legsOfRoute', () => {
    it('reads metres and "123s" into miles and minutes', () => {
        const got = legsOfRoute({ legs: [{ distanceMeters: 16093.44, duration: '1500s' }, { distanceMeters: 1609.344, duration: '90.5s' }] });
        expect(got?.[0].miles).toBeCloseTo(10, 5);
        expect(got?.[0].minutes).toBeCloseTo(25, 5);
        expect(got?.[1].minutes).toBeCloseTo(1.508, 2);
    });

    it('reads a value the API left out as zero (it leaves out zeros)', () => {
        expect(legsOfRoute({ legs: [{ duration: '0s' }, {}] })).toEqual([{ miles: 0, minutes: 0 }, { miles: 0, minutes: 0 }]);
    });

    it('answers null when there are no legs', () => {
        expect(legsOfRoute(undefined)).toBeNull();
        expect(legsOfRoute({})).toBeNull();
        expect(legsOfRoute({ legs: [] })).toBeNull();
    });
});

describe('roadDay', () => {
    // Straight-line day: starts 9:00 (first drive 10 min, so the clock began 8:50), 30 minutes at each stop.
    const timed = (i: number, start: string, end: string, drive: number): DayStop => ({ ...stop(i), startTime: start, endTime: end, driveMinutes: drive });
    const planned = [
        timed(1, '2026-12-07T09:00:00.000', '2026-12-07T09:30:00.000', 10),
        timed(2, '2026-12-07T09:45:00.000', '2026-12-07T10:15:00.000', 15),
        timed(3, '2026-12-07T10:20:00.000', '2026-12-07T10:50:00.000', 5)
    ];

    it('re-times each arrival from the road legs and keeps the minutes at each stop', () => {
        const legs = [{ miles: 8, minutes: 20 }, { miles: 7, minutes: 25.2 }, { miles: 0, minutes: 0 }];
        const got = roadDay(planned, legs, true);
        expect(got.map(s => [s.startTime, s.endTime, s.driveMinutes, s.milesFromPrevious])).toEqual([
            ['2026-12-07T09:10:00.000', '2026-12-07T09:40:00.000', 20, 8],
            ['2026-12-07T10:06:00.000', '2026-12-07T10:36:00.000', 26, 7],
            ['2026-12-07T10:36:00.000', '2026-12-07T11:06:00.000', 0, 0]
        ]);
    });

    it('ends exactly when roadSummary says the day ends', () => {
        const legs = [{ miles: 8, minutes: 20 }, { miles: 7, minutes: 25.2 }, { miles: 4, minutes: 9 }];
        const summary: DaySummary = { stops: 3, miles: 12, drivingMinutes: 30, endsAt: planned[2].endTime };
        expect(roadDay(planned, legs, true)[2].endTime).toBe(roadSummary(summary, planned, legs, true).endsAt);
    });

    it('with no start point the first stop has no hop and keeps its time', () => {
        const got = roadDay(planned, [{ miles: 6, minutes: 12 }, { miles: 4, minutes: 9 }], false);
        expect(got[0].startTime).toBe('2026-12-07T08:50:00.000');
        expect(got[1].startTime).toBe('2026-12-07T09:32:00.000');
    });

    it('hands back the same stops with no answer, or legs that do not fit', () => {
        expect(roadDay(planned, null, true)).toBe(planned);
        expect(roadDay(planned, [{ miles: 1, minutes: 1 }], true)).toBe(planned);
        expect(roadDay([], [], true)).toEqual([]);
    });
});
