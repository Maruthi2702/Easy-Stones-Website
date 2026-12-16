import { useEffect } from 'react';
import { warmPosition } from './geolocationAccess';

/**
 * Read the rep's position while a screen with a Directions link is open, so the link can start from
 * here (`startFromHere`). Never raises a permission prompt: only when location is already allowed.
 */
export default function useWarmPosition(active = true): void {
    useEffect(() => { if (active) void warmPosition(false); }, [active]);
}
