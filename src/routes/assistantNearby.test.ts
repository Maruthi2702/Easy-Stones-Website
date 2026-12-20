// Easy's nearby list (GET /api/assistant/nearby, 2026-12-20): who may ask, bad readings refused, the stops only for a tracked rep and only
// their own trail, a failed trail read still answering the nearest, a failed pin read answering 500, and the "rough" flag.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import createAssistantRouter from './assistant.ts';

const NOW = Date.parse('2026-12-20T20:00:00Z');
const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
const pin = (id: string, lat: number, lng: number, over: Record<string, unknown> = {}) =>
  ({ _id: id, company: `Shop ${id}`, city: 'Kent', precision: 'rooftop', coordinates: { lat, lng }, ...over });
const PINS = [pin('a', 47.381, -122.231), pin('b', 47.39, -122.24), pin('c', 47.45, -122.3)];

let user: { id: string; permissions: string[] };
const pinsFor = vi.fn(async (_req: Request) => PINS as never[]);
const trail = vi.fn(async (_u: string, _f: Date, _t: Date) => [] as { recordedAt: string; lat: number; lng: number }[]);

const app = (withNearby = true) => {
  const a = express();
  const authenticate = (req: Request, _res: Response, next: NextFunction) => {
    Object.assign(req, { user: { ...user }, userId: user.id }); next();
  };
  a.use('/api/assistant', createAssistantRouter({
    authenticate, extractor: null, visitTypes: async () => [], now: () => NOW, log: () => {},
    ...(withNearby ? { nearby: { pinsFor, trail } } : {})
  }));
  return a;
};
const get = (q: string, a = app()) => request(a).get(`/api/assistant/nearby${q}`);

beforeEach(() => {
  user = { id: 'u1', permissions: ['use_voice_assistant'] };
  pinsFor.mockClear(); pinsFor.mockImplementation(async () => PINS as never[]);
  trail.mockReset(); trail.mockResolvedValue([]);
});

describe('GET /api/assistant/nearby', () => {
  it('needs the voice assistant switch', async () => {
    user.permissions = [];
    expect((await get('?lat=47.38&lng=-122.23')).status).toBe(403);
    expect(pinsFor).not.toHaveBeenCalled();
  });
  it('answers 404 on a server without the nearby reader', async () => {
    expect((await get('?lat=47.38&lng=-122.23', app(false))).status).toBe(404);
  });
  it.each(['?lat=47', '?lat=abc&lng=1', '?lat=95&lng=1', '?accuracy=-5', '?skip=' + 'x,'.repeat(25)])('refuses %s with 400', async (q) => {
    expect((await get(q)).status).toBe(400);
    expect(pinsFor).not.toHaveBeenCalled();
  });
  it('lists the nearest the rep may see, and never reads the trail of a rep who is not tracked', async () => {
    const res = await get('?lat=47.38&lng=-122.23&accuracy=10&today=2026-12-20');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ rough: false, tracked: false });
    expect(res.body.customers.map((c: { id: string }) => c.id)).toEqual(['a', 'b', 'c']);
    expect(trail).not.toHaveBeenCalled();
  });
  it('puts a tracked rep\'s unlogged stop first, reading only their own last three hours', async () => {
    user.permissions.push('track_location');
    trail.mockResolvedValue([{ recordedAt: at(40), lat: 47.45, lng: -122.3 }, { recordedAt: at(25), lat: 47.45, lng: -122.3 }]);
    const res = await get('?lat=47.38&lng=-122.23&skip=b');
    expect(res.body.tracked).toBe(true);
    expect(res.body.customers.map((c: { id: string }) => c.id)).toEqual(['c', 'a']);
    expect(res.body.customers[0].stoppedAt).toBe(at(40));
    const [who, from, to] = trail.mock.calls[0];
    expect(who).toBe('u1');
    expect(to.getTime() - from.getTime()).toBe(3 * 3_600_000);
  });
  it('still answers the nearest when the trail cannot be read', async () => {
    user.permissions.push('track_location');
    trail.mockRejectedValue(new Error('db down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await get('?lat=47.38&lng=-122.23');
    expect(res.status).toBe(200);
    expect(res.body.customers).toHaveLength(3);
  });
  it('says a poor reading is rough, and answers an empty list with no reading and no stops', async () => {
    expect((await get('?lat=47.38&lng=-122.23&accuracy=900')).body.rough).toBe(true);
    expect((await get('')).body).toEqual({ customers: [], rough: false, tracked: false });
  });
  it('answers 500, with no detail, when the customers cannot be read', async () => {
    pinsFor.mockRejectedValue(new Error('secret detail'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await get('?lat=47.38&lng=-122.23');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });
});
