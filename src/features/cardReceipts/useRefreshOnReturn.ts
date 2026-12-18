import { useEffect, useRef } from 'react';
import { REFRESH_GAP_MS } from './useCardReceipts';

/**
 * Runs `refresh` when the person comes back to the tab or the app (2026-12-18), at most once every REFRESH_GAP_MS — the same rule
 * Waiting for me and To do follow in useCardReceipts. Only while `active` (a list that isn't on screen has nothing to refresh);
 * the gap counts from the moment it became active, because the caller has just read the list itself.
 */
export function useRefreshOnReturn(refresh: () => void, active = true) {
  const latest = useRef(refresh);
  latest.current = refresh;
  const lastFresh = useRef(Date.now());
  useEffect(() => {
    if (!active) return undefined;
    lastFresh.current = Date.now();
    const again = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastFresh.current < REFRESH_GAP_MS) return;
      lastFresh.current = Date.now();
      latest.current();
    };
    document.addEventListener('visibilitychange', again);
    window.addEventListener('focus', again);
    return () => {
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('focus', again);
    };
  }, [active]);
}
