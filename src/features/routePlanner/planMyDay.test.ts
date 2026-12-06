import { describe, it, expect } from 'vitest';
import { suggestDay, suggestionLine, urgencyOf, fitByRoad, DAY_ENDS_AT } from './planMyDay';
import type { Suggestion } from './planMyDay';
import type { DueInfo } from './dueVisits';
import type { MapPin } from './types';

// Downtown Seattle is the rep's spot; each 0.01° of latitude is about 0.7 mile.
const HERE = { lat: 47.6, lng: -122.33 };
const pin = (id: string, dLat: number, due?: Partial<DueInfo> & { status: DueInfo['status'] }, extra: Record<string, unknown> = {}): MapPin => ({
    _id: id, company: id, coordinates: { lat: HERE.lat + dLat, lng: HERE.lng },
    recency: { key: 'recent', days: 10, label: '10 days ago' },
    ...(due ? { due: { dueOn: '2026-12-04', daysOverdue: 0, plannedOn: '', ...due } } : {}),
    ...extra
}) as unknown as MapPin;

const opts = { origin: HERE, date: '2026-12-03', startAt: '09:00', stopMinutes: 45 };

describe('suggestDay', () => {
    it('is null when nothing is due', () => {
        expect(suggestDay([pin('a', 0.01, { status: 'done' }), pin('b', 0.02)], opts)).toBeNull();
        expect(suggestDay([], opts)).toBeNull();
    });

    it('picks due customers only, never done ones or ones with a visit already planned', () => {
        const got = suggestDay([
            pin('due', 0.01, { status: 'due' }),
            pin('done', 0.012, { status: 'done' }),
            pin('planned', 0.013, { status: 'due', plannedOn: '2026-12-04' }),
            pin('untracked', 0.014)
        ], opts)!;
        expect(got.ids).toEqual(['due']);
        expect(got.basis).toBe('schedule');
    });

    it('takes an overdue customer before a due one when both are about as close', () => {
        const got = suggestDay([pin('due', 0.01, { status: 'due' }), pin('late', 0.012, { status: 'overdue', daysOverdue: 14 })], { ...opts, maxStops: 1 })!;
        expect(got.ids).toEqual(['late']);
        expect(got.overdue).toBe(1);
    });

    it('keeps the day near the start: a far cluster is left out', () => {
        const near = [pin('n1', 0.01, { status: 'due' }), pin('n2', 0.02, { status: 'due' }), pin('n3', 0.03, { status: 'due' })];
        const far = pin('far', 3, { status: 'due' }); // ~200 miles away
        const got = suggestDay([...near, far], opts)!;
        expect(got.ids.sort()).toEqual(['n1', 'n2', 'n3']);
        expect(got.leftOut).toBe(1);
    });

    it('stops when the day is full: nothing ends after the working day', () => {
        const many = Array.from({ length: 20 }, (_, i) => pin(`c${i}`, 0.005 * (i + 1), { status: 'due' }));
        const got = suggestDay(many, { ...opts, stopMinutes: 90 })!;
        expect(got.ids.length).toBeLessThan(20);
        const end = new Date(got.endsAt!);
        expect(end.getHours() * 60 + end.getMinutes()).toBeLessThanOrEqual(17 * 60);
        expect(DAY_ENDS_AT).toBe('17:00');
    });

    it('caps the number of stops', () => {
        const many = Array.from({ length: 30 }, (_, i) => pin(`c${i}`, 0.002 * (i + 1), { status: 'due' }));
        expect(suggestDay(many, { ...opts, stopMinutes: 10 })!.ids.length).toBe(12);
        expect(suggestDay(many, { ...opts, stopMinutes: 10, maxStops: 5 })!.ids.length).toBe(5);
    });

    it('returns the stops in driving order from the start', () => {
        const got = suggestDay([pin('far', 0.05, { status: 'due' }), pin('mid', 0.03, { status: 'due' }), pin('near', 0.01, { status: 'due' })], opts)!;
        expect(got.ids).toEqual(['near', 'mid', 'far']);
    });

    it('skips customers marked Not interested and ones with no point on the map', () => {
        const got = suggestDay([
            pin('no', 0.01, { status: 'due' }, { status: 'Not Interested' }),
            pin('nowhere', 0.01, { status: 'due' }, { coordinates: null }),
            pin('ok', 0.02, { status: 'due' })
        ], opts)!;
        expect(got.ids).toEqual(['ok']);
    });

    it('falls back to the oldest visits when the schedule says nothing about anyone', () => {
        const old = pin('old', 0.01, undefined, { recency: { key: 'overdue', days: 120, label: '120 days ago' } });
        const never = pin('never', 0.02, undefined, { recency: { key: 'never', days: null, label: 'Never visited' } });
        const fresh = pin('fresh', 0.015);
        const got = suggestDay([old, never, fresh], opts)!;
        expect(got.basis).toBe('oldest');
        expect(got.ids.sort()).toEqual(['never', 'old']);
    });

    it('without a position starts from the middle of the candidates', () => {
        const got = suggestDay([pin('a', 0.01, { status: 'due' }), pin('b', 0.02, { status: 'due' })], { ...opts, origin: null })!;
        expect(got.ids.sort()).toEqual(['a', 'b']);
    });
});

