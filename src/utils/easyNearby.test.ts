import { describe, expect, it } from 'vitest';
import { boxAround, isRough, nearbyList, nearestCustomers, parseNearbyQuery, unloggedStops } from './easyNearby.ts';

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
    expect(list[0].id).toBe('b');
    expect(list[0].stoppedAt).toBeTruthy();
    expect(list.map((c) => c.id)).toEqual(['b', 'f', 'g', 'h', 'c']);
    expect(nearbyList({ pins: PINS, here: null, points: [], today: '', now: NOW })).toEqual([]);
  });
});

describe('the nearby query', () => {
  const parse = (q: Record<string, unknown>) => parseNearbyQuery(q, 20);
  it('takes a good reading', () => {
    expect(parse({ lat: '47.38', lng: '-122.23', accuracy: '12', today: '2026-12-20', skip: 'a, b' }))
      .toEqual({ ok: true, value: { here: { lat: 47.38, lng: -122.23 }, accuracy: 12, today: '2026-12-20', skip: ['a', 'b'] } });
    expect(parse({})).toEqual({ ok: true, value: { here: null, accuracy: null, today: '', skip: [] } });
  });
  it.each([
    [{ lat: '47' }, 'both'], [{ lng: '-122' }, 'both'], [{ lat: 'abc', lng: '1' }, 'not valid'], [{ lat: '91', lng: '0' }, 'not valid'],
    [{ lat: '0', lng: '181' }, 'not valid'], [{ lat: 'Infinity', lng: '0' }, 'not valid'], [{ accuracy: '-1' }, 'accuracy'],
    [{ accuracy: 'x' }, 'accuracy'], [{ skip: ['a'] }, 'Skip'], [{ skip: Array(21).fill('x').join(',') }, 'Too many'], [{ skip: 'x'.repeat(65) }, 'Too many']
  ])('refuses %o', (q, msg) => {
    const out = parse(q);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toContain(msg);
  });
  it('calls a reading over 200 m rough', () => {
    expect(isRough(null)).toBe(false);
    expect(isRough(200)).toBe(false);
    expect(isRough(201)).toBe(true);
  });
  it('builds a box around points, and none around nothing', () => {
    expect(boxAround([], 1)).toBeNull();
    const b = boxAround([{ lat: 0, lng: 0 }], 69)!;
    expect(b.minLat).toBeCloseTo(-1); expect(b.maxLng).toBeCloseTo(1);
    expect(boxAround([{ lat: 89.99, lng: 0 }], 1)!.maxLng).toBeGreaterThan(1);
  });
  it('ignores bad trail points and a trail of one point', () => {
    expect(unloggedStops([{ recordedAt: 'nope', lat: 1, lng: 1 }, { recordedAt: at(1), lat: Number.NaN, lng: 1 }], PINS, '', NOW)).toEqual([]);
    expect(unloggedStops([{ recordedAt: at(1), lat: 47.45, lng: -122.3 }], PINS, '', NOW)).toEqual([]);
  });
  it('breaks a stay when the rep leaves and comes back too briefly, and sorts ties by name', () => {
    const trail = [
      { recordedAt: at(60), lat: 47.45, lng: -122.3 }, { recordedAt: at(55), lat: 47.45, lng: -122.3 },
      { recordedAt: at(52), lat: 47.6, lng: -122.6 },
      { recordedAt: at(50), lat: 47.45, lng: -122.3 }, { recordedAt: at(45), lat: 47.45, lng: -122.3 }
    ];
    expect(unloggedStops(trail, PINS, '', NOW)).toEqual([]);
    const twins = [pin('z', 47.4, -122.2, { company: 'Zeta' }), pin('y', 47.4, -122.2, { company: 'Alpha' })];
    expect(nearestCustomers(twins, { lat: 47.4, lng: -122.2 }).map((c) => c.label)).toEqual(['Alpha', 'Zeta']);
    expect(nearestCustomers([pin('n', 47.4, -122.2, { company: '', contactName: '' })], { lat: 47.4, lng: -122.2 })).toEqual([]);
  });
});
