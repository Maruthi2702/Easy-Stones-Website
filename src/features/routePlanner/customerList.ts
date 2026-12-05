import { milesBetween } from '../../utils/routePlan';
import { nameOf, searchCustomerPins } from './helpers';
import type { LatLng, Pin } from './types';

/** How the Customers panel orders its rows. */
export type CustomerSort = 'name' | 'nearest' | 'longest' | 'due';

/** Rows drawn at first, and added by each "Show more" — a rep with a few thousand customers loaded
 * would otherwise get a few thousand rows, drawn every time the search box changes. */
export const CUSTOMER_PAGE = 100;

export const SORT_LABELS: Record<CustomerSort, string> = {
    name: 'A–Z',
    nearest: 'Nearest',
    longest: 'Longest since visit',
    due: 'Due first'
};

/** A pin's miles from `from`, or null when either has no point on the map. */
export const milesFrom = (pin: Pin, from: LatLng | null): number | null => {
    if (!from || !pin.coordinates) return null;
    const miles = milesBetween(from, pin.coordinates);
    return Number.isFinite(miles) ? miles : null;
};

/** "0.4 mi", "12 mi", "130 mi" — one decimal under 10, whole miles above. */
export const milesLabel = (miles: number): string => {
    if (miles < 0.1) return 'here';
    return miles < 10 ? `${miles.toFixed(1)} mi` : `${Math.round(miles)} mi`;
};

/** Due-first order: overdue (most overdue first), then due this week (soonest first), then everyone else. */
const dueRank = (pin: Pin): number => {
    if (pin.due?.status === 'overdue') return -1000 - pin.due.daysOverdue;
    if (pin.due?.status === 'due') return Number(pin.due.dueOn.replace(/-/g, '')) / 1e7;
    return 10;
};

const daysSince = (pin: Pin, today: Date): number => {
    const t = pin.lastVisitAt ? new Date(pin.lastVisitAt).getTime() : NaN;
    if (!Number.isFinite(t)) return Infinity; // never visited: the longest of all
    return Math.max(0, Math.floor((today.getTime() - t) / 86_400_000));
};

/**
 * What the Customers panel lists: the search (searchCustomerPins), then the chosen order.
 * Nearest needs a position — without one it stays A–Z, and a customer with no point goes last.
 * Longest since visit puts never-visited first, then the oldest visit; Due first puts what the Visit schedule says is overdue, then due this week, ahead of everyone else; ties are A–Z.
 */
export const listCustomers = (pins: Pin[], query: string, sort: CustomerSort, from: LatLng | null, today: Date = new Date()): Pin[] => {
    const found = searchCustomerPins(pins, query);
    if (sort === 'nearest' && from) {
        return found
            .map(pin => ({ pin, miles: milesFrom(pin, from) ?? Infinity }))
            .sort((a, b) => a.miles - b.miles || nameOf(a.pin).localeCompare(nameOf(b.pin)))
            .map(row => row.pin);
    }
    if (sort === 'due') return found.map(pin => ({ pin, rank: dueRank(pin) })).sort((a, b) => a.rank - b.rank || nameOf(a.pin).localeCompare(nameOf(b.pin))).map(row => row.pin);
    if (sort === 'longest') {
        return found
            .map(pin => ({ pin, days: daysSince(pin, today) }))
            .sort((a, b) => b.days - a.days || nameOf(a.pin).localeCompare(nameOf(b.pin)))
            .map(row => row.pin);
    }
    return found; // A–Z, with names starting with the search first
};