describe('urgencyOf', () => {
    it('ranks overdue above due, and more overdue above less', () => {
        const due = pin('d', 0, { status: 'due' });
        const a = pin('a', 0, { status: 'overdue', daysOverdue: 3 });
        const b = pin('b', 0, { status: 'overdue', daysOverdue: 20 });
        expect(urgencyOf(b, 'schedule')).toBeGreaterThan(urgencyOf(a, 'schedule'));
        expect(urgencyOf(a, 'schedule')).toBeGreaterThan(urgencyOf(due, 'schedule'));
    });
});

describe('suggestionLine', () => {
    it('says what was picked', () => {
        const line = suggestionLine({ ids: ['a', 'b', 'c'], overdue: 2, miles: 31.4, endsAt: '2026-12-03T15:40:00.000', basis: 'schedule', leftOut: 0 });
        expect(line).toContain('3 customers');
        expect(line).toContain('2 overdue');
        expect(line).toContain('about 31.4 mi');
        expect(line).toMatch(/ends 3:40/);
    });
    it('names the fallback', () => {
        expect(suggestionLine({ ids: ['a'], overdue: 0, miles: 1, endsAt: null, basis: 'oldest', leftOut: 0 })).toContain('no visit schedule');
    });

    it('says the road miles and finish when it is given them', () => {
        const line = suggestionLine({ ids: ['a', 'b'], overdue: 1, miles: 31.4, endsAt: '2026-12-03T15:40:00.000', basis: 'schedule', leftOut: 0 }, { miles: 38.2, endsAt: '2026-12-03T16:05:00.000' });
        expect(line).toBe('2 customers · 1 overdue · 38.2 mi by road · ends 4:05 PM');
    });
});

describe('fitByRoad', () => {
    // Four stops one after another (each hop about 0.7 mile by line), starting from HERE at 9:00, 45 minutes at each.
    const pins = ['a', 'b', 'c', 'd'].map((id, i) => pin(id, 0.01 * (i + 1), { status: 'due' }));
    const got: Suggestion = { ids: ['a', 'b', 'c', 'd'], overdue: 0, miles: 3, endsAt: '2026-12-03T12:30:00.000', basis: 'schedule', leftOut: 1 };
    const base = { origin: HERE, date: '2026-12-03', startAt: '09:00', stopMinutes: 45 };
    const legs = (minutesPerHop: number) => async () => [1, 2, 3, 4].map(() => ({ miles: 10, minutes: minutesPerHop }));

    it('keeps the day when it still ends by 5 PM by road, with the road\'s miles and finish', async () => {
        // 4 x 20 min driving + 4 x 45 min at the stops = 4h20m: 9:00 to 1:20 PM.
        const fit = await fitByRoad(got, pins, base, legs(20));
        expect(fit.ids).toEqual(['a', 'b', 'c', 'd']);
        expect(fit.miles).toBe(40);
        expect(fit.endsAt).toBe('2026-12-03T13:20:00.000');
        expect(fit.road).toBe(true);
        expect(fit.leftOut).toBe(1);
    });

    it('drops stops from the end until the road day ends by 5 PM, and counts them as left out', async () => {
        // 105 minutes between stops and 45 at each: all four end 7:00 PM, three end 4:30 PM.
        const three = await fitByRoad(got, pins, base, legs(105));
        expect(three.ids).toEqual(['a', 'b', 'c']);
        expect(three.endsAt).toBe('2026-12-03T16:30:00.000');
        expect(three.miles).toBe(30);
        expect(three.leftOut).toBe(2);
        // 150 minutes between stops: two end 3:30 PM, a third would end 6:15 PM.
        const two = await fitByRoad(got, pins, base, legs(150));
        expect(two.ids).toEqual(['a', 'b']);
        expect(two.endsAt).toBe('2026-12-03T15:30:00.000');
        expect(two.leftOut).toBe(3);
    });

    it('asks Google once, with the rep\'s spot first when location is on', async () => {
        const asked: unknown[] = [];
        await fitByRoad(got, pins, base, async points => { asked.push(points); return legs(20)(); });
        expect(asked).toHaveLength(1);
        expect((asked[0] as unknown[]).length).toBe(5);
        asked.length = 0;
        await fitByRoad(got, pins, { ...base, origin: null }, async points => { asked.push(points); return [1, 2, 3].map(() => ({ miles: 5, minutes: 10 })); });
        expect((asked[0] as unknown[]).length).toBe(4);
    });

    it('never goes below one stop', async () => {
        const fit = await fitByRoad(got, pins, base, legs(1500)); // a day that runs past midnight is still too long
        expect(fit.ids).toEqual(['a']);
    });

    it('hands back the straight-line suggestion when Google gave no answer or legs that do not fit', async () => {
        expect(await fitByRoad(got, pins, base, async () => null)).toBe(got);
        expect(await fitByRoad(got, pins, base, async () => [{ miles: 1, minutes: 1 }])).toBe(got);
    });

    it('with no start point and one stop there is nothing to ask', async () => {
        const one = { ...got, ids: ['a'] };
        let asked = 0;
        expect(await fitByRoad(one, pins, { ...base, origin: null }, async () => { asked += 1; return []; })).toBe(one);
        expect(asked).toBe(0);
    });
});

describe('suggestionLine for a road-checked day', () => {
    it('says by road without being told the figures again', () => {
        const s: Suggestion = { ids: ['a', 'b'], overdue: 1, miles: 21.4, endsAt: '2026-12-03T15:40:00.000', basis: 'schedule', leftOut: 0, road: true };
        expect(suggestionLine(s)).toBe('2 customers · 1 overdue · 21.4 mi by road · ends 3:40 PM');
    });
});
