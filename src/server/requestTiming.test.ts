import { EventEmitter } from 'node:events';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { currentTiming, newTiming, noteQuery, requestTimingMiddleware, serverTimingHeader, timeRequest } from './requestTiming.ts';
import { instrumentPool } from '../db/client.ts';
import { LAMBDA_IDLE_MS, poolTuning } from '../db/poolSize.ts';
import { requestLogLine, routeShape } from '../lambda/handler.ts';

describe('request timing', () => {
  it('follows the request through awaits, and each request keeps its own', async () => {
    const a = timeRequest(async () => { await new Promise((r) => setTimeout(r, 5)); noteQuery(3); return currentTiming(); });
    const b = timeRequest(async () => { noteQuery(7); noteQuery(1); return currentTiming(); });
    expect(await a.result).toBe(a.timing);
    expect(await b.result).toBe(b.timing);
    expect(a.timing).toMatchObject({ dbMs: 3, queries: 1 });
    expect(b.timing).toMatchObject({ dbMs: 8, queries: 2 });
  });

  it('notes nothing outside a request', () => {
    expect(currentTiming()).toBeUndefined();
    expect(() => noteQuery(5)).not.toThrow();
  });

  it('writes a Server-Timing header with the database and the whole', () => {
    const t = newTiming(100);
    t.dbMs = 12.34; t.queries = 4; t.connects = 1;
    expect(serverTimingHeader(t, 140.06)).toBe('db;dur=12.3;desc="4 queries, 1 new connection", app;dur=40.1');
    const one = newTiming(0); one.queries = 1;
    expect(serverTimingHeader(one, 2)).toBe('db;dur=0;desc="1 query", app;dur=2');
  });

  it('adds the header to an Express answer, and reuses a record the Lambda handler started', async () => {
    const app = express();
    app.use('/api', requestTimingMiddleware);
    app.get('/api/x', (_req, res) => { noteQuery(2); res.json({ same: currentTiming() !== undefined }); });
    const res = await request(app).get('/api/x');
    expect(res.body).toEqual({ same: true });
    expect(res.headers['server-timing']).toMatch(/^db;dur=2;desc="1 query", app;dur=/);

    // Inside the Lambda handler's record, the middleware joins it rather than starting another.
    const outer = newTiming();
    const seen: unknown[] = [];
    await timeRequest(() => new Promise<void>((resolve) => {
      const res = Object.assign(new EventEmitter(), { headersSent: false, setHeader: vi.fn(), writeHead: vi.fn() });
      requestTimingMiddleware({} as never, res as never, () => { seen.push(currentTiming()); resolve(); });
    }), outer).result;
    expect(seen).toEqual([outer]);
  });
});

describe('the Postgres pool', () => {
  const fakePool = () => {
    const pool = Object.assign(new EventEmitter(), { query: vi.fn(async (..._args: unknown[]) => ({ rows: [] })) });
    return pool;
  };

  it('times every query into the request it ran for, and counts new connections', async () => {
    const pool = fakePool();
    instrumentPool(pool as never);
    const { timing, result } = timeRequest(async () => {
      await pool.query('select 1');
      const client = { query: vi.fn(async (..._args: unknown[]) => ({ rows: [] })) };
      pool.emit('connect', client);
      await client.query('select 2');
      // pg-pool's own pool.query hands its client a callback: nothing to time there, the pool's call was timed.
      const withCallback = { query: vi.fn((..._args: unknown[]) => undefined) };
      pool.emit('connect', withCallback);
      withCallback.query('select 3', [], () => {});
    });
    await result;
    expect(timing.queries).toBe(2);
    expect(timing.connects).toBe(2);
  });

  it('logs an idle connection that failed instead of ending the process', () => {
    const pool = fakePool();
    const log = { warn: vi.fn() };
    instrumentPool(pool as never, log);
    expect(() => pool.emit('error', new Error('terminated'))).not.toThrow();
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('idle Postgres connection'), 'terminated');
  });

  it('keeps connections across pauses on a Lambda only', () => {
    expect(poolTuning({ RUNTIME: 'lambda' })).toEqual({ max: 3, idleTimeoutMillis: LAMBDA_IDLE_MS, keepAlive: true });
    expect(poolTuning({})).toEqual({ max: 10 });
    expect(poolTuning({ RUNTIME: 'lambda', DB_POOL_IDLE_MS: '60000' })).toMatchObject({ idleTimeoutMillis: 60_000 });
    expect(poolTuning({ RUNTIME: 'lambda', DB_POOL_IDLE_MS: '999999' })).toMatchObject({ idleTimeoutMillis: LAMBDA_IDLE_MS });
    expect(LAMBDA_IDLE_MS).toBeLessThan(350_000);
  });
});

describe('the Lambda request log line', () => {
  it('groups paths by route', () => {
    expect(routeShape('/api/customers/507f1f77bcf86cd799439011/visits/12')).toBe('/api/customers/:id/visits/:id');
    expect(routeShape('/api/card-receipts/expenses/0b6f1c3e-2a4d-4c8e-9f10-123456789abc')).toBe('/api/card-receipts/expenses/:id');
    expect(routeShape('/api/dashboard/stats')).toBe('/api/dashboard/stats');
  });

  it('says where the time went', () => {
    const timing = newTiming(0);
    timing.dbMs = 20.4; timing.queries = 3; timing.connects = 0;
    expect(JSON.parse(requestLogLine({
      method: 'GET', path: '/api/customers/42', status: 200, cold: false, module: 'sales',
      readyMs: 0.2, appMs: 35.6, settleMs: 0, flushMs: 11.2, totalMs: 47.3, timing
    }))).toEqual({ t: 'req', module: 'sales', method: 'GET', route: '/api/customers/:id', status: 200, cold: false, ms: 47, ready: 0, app: 36, db: 20, q: 3, conn: 0, settle: 0, flush: 11 });
  });
});
