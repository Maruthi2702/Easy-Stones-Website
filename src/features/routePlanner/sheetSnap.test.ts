import { describe, it, expect } from 'vitest';
import { snapAfterDrag, liveHeight, SNAP_HEIGHT } from './sheetSnap';

const H = 800;

describe('snapAfterDrag', () => {
    it('stays put on a tiny drag', () => {
        expect(snapAfterDrag('half', 10, 0.05, H)).toBe('half');
        expect(snapAfterDrag('half', -10, -0.05, H)).toBe('half');
    });

    it('goes to the nearest resting height on a slow drag', () => {
        // half (0.55) dragged up by 0.3 of the screen → 0.85, nearest is full (0.92)
        expect(snapAfterDrag('half', -0.3 * H, -0.1, H)).toBe('full');
        // half dragged down by 0.3 → 0.25, nearest is peek (0.22)
        expect(snapAfterDrag('half', 0.3 * H, 0.1, H)).toBe('peek');
    });

    it('moves one step on a flick whatever the distance', () => {
        expect(snapAfterDrag('half', -30, -0.9, H)).toBe('full');
        expect(snapAfterDrag('half', 30, 0.9, H)).toBe('peek');
        expect(snapAfterDrag('peek', -30, -0.9, H)).toBe('half');
    });

    it('closes on a drag down off the bottom, and on a flick down from peek', () => {
        expect(snapAfterDrag('peek', 0.2 * H, 0.1, H)).toBe('close');
        expect(snapAfterDrag('peek', 20, 0.9, H)).toBe('close');
    });

    it('stays at full on a flick up', () => {
        expect(snapAfterDrag('full', -50, -0.9, H)).toBe('full');
    });

    it('does nothing without a screen height', () => {
        expect(snapAfterDrag('half', 100, 1, 0)).toBe('half');
    });
});

describe('liveHeight', () => {
    it('follows the finger and stays between nothing and full', () => {
        expect(liveHeight('half', 0, H)).toBe(SNAP_HEIGHT.half);
        expect(liveHeight('half', 80, H)).toBeCloseTo(SNAP_HEIGHT.half - 0.1);
        expect(liveHeight('half', -2000, H)).toBe(SNAP_HEIGHT.full);
        expect(liveHeight('half', 2000, H)).toBe(0);
    });
});
