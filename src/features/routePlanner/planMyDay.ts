import { daySummary, hasPoint, milesBetween, orderStops, planDay, DEFAULT_DAY } from '../../utils/routePlan';
import { isNotInterested } from './helpers';
import type { LatLng, MapPin } from './types';

/**
 * "Plan my day": suggests who to see — customers the Visit schedule says are due
 * (overdue first), close together and close to where the rep is, as many as fit
 * between the start time and the end of the working day. Pure: it only reads the
 * pins it is handed and answers a list. The rep still sees the result as an ordinary
 * selection in Plan day — reorderable, removable, bookable — nothing is saved by it.
 *
 * The schedule's own state is the signal. When it says nothing about any of the
 * customers (a branch that doesn't track visits, or a login that can't read it),
 * the oldest visits stand in: never visited, then 90+ days.
 */

/** The working day ends here unless told otherwise — the form's own earliest-start window is 9–5. */
export const DAY_ENDS_AT = '17:00';
/** A day is never suggested longer than this many stops, whatever fits. */
export const MAX_SUGGESTED_STOPS = 12;
/** A stop further than this from the rest of the day isn't "on the way" (miles, straight line). */
export const MAX_HOP_MILES = 25;

export type SuggestOptions = {
    origin: LatLng | null;
    /** YYYY-MM-DD the day is for. */
    date: string;
    startAt: string;
    stopMinutes: number;
    endAt?: string;
    maxStops?: number;
    maxHopMiles?: number;
};

export type Suggestion = {
    ids: string[];
    /** How many of them the schedule calls overdue. */
    overdue: number;
    miles: number;
    endsAt: string | null;
    /** Where the suggestion came from: the Visit schedule, or the oldest visits when it had nothing. */
    basis: 'schedule' | 'oldest';
    /** Due customers left out because the day was full or they were too far out of the way. */
    leftOut: number;
};

const minutesOf = (hhmm: string): number => {
    const [h, m] = hhmm.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
};
const endMinutes = (iso: string | null): number | null => {
    if (!iso) return null;
    const time = iso.slice(11, 16);
    return time ? minutesOf(time) : null;
};

/** How much a customer wants seeing: overdue before due, longer overdue first. Higher is more urgent. */
export const urgencyOf = (pin: MapPin, basis: 'schedule' | 'oldest'): number => {
    if (basis === 'schedule') {
        if (pin.due?.status === 'overdue') return 10 + Math.min(pin.due.daysOverdue, 30) / 3;
        return 4; // due this week
    }
    return pin.recency.key === 'never' ? 8 : 5 + Math.min((pin.recency.days ?? 90) - 90, 90) / 30;
};

const candidatesOf = (pins: MapPin[]): { list: MapPin[]; basis: 'schedule' | 'oldest' } => {
    const usable = pins.filter(p => hasPoint(p) && !isNotInterested(p));
    // Planned already = on the calendar this week: the rep has made a plan for them, so they aren't suggested again.
    const scheduled = usable.filter(p => (p.due?.status === 'overdue' || p.due?.status === 'due') && !p.due.plannedOn);
    if (scheduled.length > 0 || usable.some(p => p.due)) return { list: scheduled, basis: 'schedule' };
    return { list: usable.filter(p => p.recency.key === 'never' || p.recency.key === 'overdue'), basis: 'oldest' };
};

/** Does this set fit the day? (Driving between them in the best order, the working time at each, ending by `endAt`.) */
const fits = (stops: MapPin[], opts: Required<Pick<SuggestOptions, 'date' | 'startAt' | 'stopMinutes'>> & { origin: LatLng; endAt: string }) => {
    const [h, m] = opts.startAt.split(':').map(Number);
    const ordered = orderStops(stops, opts.origin);
    const planned = planDay(ordered, { date: new Date(`${opts.date}T00:00:00`), startHour: h || 9, startMinute: m || 0, stopMinutes: opts.stopMinutes, origin: opts.origin });
    const summary = daySummary(planned);
    const end = endMinutes(summary.endsAt);
    return { ok: end !== null && end <= minutesOf(opts.endAt), summary };
};

