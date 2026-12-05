import { describe, it, expect } from 'vitest';
import { pinsNeedReload, PINS_STALE_MS } from './pinsFreshness';

describe('coming back to the map', () => {
    const now = 1_000_000_000;
    it('loads the first time', () => expect(pinsNeedReload({ loadedAt: 0, dirty: false, now })).toBe(true));
    it('keeps what it has when nothing changed and it is recent', () => expect(pinsNeedReload({ loadedAt: now - 60_000, dirty: false, now })).toBe(false));
    it('reloads after a customer or visit changed', () => expect(pinsNeedReload({ loadedAt: now - 60_000, dirty: true, now })).toBe(true));
    it('reloads once it is old', () => expect(pinsNeedReload({ loadedAt: now - PINS_STALE_MS, dirty: false, now })).toBe(true));
});
