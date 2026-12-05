/** How long the map's customers are trusted when the page comes back on screen. */
export const PINS_STALE_MS = 10 * 60 * 1000;

/**
 * Whether coming back to the map should fetch every customer again. Not each time: only for a first load,
 * after something said customers changed (a save here or by anyone, a visit logged — the app's
 * `customers:changed` event), or once what is held is old. Flipping between tabs used to reload and
 * redraw every pin each time.
 */
export const pinsNeedReload = ({ loadedAt, dirty, now }: { loadedAt: number; dirty: boolean; now: number }): boolean =>
    !loadedAt || dirty || now - loadedAt >= PINS_STALE_MS;
