import { describe, it, expect } from 'vitest';
import { bookedStopsOn } from './bookedStops';
import type { Pin, ScheduleRow } from './types';

const pin = (id: string, lat: number): Pin => ({ _id: id, company: `Co ${id}`, coordinates: { lat, lng: -122 } });
const pins = new Map([pin('a', 47.1), pin('b', 47.2), pin('c', 47.3)].map(p => [p._id, p]));
const row = (id: string, customer: string | { _id: string; company?: string } | null, time: string, status = 'Scheduled'): ScheduleRow =>
    ({ _id: id, customerId: customer, startTime: `2026-12-09T${time}:00.000`, status });

describe('bookedStopsOn', () => {
    const visits = new Map<string, ScheduleRow[]>([
        ['2026-12-09', [row('1', { _id: 'a', company: 'Alpha' }, '09:00'), row('2', 'b', '11:30'), row('3', 'c', '13:00', 'Cancelled'), row('4', 'zzz', '14:00'), row('5', null, '15:00')]]
    ]);

    it('places the day\'s entries at their customers, in order, with the time', () => {
        const stops = bookedStopsOn('2026-12-09', visits, pins);
        expect(stops.map(s => [s.id, s.customerId, s.name, s.time])).toEqual([
            ['1', 'a', 'Alpha', '09:00'],
            ['2', 'b', 'Co b', '11:30']
        ]);
        expect(stops[0].coordinates).toEqual({ lat: 47.1, lng: -122 });
    });

    it('skips cancelled entries, customers with no pin and entries with no customer', () => {
        const ids = bookedStopsOn('2026-12-09', visits, pins).map(s => s.id);
        expect(ids).not.toContain('3');
        expect(ids).not.toContain('4');
        expect(ids).not.toContain('5');
    });

    it('leaves out customers already in the day being planned', () => {
        expect(bookedStopsOn('2026-12-09', visits, pins, new Set(['a'])).map(s => s.customerId)).toEqual(['b']);
    });

    it('has nothing for a day with no entries', () => {
        expect(bookedStopsOn('2026-12-10', visits, pins)).toEqual([]);
    });
});
