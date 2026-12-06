import { useEffect, useMemo, useRef, useState } from 'react';
import { useVisitsDue } from '../../api/visitCadence';
import { dueMapOf, repIdsOf } from './dueVisits';
import { pinsNeedReload } from './pinsFreshness';
import type { DueInfo } from './dueVisits';
import type { Toggles } from './types';

export type DueVisitsDeps = {
    /** This page is the one on screen. */
    isActive: boolean;
    /** The Filter's rep ticks — the schedule is asked about the checked reps' customers. */
    activeSalesReps: Toggles;
    repsReady: boolean;
};

/**
 * Who is due a visit this week, for the reps the Filter has ticked — the Visit schedule's own list
 * (GET /api/visit-cadence/week), so the map and the Dashboard's "Visits due" can't disagree.
 * The server decides whose lists a login may read: your own, and with Team goals your team's. A rep
 * it won't answer for simply has no due state on the map (their pins stay neutral), and a login
 * with no schedule access at all gets an empty map of it, which hides the chips and the Due colours.
 * Asked again when the ticks change, when a customer or visit changes (`customers:changed`), and
 * when the page comes back on screen after being away a while — not on every tab flip.
 */
export function useDueVisits({ isActive, activeSalesReps, repsReady }: DueVisitsDeps) {
    const repIds = useMemo(() => repIdsOf(activeSalesReps), [activeSalesReps]);
    const [refreshKey, setRefreshKey] = useState(0);

    const loadedAt = useRef(0);
    const dirty = useRef(false);
    useEffect(() => {
        const mark = () => { dirty.current = true; };
        window.addEventListener('customers:changed', mark);
        return () => window.removeEventListener('customers:changed', mark);
    }, []);
    // Coming back to the map: ask again only if something changed or the answer is old.
    useEffect(() => {
        if (!isActive || !loadedAt.current) return;
        if (pinsNeedReload({ loadedAt: loadedAt.current, dirty: dirty.current, now: Date.now() })) {
            dirty.current = false;
            setRefreshKey(k => k + 1);
        }
    }, [isActive]);

    const got = useVisitsDue(repIds.join(','), repsReady && repIds.length > 0, refreshKey);
    useEffect(() => { if (got.data) loadedAt.current = Date.now(); }, [got.data]);

    const due = useMemo((): Map<string, DueInfo> => (got.error ? new Map() : dueMapOf(got.data?.people)), [got.data, got.error]);
    return { due, loading: got.loading, error: got.error };
}