/**
 * Builds the day: the first stop is the customer that is both urgent and close to the rep, then each
 * further one is the due customer closest to the stops already chosen (urgency breaking near-ties),
 * kept only while the whole day still ends by `endAt`. Answers null when nothing is due.
 */
export function suggestDay(pins: MapPin[], options: SuggestOptions): Suggestion | null {
    const { list, basis } = candidatesOf(pins);
    if (list.length === 0) return null;

    const origin = options.origin ?? centreOf(list);
    const maxStops = options.maxStops ?? MAX_SUGGESTED_STOPS;
    const maxHop = options.maxHopMiles ?? MAX_HOP_MILES;
    const base = { date: options.date, startAt: options.startAt, stopMinutes: options.stopMinutes || DEFAULT_DAY.stopMinutes, origin, endAt: options.endAt ?? DAY_ENDS_AT };

    // The seed: urgency counts as miles saved, so a customer 12 days overdue 9 miles out beats a merely due one next door.
    const pull = (pin: MapPin) => milesBetween(origin, pin.coordinates) - urgencyOf(pin, basis);
    const ranked = [...list].sort((a, b) => pull(a) - pull(b));
    const seed = ranked.find(pin => fits([pin], base).ok);
    if (!seed) return null;

    const chosen: MapPin[] = [seed];
    const left = new Set(ranked.filter(p => p !== seed).map(p => p._id));
    const byId = new Map(list.map(p => [p._id, p]));

    while (chosen.length < maxStops && left.size > 0) {
        // Closest to anything already chosen, less what its urgency is worth.
        const next = [...left]
            .map(id => byId.get(id)!)
            .map(pin => ({ pin, score: Math.min(...chosen.map(c => milesBetween(c.coordinates, pin.coordinates))) - urgencyOf(pin, basis) * 0.5, hop: Math.min(...chosen.map(c => milesBetween(c.coordinates, pin.coordinates))) }))
            .filter(row => row.hop <= maxHop)
            .sort((a, b) => a.score - b.score);
        // The best few are tried in turn: the nearest may be what tips the day past closing while the next fits.
        const pick = next.slice(0, 5).find(row => fits([...chosen, row.pin], base).ok);
        if (!pick) break;
        chosen.push(pick.pin);
        left.delete(pick.pin._id);
    }

    const { summary } = fits(chosen, base);
    return {
        ids: orderStops(chosen, origin).map((p: MapPin) => p._id),
        overdue: chosen.filter(p => p.due?.status === 'overdue').length,
        miles: summary.miles,
        endsAt: summary.endsAt,
        basis,
        leftOut: list.length - chosen.length
    };
}

const centreOf = (pins: MapPin[]): LatLng => ({
    lat: pins.reduce((sum, p) => sum + p.coordinates.lat, 0) / pins.length,
    lng: pins.reduce((sum, p) => sum + p.coordinates.lng, 0) / pins.length
});

/**
 * "6 customers · 2 overdue · about 31 mi · ends 3:40 PM" — what the rep is told the suggestion is.
 * With `road` (the road route's answer for these stops) the miles and finishing time are those, "31 mi by road".
 */
export function suggestionLine(s: Suggestion, road?: { miles: number; endsAt: string | null }): string {
    const endsAt = road ? road.endsAt : s.endsAt;
    const ends = endsAt ? new Date(endsAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
    return [
        `${s.ids.length} customer${s.ids.length === 1 ? '' : 's'}`,
        s.overdue ? `${s.overdue} overdue` : '',
        road ? `${road.miles} mi by road` : `about ${s.miles} mi`,
        ends ? `ends ${ends}` : '',
        s.basis === 'oldest' ? 'by oldest visit (no visit schedule)' : ''
    ].filter(Boolean).join(' · ');
}

/** What to say when there is nothing to suggest. */
export const NOTHING_TO_SUGGEST = 'Nobody on the map is due a visit. Change the filters or the reps, or pick customers yourself.';
