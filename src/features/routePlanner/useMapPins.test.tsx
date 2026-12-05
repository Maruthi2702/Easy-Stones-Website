// @vitest-environment jsdom
// Coming back to the map reloads the customers only when something says they changed (or they are old).
import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const urls: string[] = [];
vi.mock('../../api/authFetch', () => ({
    authFetch: (u: string) => { urls.push(u); return Promise.resolve(new Response(JSON.stringify(u.includes('rep-counts') ? {} : []), { status: 200 })); },
    resetSessionExpiredGuard() {}
}));
import { useMapPins } from './useMapPins';

const REPS = { u1: true };
const noop = () => {};
const pinLoads = () => urls.filter(u => /\/map\?reps=/.test(u)).length;
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });

describe('useMapPins when the page comes back on screen', () => {
    const open = () => renderHook(({ active }) => useMapPins({ isActive: active, activeSalesReps: REPS, repsReady: true, setError: noop }), { initialProps: { active: true } });
    const hop = async (view: ReturnType<typeof open>) => {
        view.rerender({ active: false }); await settle();
        view.rerender({ active: true }); await settle();
    };

    it('keeps the pins it has on a quick hop to another tab and back', async () => {
        urls.length = 0;
        const view = open(); await settle();
        expect(pinLoads()).toBe(1);
        await hop(view); await hop(view);
        expect(pinLoads()).toBe(1);
    });

    it('reloads after a customer or visit changed', async () => {
        urls.length = 0;
        const view = open(); await settle();
        view.rerender({ active: false }); await settle();
        window.dispatchEvent(new Event('customers:changed'));
        view.rerender({ active: true }); await settle();
        expect(pinLoads()).toBe(2);
        await hop(view); // and goes back to keeping them
        expect(pinLoads()).toBe(2);
    });

    it('reloads once what it holds is old', async () => {
        urls.length = 0;
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            const view = open(); await settle();
            vi.setSystemTime(Date.now() + 11 * 60 * 1000);
            await hop(view);
            expect(pinLoads()).toBe(2);
        } finally { vi.useRealTimers(); }
    });
});
