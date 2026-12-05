/**
 * The phone's panels are bottom sheets with three resting heights. A drag on
 * the handle moves between them; this is the rule for where a drag ends up.
 * Heights are fractions of the screen so a short phone and a tall one both
 * leave map showing above the sheet at the lowest two.
 */
export type SheetSnap = 'peek' | 'half' | 'full';
export const SNAP_ORDER: SheetSnap[] = ['peek', 'half', 'full'];
export const SNAP_HEIGHT: Record<SheetSnap, number> = { peek: 0.22, half: 0.55, full: 0.92 };

/** Below this, dragging a sheet down past "peek" closes it. */
export const CLOSE_BELOW = 0.12;
/** A flick this fast (px per ms) moves one step whatever the distance. */
export const FLICK_SPEED = 0.6;

/**
 * Where the sheet goes when the finger lifts.
 * `startSnap` the height it started at, `dragPx` how far the finger moved (down is positive),
 * `speed` px/ms (down positive), `viewportPx` the screen height.
 * Answers a resting height, or 'close' for a drag down off the bottom.
 */
export function snapAfterDrag(startSnap: SheetSnap, dragPx: number, speed: number, viewportPx: number): SheetSnap | 'close' {
    if (viewportPx <= 0) return startSnap;
    const wanted = SNAP_HEIGHT[startSnap] - dragPx / viewportPx;
    if (wanted < CLOSE_BELOW) return 'close';

    const at = SNAP_ORDER.indexOf(startSnap);
    if (Math.abs(speed) >= FLICK_SPEED) {
        const step = speed > 0 ? -1 : 1; // moving down shrinks the sheet
        const next = SNAP_ORDER[Math.min(SNAP_ORDER.length - 1, Math.max(0, at + step))];
        if (next === startSnap && speed > 0 && startSnap === 'peek') return 'close';
        return next;
    }
    // Slow drag: the nearest resting height to where the finger let go.
    let best = SNAP_ORDER[0];
    for (const snap of SNAP_ORDER) {
        if (Math.abs(SNAP_HEIGHT[snap] - wanted) < Math.abs(SNAP_HEIGHT[best] - wanted)) best = snap;
    }
    return best;
}

/** The sheet's height while a finger is on it (follows the drag, never past full or below nothing). */
export function liveHeight(startSnap: SheetSnap, dragPx: number, viewportPx: number): number {
    if (viewportPx <= 0) return SNAP_HEIGHT[startSnap];
    return Math.max(0, Math.min(SNAP_HEIGHT.full, SNAP_HEIGHT[startSnap] - dragPx / viewportPx));
}
