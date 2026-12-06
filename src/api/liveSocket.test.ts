import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveWsUrl, SAME_DOMAIN_PING_MS, WebSocketLive } from './liveSocket.ts';

class FakeWebSocket {
  static all: FakeWebSocket[] = [];
  readyState = 0; sent: string[] = [];
  onopen: ((e: unknown) => void) | null = null; onclose: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null; onmessage: ((e: { data: unknown }) => void) | null = null;
  url: string;
  constructor(url: string) { this.url = url; FakeWebSocket.all.push(this); }
  send(d: string) { this.sent.push(d); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.({}); }
  drop() { this.readyState = 3; this.onclose?.({}); }
  say(frame: unknown) { this.onmessage?.({ data: JSON.stringify(frame) }); }
}

const make = (extra = {}) => new WebSocketLive({ url: 'wss://x/prod', WebSocketImpl: FakeWebSocket as never, random: () => 1, ...extra });
const last = () => FakeWebSocket.all[FakeWebSocket.all.length - 1];

describe('the WebSocket live socket', () => {
  beforeEach(() => { FakeWebSocket.all = []; vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('connects on creation and says so, then hears pushed events', () => {
    const s = make(); const onConnect = vi.fn(); const onUpdate = vi.fn();
    s.on('connect', onConnect).on('delivery_update', onUpdate);
    expect(s.connected).toBe(false);
    last().open();
    expect(s.connected).toBe(true); expect(onConnect).toHaveBeenCalledOnce();
    last().say({ event: 'delivery_update', args: [{ id: 1 }] });
    expect(onUpdate).toHaveBeenCalledWith({ id: 1 });
  });
  it('sends an action with its payload and calls back with the answer once', () => {
    const s = make(); last().open();
    const cb = vi.fn();
    s.emit('join_delivery_rooms', { token: 't' }, cb);
    s.emit('presence_active');
    const frame = JSON.parse(last().sent[0]);
    expect(frame).toMatchObject({ action: 'join_delivery_rooms', payload: { token: 't' } });
    expect(JSON.parse(last().sent[1])).toEqual({ action: 'presence_active' });
    last().say({ ack: frame.id, data: { ok: true } });
    last().say({ ack: frame.id, data: { ok: false } });
    expect(cb).toHaveBeenCalledOnce(); expect(cb).toHaveBeenCalledWith({ ok: true });
  });
  it('holds what is emitted before it is connected and sends it on connect', () => {
    const s = make();
    s.emit('presence_hello', { token: 'a' });
    expect(last().sent).toEqual([]);
    last().open();
    expect(last().sent.map((f) => JSON.parse(f).action)).toEqual(['presence_hello']);
  });
  it('reconnects after a drop, with a growing wait, and says connect again each time', () => {
    const s = make({ delay: 1000, delayMax: 4000 }); const onConnect = vi.fn(); const onDisc = vi.fn(); const onErr = vi.fn();
    s.on('connect', onConnect).on('disconnect', onDisc).on('connect_error', onErr);
    last().open(); last().drop();
    expect(onDisc).toHaveBeenCalledOnce(); expect(s.connected).toBe(false);
    expect(FakeWebSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(999); expect(FakeWebSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1); expect(FakeWebSocket.all).toHaveLength(2);
    last().drop(); // never opened: an error, and a longer wait
    expect(onErr).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1999); expect(FakeWebSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(1); expect(FakeWebSocket.all).toHaveLength(3);
    last().open();
    expect(onConnect).toHaveBeenCalledTimes(2);
  });
  it('gives up after the attempts it was allowed', () => {
    const s = make({ attempts: 2, delay: 10, delayMax: 10 });
    last().drop(); vi.advanceTimersByTime(10); last().drop(); vi.advanceTimersByTime(10); last().drop(); vi.advanceTimersByTime(1000);
    expect(FakeWebSocket.all).toHaveLength(3); expect(s.connected).toBe(false);
  });
  it('does not call back for an answer that was lost with the connection', () => {
    const s = make(); last().open();
    const cb = vi.fn(); s.emit('presence_hello', { token: 't' }, cb);
    const id = JSON.parse(last().sent[0]).id;
    last().drop(); vi.advanceTimersByTime(1000); last().open();
    last().say({ ack: id, data: { ok: true } });
    expect(cb).not.toHaveBeenCalled();
  });
  it('stays closed after disconnect and opens again on connect', () => {
    const s = make(); const onDisc = vi.fn(); s.on('disconnect', onDisc);
    last().open(); s.disconnect();
    expect(onDisc).toHaveBeenCalledWith('io client disconnect');
    vi.advanceTimersByTime(60_000); expect(FakeWebSocket.all).toHaveLength(1);
    s.connect(); expect(FakeWebSocket.all).toHaveLength(2);
  });
  it('pings now and then so API Gateway does not close a quiet connection', () => {
    make({ pingEveryMs: 1000 }); last().open();
    vi.advanceTimersByTime(3000);
    expect(last().sent.map((f) => JSON.parse(f).action)).toEqual(['ping', 'ping', 'ping']);
  });
  it('removes a listener, ignores junk frames, and survives a listener that throws', () => {
    const s = make(); last().open();
    const a = vi.fn(); const bad = vi.fn(() => { throw new Error('x'); }); const b = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    s.on('e', a).on('e', bad).on('e', b).off('e', a);
    last().onmessage?.({ data: 'not json' }); last().onmessage?.({ data: 5 }); last().say({ nothing: true });
    last().say({ event: 'e', args: [] });
    expect(a).not.toHaveBeenCalled(); expect(b).toHaveBeenCalledOnce();
  });
});

describe('the socket address', () => {
  it('uses a full wss address as it is', () => {
    expect(resolveWsUrl('wss://abc.execute-api.us-east-2.amazonaws.com/prod', { protocol: 'https:', host: 'easystones.com' }))
      .toEqual({ url: 'wss://abc.execute-api.us-east-2.amazonaws.com/prod', sameDomain: false });
  });
  it('turns a path into the site\'s own domain, wss on https and ws on http', () => {
    expect(resolveWsUrl('/ws', { protocol: 'https:', host: 'easystones.com' })).toEqual({ url: 'wss://easystones.com/ws', sameDomain: true });
    expect(resolveWsUrl('/ws', { protocol: 'http:', host: 'localhost:5173' })).toEqual({ url: 'ws://localhost:5173/ws', sameDomain: true });
  });
  it('pings the same-domain socket well inside CloudFront\'s 60 second idle limit', () => {
    expect(SAME_DOMAIN_PING_MS).toBeLessThan(60_000);
  });
});
