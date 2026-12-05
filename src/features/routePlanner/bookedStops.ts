import { customerOf } from './helpers';
import type { LatLng, Pin, ScheduleRow } from './types';

/** A calendar entry for one day, placed on the map at its customer. */
export type BookedStop = {
    id: string;
    customerId: string;
    name: string;
    coordinates: LatLng;
    /** 'HH:MM' on the calendar. */
    time: string;
};

const CANCELLED = /^cancel/i;

/**
 * What is already on the calendar for `date`, as stops that can be drawn on the
 * map: entries whose customer has a pin, not cancelled, soonest first. Customers
 * in `exclude` (the ones in the day being planned) are left out so a stop is
 * not drawn twice. The calendar is read-only here — this only reads what the
 * Schedule panel already fetched.
 */
export function bookedStopsOn(
    date: string,
    visitsByDate: Map<string, ScheduleRow[]>,
    pinById: Map<string, Pin>,
    exclude: Set<string> = new Set()
): BookedStop[] {
    const out: BookedStop[] = [];
    for (const row of visitsByDate.get(date) || []) {
        if (row.status && CANCELLED.test(row.status)) continue;
        const customerId = String(customerOf(row)?._id || (typeof row.customerId === 'string' ? row.customerId : '') || '');
        if (!customerId || exclude.has(customerId)) continue;
        const pin = pinById.get(customerId);
        if (!pin?.coordinates) continue;
        out.push({
            id: String(row._id),
            customerId,
            name: String(customerOf(row)?.company || pin.company || pin.contactName || 'Customer'),
            coordinates: pin.coordinates,
            time: String(row.startTime).slice(11, 16)
        });
    }
    return out;
}
