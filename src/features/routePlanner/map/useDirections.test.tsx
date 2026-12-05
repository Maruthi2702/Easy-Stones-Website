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
