import { useSyncExternalStore } from 'react';

/** True while the screen matches a CSS media query (the page's wide layout shows a preview panel; a tablet doesn't). */
export default function useMatchMedia(query: string): boolean {
    const subscribe = (onChange: () => void) => {
        if (typeof window === 'undefined' || !window.matchMedia) return () => {};
        const mq = window.matchMedia(query);
        mq.addEventListener('change', onChange);
        return () => mq.removeEventListener('change', onChange);
    };
    const get = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false);
    return useSyncExternalStore(subscribe, get, () => false);
}
