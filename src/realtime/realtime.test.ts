import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import type { Db } from '../db/copy/plan.ts';
import { getConnection, allConnectionIds, joinRoom } from '../db/lambdaRuntime/index.ts';
import { wsConnections } from '../db/schema/lambdaRuntime.ts';
import { createBroadcaster, MAX_MESSAGE_BYTES } from './broadcaster.ts';
import { createRealtimeHandlers } from './handlers.ts';
import { createApiGatewayPoster, regionOf } from './apiGatewayPoster.ts';
import { parseClientFrame, PRESENCE_VIEWERS_ROOM } from './protocol.ts';
import { createRealtimeLambda } from '../lambda/realtime.ts';
import { presenceSnapshot, createPresence } from '../services/presence.ts';
import { DELIVERY_PERMISSIONS } from '../utils/deliveryAccess.ts';

const quiet = { log: () => {}, warn: () => {}, error: () => {} };

describe('realtime over WebSocket', () => {
  let client: PGlite; let db: Db;
  beforeAll(async () => {
    client = new PGlite();
    db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
    await migrateDb(db, 'pglite:memory');
  }, 60_000);
  afterAll(async () => { await client?.close(); });
  beforeEach(async () => { await db.delete(wsConnections); });

  /** A fake API Gateway: remembers what each connection was sent. */
  const wire = () => {
    const sent = new Map<string, unknown[]>();
    const gone = new Set<string>();
    const post = vi.fn(async (id: string, data: string) => {
      if (gone.has(id)) return 'gone' as const;
      sent.set(id, [...(sent.get(id) ?? []), JSON.parse(data)]);
      return 'ok' as const;
    });
    return { sent, gone, post };
  };

  describe('the wire format', () => {
    it('reads only the messages the server answers', () => {
      expect(parseClientFrame('{"action":"presence_hello","id":3,"payload":{"token":"t"}}')).toEqual({ action: 'presence_hello', id: 3, payload: { token: 't' } });
      expect(parseClientFrame('{"action":"ping"}')).toEqual({ action: 'ping' });
      for (const bad of ['nope', '[]', '{"action":"drop_tables"}', '{"action":"ping","id":-1}', '{"action":"ping","id":"x"}', null, 7, 'x'.repeat(40_000)]) expect(parseClientFrame(bad), String(bad).slice(0, 20)).toBeNull();
    });
  });

  describe('the broadcaster', () => {
    it('sends to the people in a room, and to everyone when no room is named', async () => {
      const w = wire(); const b = createBroadcaster({ post: w.post, db, log: quiet });
      const h = createRealtimeHandlers({ broadcaster: b, resolveStaff: async () => null, resolveBranchStaff: async () => null, touchLastSeen: async () => {}, db, log: quiet });
      await h.connect('a', 'x'); await h.connect('b', 'x'); await h.connect('c', 'x');
      await joinRoom('a', 'delivery-location:Seattle', db); await joinRoom('b', 'delivery-location:Kent', db); await joinRoom('c', 'delivery-location:Seattle', db);
      const r = await b.emit(['delivery-location:Seattle', 'delivery-location:Seattle'], 'delivery_update', [{ id: 1 }]);
      expect(r).toMatchObject({ recipients: 2, sent: 2 });
      expect([...w.sent.keys()].sort()).toEqual(['a', 'c']);
      expect(w.sent.get('a')).toEqual([{ event: 'delivery_update', args: [{ id: 1 }] }]);
      expect((await b.emit([], 'location_update', [])).sent).toBe(3);
    });
    it('forgets a connection API Gateway says is gone, and keeps going when one fails', async () => {
      const w = wire(); w.gone.add('b');
      const post = vi.fn(async (id: string, data: string) => { if (id === 'c') throw new Error('timeout'); return w.post(id, data); });
      const b = createBroadcaster({ post, db, log: quiet });
      for (const id of ['a', 'b', 'c']) { await db.insert(wsConnections).values({ connectionId: id, connectedAt: new Date(), lastActiveAt: new Date(), expiresAt: new Date(Date.now() + 60_000) }); }
      const r = await b.emit([], 'staff_update', []);
      expect(r).toMatchObject({ recipients: 3, sent: 1, gone: 1, failed: 1 });
      expect((await allConnectionIds(db)).sort()).toEqual(['a', 'c']);
    });
    it('refuses a message too big for a WebSocket, and data that is not JSON, without throwing', async () => {
      const w = wire(); const b = createBroadcaster({ post: w.post, db, log: quiet });
      expect((await b.emit([], 'big', ['x'.repeat(MAX_MESSAGE_BYTES)])).recipients).toBe(0);
      const loop: Record<string, unknown> = {}; loop.self = loop;
      expect((await b.emit([], 'loop', [loop])).recipients).toBe(0);
      expect(w.post).not.toHaveBeenCalled();
    });
    it('does not send to a connection past its time', async () => {
      const w = wire(); const b = createBroadcaster({ post: w.post, db, log: quiet });
      await db.insert(wsConnections).values({ connectionId: 'old', connectedAt: new Date(), lastActiveAt: new Date(), expiresAt: new Date(Date.now() - 1000) });
      expect((await b.emit([], 'x', [])).recipients).toBe(0);
    });
  });

  describe('the handlers', () => {
    const setup = (over: Partial<Parameters<typeof createRealtimeHandlers>[0]> = {}) => {
      const w = wire(); let clock = Date.parse('2026-12-05T10:00:00Z');
      const touchLastSeen = vi.fn(async () => {});
      const h = createRealtimeHandlers({
        broadcaster: createBroadcaster({ post: w.post, db, log: quiet }),
        resolveStaff: async (t) => (t === 'admin' ? { userId: 'u-admin', canSeePresence: true } : t === 'rep' ? { userId: 'u-rep', canSeePresence: false } : null),
        resolveBranchStaff: async (t) => (t === 'ok' ? { permissions: [DELIVERY_PERMISSIONS.VIEW], assignedLocations: ['Seattle', 'Kent'] } : t === 'all' ? { permissions: [DELIVERY_PERMISSIONS.VIEW], assignedLocations: ['*'] } : null),
        touchLastSeen, now: () => clock, db, log: quiet, ...over
      });
      return { h, w, touchLastSeen, tick: (ms: number) => { clock += ms; } };
    };
    const ack = (w: ReturnType<typeof wire>, id: string) => (w.sent.get(id) ?? []).filter((f) => (f as { ack?: number }).ack !== undefined);

    it('opens with the device from the browser and answers a ping', async () => {
      const { h, w } = setup();
      await h.connect('c1', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148');
      expect((await getConnection('c1', db))?.device).toBe('phone');
      await h.message('c1', { action: 'ping' });
      expect(w.sent.get('c1')).toEqual([{ event: 'pong', args: [] }]);
    });
    it('says who a tab is, puts a manager in the viewers room and tells them the list', async () => {
      const { h, w, touchLastSeen } = setup();
      await h.connect('mgr', 'x'); await h.connect('rep', 'x');
      await h.message('mgr', { action: 'presence_hello', id: 1, payload: { token: 'admin' } });
      await h.message('rep', { action: 'presence_hello', id: 2, payload: { token: 'rep' } });
      expect(ack(w, 'mgr')).toEqual([{ ack: 1, data: { ok: true } }]);
      expect(ack(w, 'rep')).toEqual([{ ack: 2, data: { ok: true } }]);
      expect((await getConnection('mgr', db))?.rooms).toContain(PRESENCE_VIEWERS_ROOM);
      expect((await getConnection('rep', db))?.rooms).not.toContain(PRESENCE_VIEWERS_ROOM);
      const updates = (w.sent.get('mgr') ?? []).filter((f) => (f as { event?: string }).event === 'presence_update') as Array<{ args: Array<Array<{ userId: string }>> }>;
      expect(updates.at(-1)!.args[0].map((r) => r.userId).sort()).toEqual(['u-admin', 'u-rep']);
      expect(w.sent.get('rep')?.some((f) => (f as { event?: string }).event === 'presence_update')).toBe(false);
      expect(touchLastSeen).toHaveBeenCalledTimes(2);
    });
    it('answers not-ok for a token it does not know, and drops what the tab had', async () => {
      const { h, w } = setup();
      await h.connect('t', 'x');
      await h.message('t', { action: 'presence_hello', id: 1, payload: { token: 'admin' } });
      await h.message('t', { action: 'presence_hello', id: 2, payload: { token: 'bad' } });
      expect(ack(w, 't').at(-1)).toEqual({ ack: 2, data: { ok: false } });
      const row = await getConnection('t', db);
      expect(row?.userId).toBe(''); expect(row?.rooms).not.toContain(PRESENCE_VIEWERS_ROOM);
    });
    it('writes last seen when a person’s last tab closes, not while another is open', async () => {
      const { h, touchLastSeen } = setup();
      await h.connect('a', 'x'); await h.connect('b', 'x');
      await h.message('a', { action: 'presence_hello', payload: { token: 'rep' } });
      await h.message('b', { action: 'presence_hello', payload: { token: 'rep' } });
      touchLastSeen.mockClear();
      await h.disconnect('a');
      expect(touchLastSeen).not.toHaveBeenCalled();
      await h.disconnect('b');
      expect(touchLastSeen).toHaveBeenCalledWith('u-rep', expect.any(Date));
      await h.disconnect('b'); // a repeat is harmless
      expect(touchLastSeen).toHaveBeenCalledOnce();
    });
    it('tells the viewers only when someone comes back from idle, and saves last seen every few minutes', async () => {
      const { h, w, tick, touchLastSeen } = setup();
      await h.connect('mgr', 'x'); await h.connect('rep', 'x');
      await h.message('mgr', { action: 'presence_hello', payload: { token: 'admin' } });
      await h.message('rep', { action: 'presence_hello', payload: { token: 'rep' } });
      const updates = () => (w.sent.get('mgr') ?? []).filter((f) => (f as { event?: string }).event === 'presence_update').length;
      const base = updates(); touchLastSeen.mockClear();
      await h.message('rep', { action: 'presence_active' });
      expect(updates()).toBe(base); expect(touchLastSeen).not.toHaveBeenCalled();
      tick(6 * 60_000);
      await h.message('rep', { action: 'presence_active' });
      expect(touchLastSeen).toHaveBeenCalledOnce();
    });
    it('puts a tab in its delivery rooms by what its token may see, and replaces them on a second join', async () => {
      const { h, w } = setup();
      await h.connect('d', 'x');
      await h.message('d', { action: 'join_delivery_rooms', id: 1, payload: { token: 'ok' } });
      expect((await getConnection('d', db))?.rooms.sort()).toEqual(['delivery-location:Kent', 'delivery-location:Seattle']);
      await h.message('d', { action: 'join_delivery_rooms', id: 2, payload: { token: 'all' } });
      expect((await getConnection('d', db))?.rooms).toEqual(['delivery-location:*']);
      await h.message('d', { action: 'join_delivery_rooms', id: 3, payload: { token: 'nobody' } });
      expect((await getConnection('d', db))?.rooms).toEqual([]);
      expect(ack(w, 'd').map((f) => (f as { data: { ok: boolean } }).data.ok)).toEqual([true, true, false]);
    });
    it('refuses check-in rooms to someone without the check-in log, and ignores a message from a connection it does not know', async () => {
      const { h, w } = setup();
      await h.connect('k', 'x');
      await h.message('k', { action: 'join_checkin_rooms', id: 1, payload: { token: 'ok' } }); // holds delivery view, not the log
      expect(ack(w, 'k')).toEqual([{ ack: 1, data: { ok: false } }]);
      await h.message('ghost', { action: 'presence_active' });
      await h.message('ghost', { action: 'presence_hello', id: 9, payload: { token: 'admin' } });
      expect(ack(w, 'ghost')).toEqual([{ ack: 9, data: { ok: false } }]);
    });
    it('answers not-ok instead of failing when a lookup throws', async () => {
      const { h, w } = setup({ resolveStaff: async () => { throw new Error('db down'); } });
      await h.connect('e', 'x');
      await h.message('e', { action: 'presence_hello', id: 1, payload: { token: 'admin' } });
      expect(ack(w, 'e')).toEqual([{ ack: 1, data: { ok: false } }]);
    });
  });

  describe('the function', () => {
    it('routes connect, message and disconnect, and answers 200 even when a message fails', async () => {
      const calls: string[] = [];
      const handlers = { connect: vi.fn(async (id: string, ua: unknown) => { calls.push(`connect ${id} ${ua}`); }), disconnect: vi.fn(async (id: string) => { calls.push(`disconnect ${id}`); }), message: vi.fn(async () => { throw new Error('boom'); }), announcePresence: vi.fn() };
      const loadSecrets = vi.fn(async () => {});
      const fn = createRealtimeLambda({ loadSecrets, handlersFor: () => handlers as never, log: quiet });
      const ctx = (routeKey: string) => ({ routeKey, connectionId: 'c9', domainName: 'abc.execute-api.us-east-2.amazonaws.com', stage: 'prod' });
      expect(await fn({ requestContext: ctx('$connect'), headers: { 'User-Agent': 'UA' } })).toEqual({ statusCode: 200 });
      expect(await fn({ requestContext: ctx('$default'), body: '{"action":"ping"}' })).toEqual({ statusCode: 200 });
      expect(await fn({ requestContext: ctx('$default'), body: 'not json' })).toEqual({ statusCode: 200 });
      expect(await fn({ requestContext: ctx('$disconnect') })).toEqual({ statusCode: 200 });
      expect(calls).toEqual(['connect c9 UA', 'disconnect c9']);
      expect(handlers.message).toHaveBeenCalledOnce();
      expect(loadSecrets).toHaveBeenCalledOnce();
    });
    it('refuses a connection it could not record', async () => {
      const handlers = { connect: async () => { throw new Error('db down'); } };
      const fn = createRealtimeLambda({ loadSecrets: async () => {}, handlersFor: () => handlers as never, log: quiet });
      expect(await fn({ requestContext: { routeKey: '$connect', connectionId: 'c', domainName: 'd', stage: 's' } })).toEqual({ statusCode: 500 });
    });
  });

  describe('the connection API', () => {
    const creds = async () => ({ accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret', sessionToken: 'tok' });
    it('finds the region in the address and refuses anything else', () => {
      expect(regionOf('https://abc123.execute-api.us-east-2.amazonaws.com/prod')).toBe('us-east-2');
      expect(() => regionOf('https://example.com/prod')).toThrow('not an API Gateway address');
    });
    it('posts a signed request to the connection and reports 410 as gone', async () => {
      const calls: Array<{ url: string; init: RequestInit }> = [];
      let status = 200;
      const fetchImpl = vi.fn(async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(null, { status }); }) as unknown as typeof fetch;
      const post = createApiGatewayPoster({ endpoint: 'https://abc123.execute-api.us-east-2.amazonaws.com/prod', credentials: creds, fetchImpl, now: () => new Date('2026-12-05T10:00:00Z') });
      expect(await post('Xy=_1/ab', '{"event":"x","args":[]}')).toBe('ok');
      expect(calls[0].url).toBe('https://abc123.execute-api.us-east-2.amazonaws.com/prod/@connections/Xy%3D_1%2Fab');
      const headers = calls[0].init.headers as Record<string, string>;
      const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
      expect(lower.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261205\/us-east-2\/execute-api\/aws4_request, SignedHeaders=.*host.*, Signature=[0-9a-f]{64}$/);
      expect(lower['x-amz-security-token']).toBe('tok');
      expect(calls[0].init.body).toBe('{"event":"x","args":[]}');
      status = 410; expect(await post('c', '{}')).toBe('gone');
      status = 500; await expect(post('c', '{}')).rejects.toThrow('500');
    });
  });

  describe('the online list', () => {
    it('is the list the in-memory version made', () => {
      const p = createPresence(); const t0 = 1_000_000;
      p.connect('s1', 'u1', 'phone', t0); p.connect('s2', 'u1', 'desktop', t0 + 5000); p.connect('s3', 'u2', 'desktop', t0 + 1000);
      const now = t0 + 11 * 60_000;
      const rows = [{ userId: 'u1', device: 'phone', lastActiveAt: t0 }, { userId: 'u1', device: 'desktop', lastActiveAt: t0 + 5000 }, { userId: 'u2', device: 'desktop', lastActiveAt: new Date(t0 + 1000) }];
      expect(presenceSnapshot(rows, now)).toEqual(p.snapshot(now));
    });
  });
});

import { presenceTick, presenceDigest } from './presenceTick.ts';
import { setUser, addConnection } from '../db/lambdaRuntime/index.ts';

describe('the presence tick', () => {
  let client: PGlite; let db: Db;
  beforeAll(async () => {
    client = new PGlite();
    db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
    await migrateDb(db, 'pglite:memory');
  }, 60_000);
  afterAll(async () => { await client?.close(); });

  it('announces a change once, and nothing while it stays the same', async () => {
    const emit = vi.fn(async () => ({ recipients: 1, sent: 1, gone: 0, failed: 0 }));
    const now = Date.now();
    await addConnection('p1', 'desktop', db); await setUser('p1', 'u1', db, new Date(now));
    const first = await presenceTick({ broadcaster: { emit }, previousNote: '', now, db });
    expect(first.announced).toBe(true); expect(first.note).toMatch(/^1 online · [0-9a-f]{16}$/);
    expect(emit).toHaveBeenCalledWith([PRESENCE_VIEWERS_ROOM], 'presence_update', [expect.any(Array)]);
    const again = await presenceTick({ broadcaster: { emit }, previousNote: first.note, now: now + 30_000, db });
    expect(again.announced).toBe(false); expect(emit).toHaveBeenCalledOnce();
    // ten minutes without use: the person is idle, which is a change viewers see
    const idle = await presenceTick({ broadcaster: { emit }, previousNote: again.note, now: now + 11 * 60_000, db });
    expect(idle.announced).toBe(true); expect(emit).toHaveBeenCalledTimes(2);
  });
  it('digests only what a viewer sees', () => {
    const a = { userId: 'u', tabs: 1, device: 'phone', lastActiveAt: 1, status: 'active' };
    expect(presenceDigest([a])).toBe(presenceDigest([{ ...a, lastActiveAt: 99 }]));
    expect(presenceDigest([a])).not.toBe(presenceDigest([{ ...a, status: 'idle' }]));
  });
});

describe('the SigV4 signer', () => {
  it('reproduces AWS’s published “get-vanilla” test vector', async () => {
    const { signerFor } = await import('./apiGatewayPoster.ts');
    const signer = signerFor('service', 'us-east-1', async () => ({ accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' }), { applyChecksum: false });
    const signed = await signer.sign({ method: 'GET', protocol: 'https:', hostname: 'example.amazonaws.com', path: '/', headers: { host: 'example.amazonaws.com' }, query: {} }, { signingDate: new Date('2015-08-30T12:36:00Z') });
    const lower = Object.fromEntries(Object.entries(signed.headers).map(([k, v]) => [k.toLowerCase(), v]));
    expect(lower.authorization).toBe('AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
  });
});
