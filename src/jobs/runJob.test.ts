import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import type { Db } from '../db/copy/plan.ts';
import { useAppDbForTests } from '../db/appDb.ts';
import { leaseOf } from '../db/lambdaRuntime/index.ts';
import { runJob, leaseKeyOf } from './runJob.ts';
import { PERMIT_STARTS_PER_TICK } from './registry.ts';
import type { ServerJobs } from './registry.ts';

const quiet = { log: () => {}, warn: () => {}, error: () => {} };

describe('running a job under its lease', () => {
  let client: PGlite; let db: Db;
  beforeAll(async () => {
    client = new PGlite();
    db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
    await migrateDb(db, 'pglite:memory');
    useAppDbForTests(db as never);
    process.env.DB_PERMITS = 'postgres';
  }, 60_000);
  afterAll(async () => { await client?.close(); });

  const server = (over: Partial<ServerJobs> = {}): ServerJobs => ({
    reconcileFreight: async () => {}, runHoldExpiry: async () => {}, permitsWritesPaused: () => false, io: { emit: () => true },
    permitSync: { dueSources: async () => [], runSource: async () => ({ ok: true, added: 2, updated: 1 }), runChecks: async () => ({}), sourceIds: () => ['whatcom', 'kitsap'] } as ServerJobs['permitSync'],
    ...over
  });
  const deps = (s: ServerJobs, holder = 'h1', invoke = vi.fn(async () => {})) => ({ holder, server: s, invoke, db, log: quiet });

  it('runs the job, keeps how it went and lets go of the lease', async () => {
    const run = vi.fn(async () => ({ noted: 2, released: 1 }));
    const r = await runJob('hold-expiry', {}, deps(server({ runHoldExpiry: run })));
    expect(run).toHaveBeenCalledOnce();
    expect(r).toMatchObject({ job: 'hold-expiry', ok: true });
    const l = await leaseOf('hold-expiry', db);
    expect(l?.lastOk).toBe(true); expect(l!.leasedUntil.getTime()).toBeLessThanOrEqual(Date.now());
    // The note says what the run did, so a quiet log still shows the job is working.
    expect(l?.lastNote).toBe('{"noted":2,"released":1}');
  });
  it('notes "skipped" when hold expiry did nothing (already running, or holds writes paused)', async () => {
    const r = await runJob('hold-expiry', {}, deps(server({ runHoldExpiry: vi.fn(async () => undefined) })));
    expect(r).toMatchObject({ job: 'hold-expiry', ok: true });
    expect((await leaseOf('hold-expiry', db))?.lastNote).toBe('skipped');
  });
  it('does nothing when another run holds the job', async () => {
    let release!: () => void;
    const slow = vi.fn(() => new Promise<void>((res) => { release = res; }));
    const first = runJob('freight-catch-up', {}, deps(server({ reconcileFreight: slow }), 'a'));
    await vi.waitFor(() => expect(slow).toHaveBeenCalled());
    const second = vi.fn(async () => {});
    const r = await runJob('freight-catch-up', {}, deps(server({ reconcileFreight: second }), 'b'));
    expect(r).toMatchObject({ skipped: true, ok: true });
    expect(second).not.toHaveBeenCalled();
    release(); await first;
  });
  it('records a failure, does not throw, and can run again straight after', async () => {
    const boom = vi.fn(async () => { throw new Error('Holds table is locked'); });
    const r = await runJob('hold-expiry', {}, deps(server({ runHoldExpiry: boom })));
    expect(r).toMatchObject({ ok: false, note: 'Holds table is locked' });
    expect((await leaseOf('hold-expiry', db))?.lastOk).toBe(false);
    expect((await runJob('hold-expiry', {}, deps(server()))).ok).toBe(true);
  });
  it('refuses a job nobody registered', async () => {
    await expect(runJob('delete-everything', {}, deps(server()))).rejects.toThrow('Unknown job');
  });

  describe('permit pulls', () => {
    it('keeps a lease per source, so two sources run side by side', () => {
      expect(leaseKeyOf('permit-source', { source: 'whatcom' })).toBe('permit-source:whatcom');
      expect(leaseKeyOf('hold-expiry', {})).toBe('hold-expiry');
    });
    it('the tick starts one invocation per due source and none for one already being pulled', async () => {
      const invoke = vi.fn(async () => {});
      const s = server({ permitSync: { ...server().permitSync, dueSources: async () => ['whatcom', 'kitsap'] } as ServerJobs['permitSync'] });
      const r = await runJob('permits-tick', {}, deps(s, 'h', invoke));
      expect(r.note).toBe('started whatcom, kitsap');
      expect(invoke.mock.calls).toEqual([['permit-source', { source: 'whatcom' }], ['permit-source', { source: 'kitsap' }]]);
    });
    it('the tick starts at most PERMIT_STARTS_PER_TICK pulls and leaves the rest for the next tick', async () => {
      const invoke = vi.fn(async () => {});
      const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
      const s = server({ permitSync: { ...server().permitSync, dueSources: async () => ids } as ServerJobs['permitSync'] });
      const r = await runJob('permits-tick', {}, deps(s, 'h', invoke));
      expect(PERMIT_STARTS_PER_TICK).toBe(4);
      expect((invoke.mock.calls as unknown as [string, { source: string }][]).map((c) => c[1].source)).toEqual(['a', 'b', 'c', 'd']);
      expect(r.note).toBe('started a, b, c, d (2 waiting for the next tick)');
    });
    it('the tick does nothing while permits are paused', async () => {
      const invoke = vi.fn(async () => {});
      const r = await runJob('permits-tick', {}, deps(server({ permitsWritesPaused: () => true }), 'h', invoke));
      expect(r.note).toMatch(/paused/); expect(invoke).not.toHaveBeenCalled();
    });
    it('a source pull reports what it saved, and a failed pull is a failed run', async () => {
      expect((await runJob('permit-source', { source: 'whatcom' }, deps(server()))).note).toBe('added 2, updated 1');
      const bad = server({ permitSync: { ...server().permitSync, runSource: async () => ({ ok: false, error: 'portal changed' }) } as ServerJobs['permitSync'] });
      expect(await runJob('permit-source', { source: 'kitsap' }, deps(bad))).toMatchObject({ ok: false, note: 'portal changed' });
    });
    it('a pull for a source that is not on the list is refused', async () => {
      expect(await runJob('permit-source', { source: 'nowhere' }, deps(server()))).toMatchObject({ ok: false });
    });
  });
});

describe('SPS import jobs', () => {
  it('keeps a lease per run', () => {
    expect(leaseKeyOf('sps-import-run', { runId: 'abc' })).toBe('sps-import-run:abc');
  });
});
