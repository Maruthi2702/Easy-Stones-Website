// The pins a person may see, shared by the Route Planner's map and Easy's nearby list (scopedPins, 2026-12-20): read from the host's one
// cache, narrowed by the scope rule. (customerMap.test.ts covers the routes on an in-memory MongoDB.)
import { describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';

vi.mock('../services/teamDirectory.ts', () => ({
  staffDirectory: async () => [
    { _id: 'r1', name: 'Rep One', isSalesRep: true, location: 'Seattle', assignedLocations: ['Seattle'] },
    { _id: 'r2', name: 'Rep Two', isSalesRep: true, location: 'Tacoma', assignedLocations: ['Tacoma'] }
  ]
}));
const { scopedPins, buildMapPins } = await import('./customerMap.ts');

const PINS = [
  { _id: 'a', company: 'A', salesRep: 'r1', location: 'Seattle', coordinates: { lat: 1, lng: 1 } },
  { _id: 'b', company: 'B', salesRep: 'r2', location: 'Tacoma', coordinates: { lat: 1, lng: 1 } }
];

describe('scopedPins', () => {
  it('reads the one shared cache with the map\'s own builder, and keeps only the person\'s scope', async () => {
    const read = vi.fn(async (build: unknown) => { expect(build).toBe(buildMapPins); return PINS; });
    const pinsFor = scopedPins({ read });
    const seattle = await pinsFor({ userId: 'r1', user: { id: 'r1', role: 'sales_rep', assignedLocations: ['Seattle'] } } as unknown as Request);
    expect(seattle.map((p) => p._id)).toEqual(['a']);
    const everyone = await pinsFor({ userId: 'x', user: { id: 'x', role: 'admin', assignedLocations: ['*'] } } as unknown as Request);
    expect(everyone.map((p) => p._id).sort()).toEqual(['a', 'b']);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
