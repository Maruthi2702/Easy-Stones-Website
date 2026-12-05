import { describe, it, expect } from 'vitest';
import { customerForLead, nameKey } from './leadMatch';
import type { Lead, Pin } from './types';

const lead = (name: string, lat = 47.6, lng = -122.3): Lead => ({ placeId: name, name, address: '', phone: '', types: [], coordinates: { lat, lng }, addressParts: { street: '', city: '', state: '', zipCode: '' } });
const pin = (id: string, company: string, lat = 47.6, lng = -122.3): Pin => ({ _id: id, company, coordinates: { lat, lng } });

describe('a search result that is already a customer', () => {
    it('matches the same business however it is spelled', () => {
        expect(nameKey('Acme Granite & Tile, LLC')).toBe('acme granite tile');
        expect(customerForLead(lead('Acme Granite, Inc.'), [pin('1', 'ACME Granite LLC')])?._id).toBe('1');
    });
    it('matches one name inside the other when it is long enough', () => {
        expect(customerForLead(lead('Pacific Granite & Marble'), [pin('1', 'Pacific Granite')])?._id).toBe('1');
    });
    it('does not match a short name that merely appears in another', () => {
        expect(customerForLead(lead('Stone Age Gifts'), [pin('1', 'Stone')])).toBeNull();
    });
    it('does not match the same name far away (another branch)', () => {
        expect(customerForLead(lead('Pacific Granite', 47.6, -122.3), [pin('1', 'Pacific Granite', 47.9, -122.3)])).toBeNull();
    });
    it('picks the nearest of two', () => {
        expect(customerForLead(lead('Pacific Granite'), [pin('far', 'Pacific Granite', 47.603), pin('near', 'Pacific Granite', 47.6001)])?._id).toBe('near');
    });
    it('is null for a pin with no point and for a nameless result', () => {
        expect(customerForLead(lead('Pacific Granite'), [{ _id: 'x', company: 'Pacific Granite' } as unknown as Pin])).toBeNull();
        expect(customerForLead(lead('LLC'), [pin('1', 'Acme')])).toBeNull();
    });
});
