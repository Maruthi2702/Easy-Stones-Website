import { hasPoint, isRoutablePrecision, milesBetween } from './routePlan.ts';
import type { Loose } from '../types/records.ts';

/**
 * EASY'S "WHICH CUSTOMER?" LIST (2026-12-20, plan docs/VOICE_ASSISTANT_EASY_PLAN.md). A list, never a guess: a rep may be logging the shop
 * they just left as well as the one they're at. On top, today's stops not logged yet (from the rep's own location trail, for reps whose
 * location is tracked); under them the nearest customers to the phone. Both from the customer map's pins (only customers the rep may see,
 * placed at an address, never a city). Pure; the route is `GET /api/assistant/nearby`. Tested in easyNearby.test.ts.
 */

export const NEARBY_COUNT = 5;
/** A stop is a stay of at least this long… */
export const STOP_MIN_MINUTES = 10;
/** …within this distance of a customer… */
export const STOP_RADIUS_M = 150;
/** …in this many hours before now. */
export const STOP_LOOKBACK_HOURS = 3;
/** Past this, a customer isn't "near" enough to offer. */
export const NEARBY_MAX_MILES = 25;
/** A phone reading worse than this can't put customers in order. */
export const POOR_ACCURACY_M = 200;

const METERS_PER_MILE = 1609.344;

export type NearbyCustomer = { id: string; label: string; city: string; miles: number; stoppedAt?: string; note?: string };
export type TrailPoint = { recordedAt: Date | string; lat: number; lng: number };

const labelOf = (p: Loose) => String(p.company || p.contactName || '').trim();
const placed = (pins: Loose[]) => pins.filter((p) => hasPoint(p) && isRoutablePrecision(p.precision) && labelOf(p));
const visitedToday = (p: Loose, today: string) => Boolean(today) && String(p.lastVisitAt || '').slice(0, 10) === today;

/** The nearest customers to `here`, closest first, within NEARBY_MAX_MILES. */
export function nearestCustomers(pins: Loose[], here: { lat: number; lng: number }, count = NEARBY_COUNT, skip: Set<string> = new Set()): NearbyCustomer[] {
  return placed(pins)
    .filter((p) => !skip.has(String(p._id)))
    .map((p) => ({ p, miles: milesBetween(here, p.coordinates) }))
    .filter((x) => x.miles <= NEARBY_MAX_MILES)
    .sort((a, b) => a.miles - b.miles || labelOf(a.p).localeCompare(labelOf(b.p)))
    .slice(0, count)
    .map(({ p, miles }) => ({ id: String(p._id), label: labelOf(p), city: String(p.city || ''), miles: Math.round(miles * 10) / 10 }));
}

/**
 * Today's stops not logged: a run of trail points, STOP_MIN_MINUTES or longer, all within STOP_RADIUS_M of one customer, in the last
 * STOP_LOOKBACK_HOURS, at a customer with no visit logged today. Newest stop first; `stoppedAt` is when the stay began (ISO).
 */
export function unloggedStops(points: TrailPoint[], pins: Loose[], today: string, now: Date): NearbyCustomer[] {
  const since = now.getTime() - STOP_LOOKBACK_HOURS * 3_600_000;
  const trail = points
    .map((p) => ({ at: new Date(p.recordedAt).getTime(), lat: Number(p.lat), lng: Number(p.lng) }))
    .filter((p) => Number.isFinite(p.at) && p.at >= since && Number.isFinite(p.lat) && Number.isFinite(p.lng))
    .sort((a, b) => a.at - b.at);
  if (trail.length < 2) return [];
  const candidates = placed(pins).filter((p) => !visitedToday(p, today));
  const radiusMiles = STOP_RADIUS_M / METERS_PER_MILE;
  const found = new Map<string, { pin: Loose; start: number }>();
  for (const pin of candidates) {
    let runStart: number | null = null;
    let runEnd = 0;
    let best: number | null = null;
    for (const pt of trail) {
      const near = milesBetween(pt, pin.coordinates) <= radiusMiles;
      if (near) {
        if (runStart === null) runStart = pt.at;
        runEnd = pt.at;
        if (runEnd - runStart >= STOP_MIN_MINUTES * 60_000) best = runStart;
      } else {
        runStart = null;
      }
    }
    if (best !== null) found.set(String(pin._id), { pin, start: best });
  }
  return [...found.values()]
    .sort((a, b) => b.start - a.start)
    .map(({ pin, start }) => ({
      id: String(pin._id), label: labelOf(pin), city: String(pin.city || ''), miles: 0,
      stoppedAt: new Date(start).toISOString(), note: 'Stopped here earlier, not logged'
    }));
}

/** The whole list: stops not logged first, then the nearest (without repeating a stop), NEARBY_COUNT nearest at most. */
export function nearbyList(input: { pins: Loose[]; here: { lat: number; lng: number } | null; points: TrailPoint[]; today: string; now: Date; skip?: string[] }) {
  const skip = new Set(input.skip || []);
  const stops = unloggedStops(input.points, input.pins, input.today, input.now).filter((s) => !skip.has(s.id)).slice(0, 3);
  stops.forEach((s) => skip.add(s.id));
  const near = input.here ? nearestCustomers(input.pins, input.here, NEARBY_COUNT, skip) : [];
  // A stop that is also near gets its distance.
  if (input.here) for (const s of stops) {
    const pin = input.pins.find((p) => String(p._id) === s.id);
    if (pin && hasPoint(pin)) s.miles = Math.round(milesBetween(input.here, pin.coordinates) * 10) / 10;
  }
  return [...stops, ...near];
}
