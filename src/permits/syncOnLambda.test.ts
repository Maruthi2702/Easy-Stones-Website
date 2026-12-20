import type { Loose } from '../types/records.ts';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import createPermitsRouter from './router.ts';
import { permitSyncOnLambda } from './syncOnLambda.ts';
import { STALE_RUN_MS } from './staleRun.ts';
import { PermitRun } from './models.ts';
import { ALL_PERMIT_PERMISSIONS } from './permissions.ts';

let mongo: MongoMemoryServer;
let app: ReturnType<typeof express>;
const NOW = new Date('2026-11-08T17:00:00Z');
const ADMIN = { id: 'u1', displayName: 'Krish', permissions: [...ALL_PERMIT_PERMISSIONS] };
const api = (method: 'get' | 'post', url: string) => request(app)[method](`/api/permits${url}`).set('x-test-user', JSON.stringify(ADMIN));

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = express();
  app.use('/api/permits', createPermitsRouter({
    sync: permitSyncOnLambda({ sourceIds: () => ['whatcom'] }, () => NOW),
    customerIndexMs: 0,
    authenticate: (req: Loose, res: Loose, next: () => void) => {
      req.user = JSON.parse(req.headers['x-test-user']);
      next();
    }
  }));
}, 120000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

beforeEach(() => PermitRun.deleteMany({}));

describe('Permits on Lambda', () => {
  it('reads "running" from an open pull in the database', async () => {
    expect((await api('get', '/meta')).body).toMatchObject({ running: false, sources: [{ id: 'whatcom' }] });
    await PermitRun.create({ source: 'whatcom', kind: 'daily', since: '2026-10-09', startedAt: new Date(NOW.getTime() - 60_000) });
    expect((await api('get', '/meta')).body.running).toBe(true);
  });

  it('a pull left open past the stale age (a server that died) is not running', async () => {
    await PermitRun.create({ source: 'whatcom', kind: 'daily', since: '2026-10-09', startedAt: new Date(NOW.getTime() - STALE_RUN_MS - 1000) });
    expect((await api('get', '/meta')).body.running).toBe(false);
  });

  it('without a jobs function it never starts a pull: /refresh answers 503', async () => {
    const res = await api('post', '/refresh');
    expect(res.status).toBe(503);
    expect(await PermitRun.countDocuments()).toBe(0);
  });
});

describe('Refresh on Lambda hands every source to the jobs function', () => {
  const build = (handOff: (source: string, by: string) => Promise<void>) => {
    const a = express();
    a.use('/api/permits', createPermitsRouter({
      sync: permitSyncOnLambda({ sourceIds: () => ['whatcom', 'seattle', 'tacoma'] }, () => NOW, handOff),
      customerIndexMs: 0,
      authenticate: (req: Loose, res: Loose, next: () => void) => { req.user = JSON.parse(req.headers['x-test-user']); next(); }
    }));
    return a;
  };
  const post = (a: ReturnType<typeof express>) => request(a).post('/api/permits/refresh').set('x-test-user', JSON.stringify(ADMIN));
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it('starts one pull per source, naming who pressed it, and answers at once', async () => {
    const calls: Array<[string, string]> = [];
    const res = await post(build(async (source, by) => { calls.push([source, by]); }));
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ running: true, started: true });
    await settle();
    expect(calls).toEqual([['whatcom', 'Krish'], ['seattle', 'Krish'], ['tacoma', 'Krish']]);
  });

  it('is already running while a pull is open: nothing is started again', async () => {
    await PermitRun.create({ source: 'whatcom', kind: 'manual', since: '2026-10-09', startedAt: new Date(NOW.getTime() - 60_000) });
    const calls: string[] = [];
    const res = await post(build(async (source) => { calls.push(source); }));
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ running: true, started: false });
    await settle();
    expect(calls).toEqual([]);
  });

  it('a source that could not be handed over does not stop the others, and the failure is reported by run()', async () => {
    const calls: string[] = [];
    const sync = permitSyncOnLambda({ sourceIds: () => ['a', 'b', 'c'] }, () => NOW, async (source) => {
      calls.push(source);
      if (source === 'b') throw new Error('throttled');
    });
    await expect(sync.run!({ by: 'x' })).rejects.toThrow('1 of 3 permit pulls could not be started: throttled');
    expect(calls).toEqual(['a', 'b', 'c']);
  });

  it('reports how many it started', async () => {
    const sync = permitSyncOnLambda({ sourceIds: () => ['a', 'b'] }, () => NOW, async () => {});
    expect(await sync.run!()).toEqual({ started: 2 });
  });
});
