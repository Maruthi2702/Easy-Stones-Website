import { describe, expect, it } from 'vitest';
import { nearbyList, nearestCustomers, unloggedStops } from './easyNearby.ts';

const pin = (id: string, lat: number, lng: number, over: Record<string, unknown> = {}) =>
  ({ _id: id, company: `Shop ${id}`, city: 'Kent', precision: 'rooftop', coordinates: { lat, lng }, lastVisitAt: null, ...over });
const HERE = { lat: 47.38, lng: -122.23 };
const PINS = [
  pin('a', 47.381, -122.231), pin('b', 47.39, -122.24), pin('c', 47.45, -122.3), pin('d', 47.38, -122.23, { precision: 'approximate' }),
  pin('e', 48.75, -122.48), pin('f', 47.383, -122.233), pin('g', 47.385, -122.235), pin('h', 47.387, -122.237)
];
const NOW = new Date('2026-12-20T20:00:00Z');
const at = (minBefore: number) => new Date(NOW.getTime() - minBefore * 60_000).toISOString();

describe('Easy’s nearby customers', () => {
  it('lists the nearest placed customers, closest first, at most five, leaving out city-level addresses and far ones', () => {
    const list = nearestCustomers(PINS, HERE);
    expect(list.map((c) => c.id)).toEqual(['a', 'f', 'g', 'h', 'b']);
    expect(list.some((c) => c.id === 'd' || c.id === 'e')).toBe(false);
    expect(list[0].miles).toBeLessThan(0.2);
  });
  it('finds a stay of ten minutes or more at a customer in the last three hours, not one already visited today', () => {
    const trail = [
      { recordedAt: at(70), lat: 47.45, lng: -122.3 }, { recordedAt: at(64), lat: 47.4501, lng: -122.3001 }, { recordedAt: at(55), lat: 47.4502, lng: -122.3 },
      { recordedAt: at(40), lat: 47.39, lng: -122.24 }, { recordedAt: at(35), lat: 47.3901, lng: -122.2401 },
      { recordedAt: at(5), lat: 47.381, lng: -122.231 }
    ];
    expect(unloggedStops(trail, PINS, '2026-12-20', NOW).map((s) => s.id)).toEqual(['c']);
    expect(unloggedStops(trail, [pin('c', 47.45, -122.3, { lastVisitAt: '2026-12-20' })], '2026-12-20', NOW)).toEqual([]);
    const old = trail.map((p) => ({ ...p, recordedAt: new Date(new Date(p.recordedAt).getTime() - 4 * 3_600_000).toISOString() }));
    expect(unloggedStops(old, PINS, '2026-12-20', NOW)).toEqual([]);
  });
  it('puts stops first, then the nearest without repeating them, and leaves out a customer just logged', () => {
    const trail = [{ recordedAt: at(30), lat: 47.39, lng: -122.24 }, { recordedAt: at(15), lat: 47.39, lng: -122.24 }];
    const list = nearbyList({ pins: PINS, here: HERE, points: trail, today: '2026-12-20', now: NOW, skip: ['a'] });
    expect(list[0]).toMatchObject({ id: 'b', note: 'Stopped here earlier, not logged' });
    expect(list.map((c) => c.id)).toEqual(['b', 'f', 'g', 'h', 'c']);
    expect(nearbyList({ pins: PINS, here: null, points: [], today: '', now: NOW })).toEqual([]);
  });
});
