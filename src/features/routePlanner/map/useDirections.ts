import { useEffect, useMemo, useState } from 'react';
import { ROUTES_URL, decodePolyline, joinPaths, legsOfRoute, routesRequestBody, splitRoute } from './routeLine';
import type { RoadLeg, RouteRequest } from './routeLine';
import type { DayStop, LatLng } from '../types';

/**
 * The road-following route line for the day being planned: a Routes API
 * (computeRoutes) answer decoded to points and drawn as a <Polyline> in
 * MapCanvas. The Directions API this used to call can't be enabled on new
 * Google Cloud projects. The browser key (VITE_GOOGLE_MAPS_API_KEY) needs
 * "Routes API" enabled and in its API restriction list.
 *
 * The same answer carries each leg's road distance and drive time (`legs`, one per hop in
 * the order asked), which is what the day summary reads — no second request.
 */
export function useDirections({ day, origin, mapReady }: { day: DayStop[]; origin: LatLng | null; mapReady: boolean }) {
    // Distinct from the numbered pins, which only mark each stop's location;
    // this is the actual driving path between them.
    const [path, setPath] = useState<LatLng[] | null>(null);
    // The road figures, kept with the request they answer so a stale answer for other stops is never shown.
    const [road, setRoad] = useState<{ request: RouteRequest[]; legs: RoadLeg[] } | null>(null);

    // What a request for `day`'s stops would look like, derived from props
    // alone and kept apart from the effect that sends it, so the effect never
    // has to reset state when the params go invalid — the render is gated on
    // this instead. Same order as the numbered pins; stops are never
    // re-sequenced, which would desync the line from the numbers on top of it.
    //
    // Keyed on the points themselves, not on `day`: `day` is rebuilt whenever the
    // start time, the minutes per stop or the date change, and each rebuild used to
    // send the same road line to Google again. Only a different route sends one.
    const points = origin ? [origin, ...day.map(s => s.coordinates)] : day.map(s => s.coordinates);
    const routeKey = day.length === 0 || (!origin && day.length < 2) ? '' : points.map(p => `${p.lat},${p.lng}`).join('|');
    const directionsRequest = useMemo((): RouteRequest[] | null => {
        if (!routeKey) return null;
        // One call holds 25 intermediates, so a big day goes as chained
        // requests (each ends where the next starts) and the lines are joined.
        return splitRoute(points);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [routeKey]);

    useEffect(() => {
        const key = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
        if (!mapReady || !directionsRequest || !key) return;

        let cancelled = false;
        (async () => {
            try {
                const answers = await Promise.all(directionsRequest.map(async request => {
                    const res = await fetch(ROUTES_URL, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'X-Goog-Api-Key': key,
                            'X-Goog-FieldMask': 'routes.polyline.encodedPolyline,routes.legs.distanceMeters,routes.legs.duration'
                        },
                        body: JSON.stringify(routesRequestBody(request))
                    });
                    const data = res.ok ? await res.json() : null;
                    const encoded: string | undefined = data?.routes?.[0]?.polyline?.encodedPolyline;
                    return { path: encoded ? decodePolyline(encoded) : null, legs: legsOfRoute(data?.routes?.[0]) };
                }));
                // All or nothing: a line with a gap would look like a real route, and a miss in the miles a wrong total.
                const paths = answers.map(a => a.path);
                const whole = paths.every((p): p is LatLng[] => p !== null);
                const wholeLegs = answers.every(a => a.legs !== null);
                if (cancelled) return;
                setPath(whole ? joinPaths(paths as LatLng[][]) : null);
                setRoad(wholeLegs ? { request: directionsRequest, legs: answers.flatMap(a => a.legs as RoadLeg[]) } : null);
            } catch {
                if (cancelled) return;
                setPath(null);
                setRoad(null);
            }
        })();

        return () => { cancelled = true; };
    }, [mapReady, directionsRequest]);

    return { path, directionsRequest, legs: road && road.request === directionsRequest ? road.legs : null };
}
