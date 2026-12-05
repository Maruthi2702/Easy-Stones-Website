import { describe, it, expect } from 'vitest';
import { listCustomers, milesLabel, milesFrom, CUSTOMER_PAGE } from './customerList';
import type { Pin } from './types';

const pin = (id: string, company: string, lat: number, lastVisitAt?: string): Pin => ({ _id: id, company, coordinates: { lat, lng: -122.3 }, lastVisitAt });
const today = new Date('2026-12-04T12:00:00Z');
const pins = [
    pin('a', 'Alpha Stone', 47.9, '2026-12-01'),
    pin('b', 'Bravo Tile', 47.61, '2026-09-01'),
    pin('c', 'Charlie Granite', 47.7),
    pin('d', 'Delta Quartz', 47.62, '2026-11-20')
];
const here = { lat: 47.6, lng: -122.3 };
const ids = (list: Pin[]) => list.map(p => p._id).join('');

describe('the Customers panel order', () => {
    it('A–Z by default, and the search still puts names that start with it first', () => {
        expect(ids(listCustomers(pins, '', 'name', null, today))).toBe('abcd');
        const two = [pin('x', 'Rock Stone', 47.6), pin('y', 'Stone Age', 47.6)];
        expect(ids(listCustomers(two, 'stone', 'name', null, today))).toBe('yx');
    });
    it('nearest first when it knows where you are, customers with no point last', () => {
        const noPoint = { _id: 'e', company: 'Echo', coordinates: undefined } as unknown as Pin;
        expect(ids(listCustomers([...pins, noPoint], '', 'nearest', here, today))).toBe('bdcae');
    });
    it('nearest without a position falls back to A–Z instead of guessing', () => {
        expect(ids(listCustomers(pins, '', 'nearest', null, today))).toBe('abcd');
    });
    it('longest since the last visit: never visited first, then the oldest', () => {
        expect(ids(listCustomers(pins, '', 'longest', here, today))).toBe('cbda');
    });
    it('the search narrows before it sorts', () => {
        expect(ids(listCustomers(pins, 'quartz', 'nearest', here, today))).toBe('d');
    });
});

describe('distances', () => {
    it('reads 0.4 mi, 12 mi, here', () => {
        expect(milesLabel(0.04)).toBe('here');
        expect(milesLabel(0.42)).toBe('0.4 mi');
        expect(milesLabel(12.4)).toBe('12 mi');
    });
    it('is null when there is nothing to measure from', () => {
        expect(milesFrom(pins[0], null)).toBeNull();
        expect(milesFrom(pins[0], here)).toBeGreaterThan(10);
    });
});

it('draws a page at a time', () => { expect(CUSTOMER_PAGE).toBe(100); });

describe('Due first', () => {
    const due = (status: 'overdue' | 'due' | 'done', extra: Record<string, unknown> = {}) => ({ status, dueOn: '2026-12-04', daysOverdue: 0, plannedOn: '', ...extra });
    const list = [
        { ...pin('a', 'Alpha', 47.6), due: due('due', { dueOn: '2026-12-05' }) },
        { ...pin('b', 'Bravo', 47.6) },
        { ...pin('c', 'Charlie', 47.6), due: due('overdue', { daysOverdue: 3 }) },
        { ...pin('d', 'Delta', 47.6), due: due('overdue', { daysOverdue: 14 }) },
        { ...pin('e', 'Echo', 47.6), due: due('due', { dueOn: '2026-12-03' }) },
        { ...pin('f', 'Foxtrot', 47.6), due: due('done') }
    ] as Pin[];
    it('puts the most overdue first, then due soonest, then everyone else A–Z', () => {
        expect(listCustomers(list, '', 'due', null).map(p => p._id)).toEqual(['d', 'c', 'e', 'a', 'b', 'f']);
    });
});
