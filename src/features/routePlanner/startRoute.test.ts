import { describe, it, expect } from 'vitest';
import { startRouteLegs, MAX_POINTS_PER_LEG } from './startRoute';

const stops = (n: number) => Array.from({ length: n }, (_, i) => ({ lat: 47 + i / 100, lng: -122 - i / 100 }));
const parse = (url: string) => new URL(url).searchParams;

describe('startRouteLegs', () => {
    it('has nothing to open for an empty day', () => {
        expect(startRouteLegs([], true)).toEqual([]);
    });

    it('goes to a single stop from where the phone is', () => {
        const legs = startRouteLegs(stops(1), false);
        expect(legs).toHaveLength(1);
        const q = parse(legs[0].url);
        expect(q.get('origin')).toBeNull();
        expect(q.get('destination')).toBe('47,-122');
        expect(q.get('waypoints')).toBeNull();
        expect(legs[0].label).toBe('Stop 1');
        expect(legs[0].url.startsWith('https://www.google.com/maps/dir/?api=1')).toBe(true);
    });

    it('starts at the first stop when the day does not start from the rep', () => {
        const [leg] = startRouteLegs(stops(3), false);
        const q = parse(leg.url);
        expect(q.get('origin')).toBe('47,-122');
        expect(q.get('waypoints')).toBe('47.01,-122.01');
        expect(q.get('destination')).toBe('47.02,-122.02');
        expect(leg.label).toBe('Stops 1–3');
    });

    it('leaves the origin out when the day starts from where the rep is', () => {
        const [leg] = startRouteLegs(stops(3), true);
        const q = parse(leg.url);
        expect(q.get('origin')).toBeNull();
        expect(q.get('waypoints')).toBe('47,-122|47.01,-122.01');
        expect(q.get('destination')).toBe('47.02,-122.02');
        expect(leg.label).toBe('Stops 1–3');
    });

    it('keeps one link to 9 stops between origin and destination', () => {
        const legs = startRouteLegs(stops(MAX_POINTS_PER_LEG), false);
        expect(legs).toHaveLength(1);
        expect(parse(legs[0].url).get('waypoints')!.split('|')).toHaveLength(9);
    });

    it('splits a longer day into legs that join end to end', () => {
        const day = stops(15);
        const legs = startRouteLegs(day, false);
        expect(legs.map(l => l.label)).toEqual(['Stops 1–11', 'Stops 12–15']);
        // The second leg starts where the first one stopped.
        expect(parse(legs[0].url).get('destination')).toBe(`${day[10].lat},${day[10].lng}`);
        expect(parse(legs[1].url).get('origin')).toBe(`${day[10].lat},${day[10].lng}`);
        expect(parse(legs[1].url).get('destination')).toBe(`${day[14].lat},${day[14].lng}`);
    });

    it('counts the first leg one stop shorter when it starts from here', () => {
        const legs = startRouteLegs(stops(15), true);
        expect(legs.map(l => l.label)).toEqual(['Stops 1–10', 'Stops 11–15']);
        expect(parse(legs[0].url).get('origin')).toBeNull();
    });

    it('labels a last leg that is one stop', () => {
        expect(startRouteLegs(stops(12), false).map(l => l.label)).toEqual(['Stops 1–11', 'Stop 12']);
    });

    it('never puts more than 9 stops between origin and destination in any leg', () => {
        for (const n of [2, 10, 11, 12, 21, 22, 40]) {
            for (const here of [true, false]) {
                for (const leg of startRouteLegs(stops(n), here)) {
                    const wp = parse(leg.url).get('waypoints');
                    expect((wp ? wp.split('|').length : 0)).toBeLessThanOrEqual(9);
                }
            }
        }
    });

    it('uses the rep\'s position as the start when it is known, only for the leg that starts at "here"', () => {
        const here = { lat: 47.5, lng: -122.2 };
        const legs = startRouteLegs(stops(MAX_POINTS_PER_LEG + 4), true, here);
        expect(parse(legs[0].url).get('origin')).toBe('47.5,-122.2');
        expect(parse(legs[1].url).get('origin')).not.toBe('47.5,-122.2');
        // A day that starts at the first stop never gets the position as a start.
        expect(parse(startRouteLegs(stops(3), false, here)[0].url).get('origin')).toBe('47,-122');
    });
});
