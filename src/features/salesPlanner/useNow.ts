import { useSyncExternalStore } from 'react';
import { isoOf } from '../../components/shared/calendar/calendarDates';

// One clock for every card: it ticks each minute, so a stop fades and the NOW line moves
// without a screen of timers. A tab or phone that was asleep gets no ticks while it sleeps,
// so the clock also reads the time again the moment the page is shown.
let current = new Date();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
const tick = () => { current = new Date(); listeners.forEach((l) => l()); };
const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    if (!timer) {
        timer = setInterval(tick, 60_000);
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    }
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && timer) {
            clearInterval(timer);
            timer = null;
            if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
        }
    };
};

// With nobody listening the clock isn't ticking, so a stale reading is replaced before it is used.
const snapshot = () => {
    if (listeners.size === 0 && Math.abs(Date.now() - current.getTime()) > 30_000) current = new Date();
    return current;
};

// Today's 'YYYY-MM-DD'. A string, so a component reading it renders again only when the day changes.
const todaySnapshot = () => isoOf(snapshot());

/** The current time, refreshed every minute. */
export default function useNow(): Date {
    return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/**
 * Today as 'YYYY-MM-DD', on the same clock: it moves on within a minute of
 * midnight (or as soon as a sleeping tab is shown again), and changes nothing
 * the rest of the day — the planner's Today tag, its "N stops today" chip and
 * the highlighted column read it, so a planner left open overnight follows.
 */
export function useTodayKey(): string {
    return useSyncExternalStore(subscribe, todaySnapshot, todaySnapshot);
}
