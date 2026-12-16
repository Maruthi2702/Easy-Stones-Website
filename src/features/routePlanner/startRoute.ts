import type { LatLng } from './types';

/**
 * "Start route": the day's stops as Google Maps directions links (owner's pick,
 * 2026-12-04). A Google Maps link takes an origin, a destination and at most 9
 * stops between them, so a longer day is split into legs that join end to end —
 * each leg starts where the one before it stopped.
 *
 * When the day starts from where the rep is, the first leg leaves its origin
 * out, which Google reads as "the phone's own location now" — better than the
 * spot the planner saw when it first got a fix.
 */
export const MAX_WAYPOINTS = 9;
/** Origin + waypoints + destination: the most points one link can carry. */
export const MAX_POINTS_PER_LEG = MAX_WAYPOINTS + 2;

export type RouteLeg = {
    /** "Stops 1–11", "Stop 12": which of the day's stops the leg drives to. */
    label: string;
    url: string;
};

const MAPS_DIRECTIONS = 'https://www.google.com/maps/dir/';

const at = (p: LatLng) => `${p.lat},${p.lng}`;

const linkFor = (origin: LatLng | null, waypoints: LatLng[], destination: LatLng) => {
    const params = new URLSearchParams({ api: '1', destination: at(destination), travelmode: 'driving' });
    if (origin) params.set('origin', at(origin));
    if (waypoints.length) params.set('waypoints', waypoints.map(at).join('|'));
    return `${MAPS_DIRECTIONS}?${params.toString()}`;
};

/** `stops` in driving order. `fromHere`: the day starts at the phone's location, not at the first stop; `here` is that location when it is known. */
export function startRouteLegs(stops: LatLng[], fromHere: boolean, here: LatLng | null = null): RouteLeg[] {
    if (stops.length === 0) return [];
    // The first point of the chain: null means "where I am".
    const chain: (LatLng | null)[] = fromHere || stops.length === 1 ? [null, ...stops] : [...stops];
    // The stop a chain index stands for (the leading "here" is not a stop).
    const hasHere = chain[0] === null;
    const stopNumber = (i: number) => (hasHere ? i : i + 1);

    const legs: RouteLeg[] = [];
    let start = 0;
    while (start < chain.length - 1) {
        const end = Math.min(start + MAX_POINTS_PER_LEG - 1, chain.length - 1);
        const origin = chain[start];
        const destination = chain[end] as LatLng;
        const waypoints = chain.slice(start + 1, end) as LatLng[];
        const first = start === 0 ? 1 : stopNumber(start) + 1;
        const last = stopNumber(end);
        legs.push({
            label: first === last ? `Stop ${last}` : `Stops ${first}–${last}`,
            // "Where I am" is the rep's own position when one was read just now (Google left to guess often can't).
            url: linkFor(origin ?? (start === 0 && hasHere ? here : null), waypoints, destination)
        });
        start = end;
    }
    return legs;
}
