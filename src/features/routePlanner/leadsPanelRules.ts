import { milesBetween } from '../../utils/routePlan';
import { nameOf } from './helpers';
import type { LatLng, Lead, Pin } from './types';

/**
 * The Leads panel's rules: the one-tap searches, how results are ordered, and which customers are
 * "saved leads". The search itself is useLeadSearch (Google Places); this decides what to ask and how to read the answer.
 */

/** One tap, one search — worded for what Places finds, one per customer type the Add customer form offers. */
export type LeadPreset = { key: string; label: string; query: string };
export const LEAD_PRESETS: LeadPreset[] = [
    { key: 'fabricator', label: 'Fabricators', query: 'countertop fabricator' },
    { key: 'builder', label: 'Builders', query: 'home builder' },
    { key: 'contractor', label: 'Contractors', query: 'remodeling contractor' },
    { key: 'designer', label: 'Designers', query: 'interior designer' },
    { key: 'dealer', label: 'Dealers', query: 'stone and tile dealer' },
    { key: 'floor', label: 'Floor covering', query: 'flooring store' }
];

/** A search result with how far it is from the reference point (you, or where the map last was), when that is known. */
export type LeadRow = { lead: Lead; miles: number | null };

/** Nearest first when there is somewhere to measure from; otherwise the order Places gave. Places already marked as customers go last. */
export function leadRows(leads: Lead[], from: LatLng | null): LeadRow[] {
    const rows = leads.map(lead => ({ lead, miles: from ? milesBetween(from, lead.coordinates) : null }));
    return rows
        .map((row, index) => ({ row, index }))
        .sort((a, b) => {
            const ac = a.row.lead.customerId ? 1 : 0, bc = b.row.lead.customerId ? 1 : 0;
            if (ac !== bc) return ac - bc;
            if (a.row.miles !== null && b.row.miles !== null && a.row.miles !== b.row.miles) return a.row.miles - b.row.miles;
            return a.index - b.index;
        })
        .map(({ row }) => row);
}

/** Customers saved as New Lead, A–Z — the Saved tab. A lead that got a real status (Active, Not interested…) is a customer now. */
export const SAVED_LEAD_STATUS = 'New Lead';
export const savedLeadsOf = (pins: Pin[]): Pin[] =>
    pins.filter(p => p.status === SAVED_LEAD_STATUS).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));

const nice = (type: string) => type.replace(/_/g, ' ');
/** "hardware store, home goods · Kent" under a result's name. */
export const leadMeta = (lead: Lead): string =>
    [lead.types.slice(0, 2).map(nice).join(', '), lead.addressParts?.city].filter(Boolean).join(' · ') || lead.address;

/** Where the phone number goes: a `tel:` link with the digits and a leading + only. '' when there is none. */
export const telHref = (phone: string): string => {
    const digits = String(phone || '').replace(/[^\d+]/g, '');
    return digits ? `tel:${digits}` : '';
};
