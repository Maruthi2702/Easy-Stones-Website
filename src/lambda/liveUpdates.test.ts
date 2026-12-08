import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIVE_UPDATES_MAX_BYTES, deliverLiveUpdates, handOffLiveUpdates, isLiveUpdateEvent } from './liveUpdates.ts';
import { createRealtimeLambda } from './realtime.ts';
import type { RelayMessage } from './relay.ts';

const quiet = () => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() });
const env = { LIVE_UPDATES_FUNCTION: 'easy-surfaces-prod-realtime', REALTIME_WS_ENDPOINT: 'https://abc.execute-api.us-east-2.amazonaws.com/prod', MODULE: 'sales' };
const relayMsgs: RelayMessage[] = [{ type: 'bust', caches: ['customers'] }, { type: 'emit', rooms: [], event: 'customer_update', args: [{ kind: 'visit' }] }];
const ws = [{ rooms: [], event: 'customer_update', args: [{ kind: 'visit' }] }];

describe('handing live updates to the realtime function', () => {
  it('sends the whole batch in one asynchronous invoke and says so', async () => {
    const invoke = vi.fn(async () => {});
    expect(await handOffLiveUpdates({ relay: relayMsgs, ws }, { env, invoke })).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(1);
    const [name, payload] = invoke.mock.calls[0] as unknown as [string, string];
    expect(name).toBe('easy-surfaces-prod-realtime');
    expect(JSON.parse(payload)).toEqual({ liveUpdates: { from: 'lambda:sales', endpoint: env.REALTIME_WS_ENDPOINT, relay: relayMsgs, ws } });
    expect(isLiveUpdateEvent(JSON.parse(payload))).toBe(true);
  });

  it('leaves it to the request when not set up, or with nothing for the WebSocket API', async () => {
    const invoke = vi.fn(async () => {});
    expect(await handOffLiveUpdates({ relay: relayMsgs, ws }, { env: { ...env, LIVE_UPDATES_FUNCTION: '' }, invoke })).toBe(false);
    expect(await handOffLiveUpdates({ relay: relayMsgs, ws }, { env: { ...env, REALTIME_WS_ENDPOINT: '' }, invoke })).toBe(false);
    // Render alone: one POST costs about what an invoke does.
    expect(await handOffLiveUpdates({ relay: relayMsgs, ws: [] }, { env, invoke })).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('sends here a batch too big for an invoke, or when the invoke fails', async () => {
    const invoke = vi.fn(async () => {});
    const big = [{ rooms: [], event: 'x', args: ['y'.repeat(LIVE_UPDATES_MAX_BYTES)] }];
    expect(await handOffLiveUpdates({ relay: [], ws: big }, { env, invoke })).toBe(false);
    expect(invoke).not.toHaveBeenCalled();

    const log = quiet();
    const failing = vi.fn(async () => { throw new Error('AccessDenied'); });
    expect(await handOffLiveUpdates({ relay: relayMsgs, ws }, { env, invoke: failing, log })).toBe(false);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('sending them here'), 'AccessDenied');
  });

  it('is told apart from a WebSocket event', () => {
    expect(isLiveUpdateEvent({ requestContext: { routeKey: '$default' } })).toBe(false);
    expect(isLiveUpdateEvent(null)).toBe(false);
    expect(isLiveUpdateEvent({ liveUpdates: { relay: [], ws: [] } })).toBe(false);
  });
});

describe('the realtime function delivering them', () => {
  it('sends to Render and to the connections, once each', async () => {
    const sendToRender = vi.fn(async () => {});
    const sent: unknown[] = [];
    const deliverWsFor = vi.fn((endpoint: string) => async (messages: unknown[]) => { sent.push({ endpoint, messages }); });
    const fn = createRealtimeLambda({ loadSecrets: async () => {}, handlersFor: () => { throw new Error('not a WebSocket event'); }, sendToRender, deliverWsFor, log: quiet() });
    const event = { liveUpdates: { from: 'lambda:ops', endpoint: env.REALTIME_WS_ENDPOINT, relay: relayMsgs, ws } };
    expect(await fn(event)).toEqual({ statusCode: 200 });
    expect(await fn(event)).toEqual({ statusCode: 200 });
    expect(sendToRender).toHaveBeenCalledWith(relayMsgs, 'lambda:ops');
    expect(sent).toEqual([{ endpoint: env.REALTIME_WS_ENDPOINT, messages: ws }, { endpoint: env.REALTIME_WS_ENDPOINT, messages: ws }]);
    expect(deliverWsFor).toHaveBeenCalledTimes(1); // one broadcaster per endpoint, kept
  });

  it('never throws, so AWS never retries a batch that was half sent', async () => {
    const log = quiet();
    await expect(deliverLiveUpdates(
      { from: 'lambda:sales', endpoint: 'https://x', relay: relayMsgs, ws },
      { sendToRender: async () => { throw new Error('render down'); }, deliverWs: async () => { throw new Error('gone'); }, log }
    )).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalledTimes(2);
  });
});

describe('flushRelay', () => {
  afterEach(() => { vi.resetModules(); vi.doUnmock('./liveUpdates.ts'); });

  it('hands off a batch with WebSocket updates, and sends it here when that fails', async () => {
    vi.resetModules();
    let handed = true;
    const handOff = vi.fn(async () => handed);
    vi.doMock('./liveUpdates.ts', async (orig) => ({ ...(await orig<typeof import('./liveUpdates.ts')>()), handOffLiveUpdates: handOff }));
    const relayModule = await import('./relay.ts');
    const delivered: unknown[] = [];
    let queued = [...ws];
    relayModule.useWebSocketQueue({ take: () => { const q = queued; queued = []; return q; }, deliver: async (m) => { delivered.push(...m); } });
    relayModule.relay.bust('customers');

    await relayModule.flushRelay();
    expect(handOff).toHaveBeenCalledWith({ relay: [{ type: 'bust', caches: ['customers'] }], ws });
    expect(delivered).toEqual([]);

    handed = false;
    queued = [...ws];
    await relayModule.flushRelay();
    expect(delivered).toEqual(ws);

    // Nothing queued: nothing to hand off.
    handOff.mockClear();
    await relayModule.flushRelay();
    expect(handOff).not.toHaveBeenCalled();
    relayModule.useWebSocketQueue(null);
  });
});
