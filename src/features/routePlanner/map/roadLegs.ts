import { ROUTES_URL, legsOfRoute, routesRequestBody, splitRoute } from './routeLine';
import type { RoadLeg } from './routeLine';
import type { LatLng } from '../types';

/**
 * The road distance and drive time of each hop along `points`, in order, from the Routes API: one request per
 * 24 hops, asking only for the legs (no line is drawn from this). All or nothing — a miss anywhere, no key,
 * a failed request or fewer than two points answers null, so the caller keeps its straight-line figures.
 * "Plan my day" uses it to check that a suggested day fits by road before it is shown; the route line the
 * map draws has its own request (useDirections).
 */
export async function fetchRoadLegs(points: LatLng[]): Promise<RoadLeg[] | null> {
    const key = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
    const requests = splitRoute(points);
    if (!key || requests.length === 0) return null;
    try {
        const answers = await Promise.all(requests.map(async request => {
            const res = await fetch(ROUTES_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'routes.legs.distanceMeters,routes.legs.duration' },
                body: JSON.stringify(routesRequestBody(request))
            });
            return res.ok ? legsOfRoute((await res.json())?.routes?.[0]) : null;
        }));
        if (answers.some(a => a === null)) return null;
        const legs = answers.flatMap(a => a as RoadLeg[]);
        return legs.length === points.length - 1 ? legs : null;
    } catch {
        return null;
    }
}
