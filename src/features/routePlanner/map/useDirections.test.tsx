// @vitest-environment jsdom
// The road line is asked for once per route: changing only the day's times must not ask Google again.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useDirections } from './useDirections';
import type { DayStop } from '../types';

const stop = (i: number, lat: number): DayStop => ({
    _id: `c${i}`, coordinates: { lat, lng: -122.3 }, recency: { key: 'never', days: null, label: '' },
    order: i, startTime: '', endTime: '', milesFromPrevious: 0
});
const A = [stop(1, 47.5), stop(2, 47.6)];
const origin = { lat: 47.4, lng: -122.3 };

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('useDirections', () => {
    const run = (initial: { day: DayStop[]; origin: typeof origin | null }) => {
        vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'k');
        const calls = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ routes: [{ polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC' } }] }))));
        vi.stubGlobal('fetch', calls);
        const hook = renderHook((props: { day: DayStop[]; origin: typeof origin | null }) => useDirections({ ...props, mapReady: true }), { initialProps: initial });
        return { calls, ...hook };
    };

    it('asks again only when the stops move', async () => {
        const { calls, rerender } = run({ day: A, origin });
        await waitFor(() => expect(calls).toHaveBeenCalledTimes(1));
        // a rebuilt day with the same points and fresh times (what a start-time edit does) — and a fresh origin object
        rerender({ day: A.map(s => ({ ...s, startTime: '10:30' })), origin: { ...origin } });
        await new Promise(r => setTimeout(r, 30));
        expect(calls).toHaveBeenCalledTimes(1);
        // a different order is a different route
        rerender({ day: [A[1], A[0]], origin });
        await waitFor(() => expect(calls).toHaveBeenCalledTimes(2));
    });

    it('hands back the road legs of the answer, only for the stops they answer', async () => {
        const body = { routes: [{ polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC' }, legs: [{ distanceMeters: 1609.344, duration: '120s' }, { distanceMeters: 3218.688, duration: '300s' }] }] };
        vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'k');
        const calls = vi.fn(() => Promise.resolve(new Response(JSON.stringify(body))));
        vi.stubGlobal('fetch', calls);
        const { result, rerender } = renderHook((props: { day: DayStop[] }) => useDirections({ ...props, origin, mapReady: true }), { initialProps: { day: A } });
        expect(result.current.legs).toBeNull();
        await waitFor(() => expect(result.current.legs).toEqual([{ miles: 1, minutes: 2 }, { miles: 2, minutes: 5 }]));
        // it asks Google for the legs' figures as well as the line
        const sent = (calls.mock.calls[0] as unknown as [string, { headers: Record<string, string> }])[1].headers['X-Goog-FieldMask'];
        expect(sent).toContain('routes.legs.distanceMeters');
        expect(sent).toContain('routes.legs.duration');
        // other stops: the old legs are never shown against them
        rerender({ day: [A[1]] });
        expect(result.current.legs).toBeNull();
    });

    it('asks for nothing with no stops, or one stop and no start', async () => {
        const none = run({ day: [], origin });
        await new Promise(r => setTimeout(r, 30));
        expect(none.calls).not.toHaveBeenCalled();
        const one = run({ day: [A[0]], origin: null });
        await new Promise(r => setTimeout(r, 30));
        expect(one.calls).not.toHaveBeenCalled();
        expect(one.result.current.directionsRequest).toBeNull();
    });
});
