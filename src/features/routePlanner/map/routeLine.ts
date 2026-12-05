import type { LatLng } from '../types';

/**
 * The road-following route line, from Google's Routes API (the Directions API
 * that used to draw it can't be enabled on new Google Cloud projects). Pure
 * helpers: the request body, and the encoded polyline decoded to points.
 */

export const ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';

const waypoint = (p: LatLng) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });

/** What the road says about one hop between two stops. */
export type RoadLeg = { miles: number; minutes: number };

const METERS_PER_MILE = 1609.344;

/**
 * The road distance and drive time of each leg of a computeRoutes answer (one route, in the order asked).
 * The API leaves out a value that is zero, so a missing figure reads as 0; an answer with no legs is no answer.
 */
export function legsOfRoute(route: unknown): RoadLeg[] | null {
    const legs = (route as { legs?: { distanceMeters?: number; duration?: string }[] } | null | undefined)?.legs;
    if (!Array.isArray(legs) || legs.length === 0) return null;
    return legs.map(leg => {
        const seconds = /^(\d+(?:\.\d+)?)s$/.exec(String(leg?.duration ?? ''));
        return { miles: Number(leg?.distanceMeters ?? 0) / METERS_PER_MILE, minutes: seconds ? Number(seconds[1]) / 60 : 0 };
    });
}

/** Origin → stops in our order (never re-sequenced) → destination, by car. */
export function routesRequestBody({ origin, destination, waypoints }: RouteRequest) {
    return {
        origin: waypoint(origin),
        destination: waypoint(destination),
        intermediates: waypoints.map(w => waypoint(w.location)),
        travelMode: 'DRIVE'
    };
}

export type RouteRequest = { origin: LatLng; destination: LatLng; waypoints: { location: LatLng }[] };

/** One computeRoutes call holds 25 intermediates; 23 keeps the old margin. */
export const MAX_INTERMEDIATES = 23;

/**
 * A day's points in order (origin first) cut into requests the Routes API
 * accepts. Each request ends where the next begins, so joining the answers
 * gives one unbroken line in the same order as the numbered pins.
 */
export function splitRoute(points: LatLng[], maxIntermediates = MAX_INTERMEDIATES): RouteRequest[] {
    if (points.length < 2) return [];
    const span = maxIntermediates + 1;
    const requests: RouteRequest[] = [];
    for (let start = 0; start < points.length - 1; start += span) {
        const chunk = points.slice(start, Math.min(start + span, points.length - 1) + 1);
        requests.push({
            origin: chunk[0],
            destination: chunk[chunk.length - 1],
            waypoints: chunk.slice(1, -1).map(location => ({ location }))
        });
    }
    return requests;
}

/** Joins each chunk's points, dropping the repeated point where two meet. */
export function joinPaths(paths: LatLng[][]): LatLng[] {
    return paths.flatMap((path, i) => (i === 0 ? path : path.slice(1)));
}

/** Google's encoded polyline (precision 5) → points. */
export function decodePolyline(encoded: string): LatLng[] {
    const points: LatLng[] = [];
    let index = 0;
    let lat = 0;
    let lng = 0;
    const next = () => {
        let result = 0;
        let shift = 0;
        let byte: number;
        do {
            byte = encoded.charCodeAt(index++) - 63;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20 && index <= encoded.length);
        return result & 1 ? ~(result >> 1) : result >> 1;
    };
    while (index < encoded.length) {
        lat += next();
        lng += next();
        points.push({ lat: lat / 1e5, lng: lng / 1e5 });
    }
    return points;
}
