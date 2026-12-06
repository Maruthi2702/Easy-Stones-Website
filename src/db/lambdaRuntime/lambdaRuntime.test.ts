import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { acquireLease, finishLease, extendLease, leaseOf, allLeases } from './jobLeases.ts';
import { ANONYMOUS_TTL_MS, CONNECTION_TTL_MS, replaceRoomsWithPrefix, otherTabsOf, addConnection, removeConnection, setUser, joinRoom, leaveRoom, touch, connectionsInRoom, allConnectionIds, signedInConnections, sweepExpired } from './wsConnections.ts';
import { jobLeases, wsConnections } from '../schema/lambdaRuntime.ts';

describe('lambda runtime tables', () => {
  let client: PGlite; let db: Db;
  beforeAll(async () => {
    client = new PGlite();
    db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
    await migrateDb(db, 'pglite:memory');
  }, 60_000);
  afterAll(async () => { await client?.close(); });

  describe('job leases', () => {
    it('lets one run take a job and turns the next one away', async () => {
      expect(await acquireLease('a', 'run-1', 60_000, db)).toBe(true);
      expect(await acquireLease('a', 'run-2', 60_000, db)).toBe(false);
      expect((await leaseOf('a', db))?.holder).toBe('run-1');
    });
    it('keeps jobs apart', async () => {
      expect(await acquireLease('b', 'run-3', 60_000, db)).toBe(true);
    });
    it('hands the job on once the run finishes, and records how it went', async () => {
      await finishLease('a', 'run-1', { ok: true, note: 'did 3' }, db);
      const l = await leaseOf('a', db);
      expect(l?.lastOk).toBe(true); expect(l?.lastNote).toBe('did 3'); expect(l?.lastFinishedAt).toBeTruthy();
      expect(await acquireLease('a', 'run-4', 60_000, db)).toBe(true);
      expect((await leaseOf('a', db))?.runs).toBe(2);
    });
    it('does not let a run that lost its lease release or extend the new holder’s', async () => {
      await finishLease('a', 'run-1', { ok: false, note: 'late' }, db);
      expect((await leaseOf('a', db))?.holder).toBe('run-4');
      expect((await leaseOf('a', db))?.lastNote).toBe('did 3');
      expect(await extendLease('a', 'run-1', 60_000, db)).toBe(false);
      expect(await extendLease('a', 'run-4', 120_000, db)).toBe(true);
    });
    it('takes over a lease that ran out (a crashed run)', async () => {
      await db.update(jobLeases).set({ leasedUntil: new Date(Date.now() - 1000) }).where(sqlName('b'));
      expect(await acquireLease('b', 'run-5', 60_000, db)).toBe(true);
      expect((await leaseOf('b', db))?.holder).toBe('run-5');
    });
    it('is atomic when two runs ask at once', async () => {
      const got = await Promise.all(Array.from({ length: 5 }, (_, i) => acquireLease('race', `r${i}`, 60_000, db)));
      expect(got.filter(Boolean)).toHaveLength(1);
    });
    it('lists every job', async () => {
      expect((await allLeases(db)).map(l => l.name)).toEqual(expect.arrayContaining(['a', 'b', 'race']));
    });
  });

  describe('connections', () => {
    it('tracks rooms, once each', async () => {
      await addConnection('c1', 'phone', db); await addConnection('c2', 'desktop', db);
      expect(await joinRoom('c1', 'delivery-location:Seattle', db)).toBe(true);
      await joinRoom('c1', 'delivery-location:Seattle', db);
      await joinRoom('c2', 'delivery-location:Seattle', db);
      await joinRoom('c2', 'checkin-location:Kent', db);
      expect((await connectionsInRoom('delivery-location:Seattle', db)).sort()).toEqual(['c1', 'c2']);
      expect(await connectionsInRoom('checkin-location:Kent', db)).toEqual(['c2']);
      const row = (await db.select().from(wsConnections)).find(r => r.connectionId === 'c1');
      expect(row?.rooms).toEqual(['delivery-location:Seattle']);
      await leaveRoom('c2', 'delivery-location:Seattle', db);
      expect(await connectionsInRoom('delivery-location:Seattle', db)).toEqual(['c1']);
    });
    it('refuses to join for a connection that is gone', async () => {
      expect(await joinRoom('nope', 'x', db)).toBe(false);
      expect(await setUser('nope', 'u', db)).toBe(false);
    });
    it('knows who is signed in and removes a connection when it closes', async () => {
      expect(await setUser('c1', 'user-1', db)).toBe(true);
      await touch('c1', db);
      expect((await signedInConnections(db)).map(r => [r.connectionId, r.userId, r.device])).toEqual([['c1', 'user-1', 'phone']]);
      expect((await removeConnection('c1', db))?.userId).toBe('user-1');
      expect(await removeConnection('c1', db)).toBeUndefined();
      expect(await allConnectionIds(db)).toEqual(['c2']);
    });
    it('keeps a connection that has said nothing only briefly, then for the full time once it has', async () => {
      await addConnection('anon', 'desktop', db);
      const first = (await db.select().from(wsConnections)).find(r => r.connectionId === 'anon')!;
      expect(first.expiresAt.getTime() - first.connectedAt.getTime()).toBeLessThanOrEqual(ANONYMOUS_TTL_MS + 50);
      await joinRoom('anon', 'delivery-location:Kent', db);
      const joined = (await db.select().from(wsConnections)).find(r => r.connectionId === 'anon')!;
      expect(joined.expiresAt.getTime() - Date.now()).toBeGreaterThan(CONNECTION_TTL_MS - 5000);
      await removeConnection('anon', db);
    });
    it('replaces the rooms of one kind and keeps the others', async () => {
      await addConnection('r1', 'desktop', db);
      await joinRoom('r1', 'delivery-location:Seattle', db); await joinRoom('r1', 'checkin-location:Kent', db); await joinRoom('r1', 'presence-viewers', db);
      expect(await replaceRoomsWithPrefix('r1', 'delivery-location:', ['delivery-location:Kent', 'delivery-location:Atlanta', 'delivery-location:Kent'], db)).toBe(true);
      const rooms = (await db.select().from(wsConnections)).find(r => r.connectionId === 'r1')!.rooms.sort();
      expect(rooms).toEqual(['checkin-location:Kent', 'delivery-location:Atlanta', 'delivery-location:Kent', 'presence-viewers']);
      await replaceRoomsWithPrefix('r1', 'delivery-location:', [], db);
      expect((await db.select().from(wsConnections)).find(r => r.connectionId === 'r1')!.rooms.sort()).toEqual(['checkin-location:Kent', 'presence-viewers']);
      expect(await replaceRoomsWithPrefix('gone', 'x:', [], db)).toBe(false);
      await removeConnection('r1', db);
    });
    it('answers when a tab was last used and how many others the person has open', async () => {
      await addConnection('t1', 'phone', db); await addConnection('t2', 'desktop', db);
      await setUser('t1', 'person', db); await setUser('t2', 'person', db);
      expect(await otherTabsOf('person', 't1', db)).toBe(1);
      const before = await touch('t1', db);
      expect(before).toBeInstanceOf(Date);
      expect(await touch('nobody', db)).toBeNull();
      await removeConnection('t1', db); await removeConnection('t2', db);
      expect(await otherTabsOf('person', 't1', db)).toBe(0);
    });
    it('sweeps connections nobody closed and never broadcasts to them', async () => {
      await db.update(wsConnections).set({ expiresAt: new Date(Date.now() - 1000) });
      expect(await allConnectionIds(db)).toEqual([]);
      expect(await connectionsInRoom('checkin-location:Kent', db)).toEqual([]);
      expect(await sweepExpired(db)).toBe(1);
    });
  });
});

import { eq } from 'drizzle-orm';
function sqlName(name: string) { return eq(jobLeases.name, name); }
