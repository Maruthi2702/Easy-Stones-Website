import { milesBetween } from '../../utils/routePlan';
import { nameOf } from './helpers';
import type { Lead, Pin } from './types';

/** Closer than this, a business with the same name is the same place (a second branch is blocks away). */
const SAME_PLACE_MILES = 0.25;

// Words that make two spellings of one business differ ("Acme Granite LLC" vs "Acme Granite, Inc.").
const FILLER = new Set(['llc', 'inc', 'incorporated', 'co', 'company', 'corp', 'corporation', 'ltd', 'the', 'and']);

/** A business name reduced to the words that tell it apart, lower case. */
export const nameKey = (name: unknown): string =>
    String(name ?? '')
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(word => word && !FILLER.has(word))
        .join(' ');

/**
 * The customer a search result already is, if it is one: the same name (or one name inside the other, at
 * least two words or 8 letters so "Stone" alone matches nothing) within a quarter mile. Only customers
 * loaded on the map can be matched — the checked reps' — so a customer of an unticked rep can still
 * show as a new lead; the Customers form's own duplicate check is the backstop when it is saved.
 */
export const customerForLead = (lead: Lead, pins: Pin[]): Pin | null => {
    const leadKey = nameKey(lead.name);
    if (!leadKey) return null;
    let best: Pin | null = null;
    let bestMiles = Infinity;
    for (const pin of pins) {
        if (!pin.coordinates) continue;
        const miles = milesBetween(lead.coordinates, pin.coordinates);
        if (miles > SAME_PLACE_MILES || miles >= bestMiles) continue;
        const key = nameKey(nameOf(pin));
        if (!key) continue;
        const same = key === leadKey;
        const inside = Math.min(key.length, leadKey.length) >= 8 && (leadKey.includes(key) || key.includes(leadKey));
        if (same || inside) { best = pin; bestMiles = miles; }
    }
    return best;
};
