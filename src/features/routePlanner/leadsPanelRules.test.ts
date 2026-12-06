import { describe, it, expect } from 'vitest';
import { LEAD_PRESETS, leadRows, savedLeadsOf, leadMeta, telHref } from './leadsPanelRules';
import { KNOWN_TYPES } from './helpers';
import type { Lead, Pin } from './types';

const lead = (placeId: string, dLat: number, extra: Partial<Lead> = {}): Lead => ({
    placeId, name: placeId, address: '1 Main St', phone: '', types: ['hardware_store', 'store', 'point_of_interest'],
    coordinates: { lat: 47.6 + dLat, lng: -122.33 }, addressParts: { street: '1 Main St', city: 'Kent', state: 'WA', zipCode: '98032' }, ...extra
});

describe('LEAD_PRESETS', () => {
    it('has one preset per customer type, each with a query', () => {
        expect(LEAD_PRESETS.length).toBe(KNOWN_TYPES.length);
        for (const preset of LEAD_PRESETS) expect(preset.query.trim().length).toBeGreaterThan(3);
        expect(new Set(LEAD_PRESETS.map(p => p.key)).size).toBe(LEAD_PRESETS.length);
    });
});

describe('leadRows', () => {
    const here = { lat: 47.6, lng: -122.33 };
    it('orders nearest first with a distance', () => {
        const rows = leadRows([lead('far', 0.2), lead('near', 0.01), lead('mid', 0.05)], here);
        expect(rows.map(r => r.lead.placeId)).toEqual(['near', 'mid', 'far']);
        expect(rows[0].miles).toBeGreaterThan(0);
    });
    it('keeps places that are already customers last', () => {
        const rows = leadRows([lead('cust', 0.001, { customerId: 'c1', customerName: 'Cust' }), lead('far', 0.2)], here);
        expect(rows.map(r => r.lead.placeId)).toEqual(['far', 'cust']);
    });
    it('keeps Places\' own order, with no distance, when there is no reference point', () => {
        const rows = leadRows([lead('b', 0.2), lead('a', 0.01)], null);
        expect(rows.map(r => r.lead.placeId)).toEqual(['b', 'a']);
        expect(rows[0].miles).toBeNull();
    });
});

describe('savedLeadsOf', () => {
    it('lists New Lead customers A–Z', () => {
        const pins = [
            { _id: '1', company: 'Zed Granite', status: 'New Lead' },
            { _id: '2', company: 'Active Co', status: 'Active' },
            { _id: '3', company: 'Alpha Stone', status: 'New Lead' }
        ] as unknown as Pin[];
        expect(savedLeadsOf(pins).map(p => p._id)).toEqual(['3', '1']);
    });
});

describe('leadMeta / telHref', () => {
    it('shows the first two types and the city', () => {
        expect(leadMeta(lead('a', 0))).toBe('hardware store, store · Kent');
    });
    it('falls back to the address', () => {
        expect(leadMeta(lead('a', 0, { types: [], addressParts: { street: '', city: '', state: '', zipCode: '' } }))).toBe('1 Main St');
    });
    it('makes a tel link of the digits', () => {
        expect(telHref('+1 (253) 555-0188')).toBe('tel:+12535550188');
        expect(telHref('')).toBe('');
    });
});
