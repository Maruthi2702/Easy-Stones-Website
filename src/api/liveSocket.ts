/**
 * The one way the app opens its live-update socket.
 *
 * Today that is Socket.IO to the server (unchanged). When the site is built with
 * `VITE_REALTIME_WS_URL` (the WebSocket API's address, `wss://…/prod`, or `/ws` for the site's own domain behind CloudFront) it is a plain WebSocket speaking
 * src/realtime/protocol.ts instead — the same few calls the app already used (`on`, `off`, `emit` with an
 * acknowledgement, `connect`, `disconnect`, `connected`), the same `connect` / `disconnect` / `connect_error`
 * events, a `connect` on every reconnect so each screen rejoins its rooms. Nothing else in the app knows which.
 */
import { io } from 'socket.io-client';
import { API_URL } from '../config/api';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Listener = (...args: any[]) => void;

export interface LiveSocket {
  readonly connected: boolean;
  on(event: string, listener: Listener): LiveSocket;
  off(event: string, listener?: Listener): LiveSocket;
  emit(event: string, ...args: any[]): LiveSocket;
  connect(): LiveSocket;
  disconnect(): LiveSocket;
}

export type Reconnection = { attempts?: number; delay?: number; delayMax?: number };

type SocketCtor = new (url: string) => {
  readyState: number; send(data: string): void; close(): void;
  onopen: ((e: unknown) => void) | null; onclose: ((e: unknown) => void) | null;
  onerror: ((e: unknown) => void) | null; onmessage: ((e: { data: unknown }) => void) | null;
};

export type WebSocketLiveOptions = Reconnection & {
  url: string;
  /** API Gateway closes a connection that is quiet for 10 minutes. */
  pingEveryMs?: number;
  WebSocketImpl?: SocketCtor;
  random?: () => number;
};

const OPEN = 1;
const MAX_BUFFERED = 20;

export class WebSocketLive implements LiveSocket {
  connected = false;
  private ws: InstanceType<SocketCtor> | null = null;
  private listeners = new Map<string, Set<Listener>>();
  private acks = new Map<number, Listener>();
  private buffer: string[] = [];
  private nextId = 1;
  private failures = 0;
  private manualClose = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private readonly o: Required<Omit<WebSocketLiveOptions, 'WebSocketImpl'>> & { WebSocketImpl: SocketCtor };

  constructor(options: WebSocketLiveOptions) {
    this.o = {
      attempts: Infinity, delay: 1000, delayMax: 10000, pingEveryMs: 4 * 60_000, random: Math.random,
      WebSocketImpl: (globalThis as unknown as { WebSocket: SocketCtor }).WebSocket, ...options
    };
    if (typeof document !== 'undefined') {
      // A phone wakes with a dead socket that has not noticed yet: look again as soon as the page is back.
      document.addEventListener('visibilitychange', this.wake);
      window.addEventListener('online', this.wake);
    }
    this.open();
  }

  private wake = () => {
    if (this.manualClose) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (this.ws && this.ws.readyState === OPEN) return;
    this.failures = 0;
    this.open();
  };

  private open() {
    if (this.ws || this.manualClose) return;
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    let ws: InstanceType<SocketCtor>;
    try { ws = new this.o.WebSocketImpl(this.o.url); } catch { this.fail(); return; }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.failures = 0; this.connected = true;
      this.pingTimer = setInterval(() => this.sendNow(JSON.stringify({ action: 'ping' })), this.o.pingEveryMs);
      this.trigger('connect');
      const queued = this.buffer; this.buffer = [];
      for (const frame of queued) this.sendNow(frame);
    };
    ws.onmessage = (e) => { if (this.ws === ws) this.receive(e.data); };
    ws.onerror = () => { /* the close that follows decides what happens */ };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      const wasConnected = this.connected;
      this.cleanup();
      if (wasConnected) this.trigger('disconnect', 'transport close'); else this.trigger('connect_error', new Error('WebSocket could not connect'));
      this.fail();
    };
  }

  private cleanup() {
    this.ws = null; this.connected = false;
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
    this.acks.clear(); // an answer to a message sent on a connection that is gone never comes
  }

  private fail() {
    if (this.manualClose) return;
    this.failures += 1;
    if (this.failures > this.o.attempts) return;
    const wait = Math.min(this.o.delayMax, this.o.delay * 2 ** Math.min(this.failures - 1, 10));
    this.retryTimer = setTimeout(() => { this.retryTimer = null; this.open(); }, wait * (0.5 + this.o.random() / 2));
  }

  private receive(raw: unknown) {
    if (typeof raw !== 'string') return;
    let frame: { event?: unknown; args?: unknown; ack?: unknown; data?: unknown };
    try { frame = JSON.parse(raw); } catch { return; }
    if (typeof frame.ack === 'number') {
      const cb = this.acks.get(frame.ack);
      this.acks.delete(frame.ack);
      cb?.(frame.data);
    } else if (typeof frame.event === 'string') {
      this.trigger(frame.event, ...(Array.isArray(frame.args) ? frame.args : []));
    }
  }

  private trigger(event: string, ...args: unknown[]) {
    for (const l of [...(this.listeners.get(event) ?? [])]) {
      try { l(...args); } catch (err) { console.error(`[live] a "${event}" listener failed:`, err); }
    }
  }

  private sendNow(frame: string) {
    if (this.ws && this.ws.readyState === OPEN) { try { this.ws.send(frame); } catch { /* the close handles it */ } }
  }

  on(event: string, listener: Listener) {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, set = new Set());
    set.add(listener);
    return this;
  }

  off(event: string, listener?: Listener) {
    if (!listener) this.listeners.delete(event); else this.listeners.get(event)?.delete(listener);
    return this;
  }

  emit(event: string, ...args: any[]) {
    const ack = typeof args[args.length - 1] === 'function' ? (args.pop() as Listener) : undefined;
    const frame: Record<string, unknown> = { action: event };
    if (args.length) frame.payload = args[0];
    if (ack) { const id = this.nextId++; this.acks.set(id, ack); frame.id = id; }
    const text = JSON.stringify(frame);
    if (this.connected) this.sendNow(text);
    else { this.buffer.push(text); if (this.buffer.length > MAX_BUFFERED) this.buffer.shift(); }
    return this;
  }

  connect() {
    this.manualClose = false; this.failures = 0;
    this.open();
    return this;
  }

  disconnect() {
    this.manualClose = true;
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    const ws = this.ws; const was = this.connected;
    this.cleanup(); this.buffer = [];
    try { ws?.close(); } catch { /* already closed */ }
    if (was) this.trigger('disconnect', 'io client disconnect');
    return this;
  }
}

/** The WebSocket API's address, when this build was made for it. */
export const realtimeWsUrl = (): string => String(import.meta.env.VITE_REALTIME_WS_URL ?? '').trim();

/** CloudFront closes a WebSocket that is quiet for its origin timeout (60 s at most), so on the site's own domain the socket says so more often. */
export const SAME_DOMAIN_PING_MS = 30_000;

/**
 * The address to open. A full `wss://…` address is used as it is (the WebSocket API's own). A path like `/ws`
 * is the site's own domain (CloudFront sends it to the WebSocket API), so it follows the page's own host and
 * https/http: `https://easystones.com` → `wss://easystones.com/ws`.
 */
export function resolveWsUrl(url: string, here: { protocol: string; host: string }): { url: string; sameDomain: boolean } {
  if (!url.startsWith('/')) return { url, sameDomain: false };
  return { url: `${here.protocol === 'https:' ? 'wss' : 'ws'}://${here.host}${url}`, sameDomain: true };
}

/** Opens the app's live socket (see the file's note). `reconnection` mirrors Socket.IO's options. */
export function openLiveSocket({ reconnection = {} }: { reconnection?: Reconnection } = {}): LiveSocket {
  const configured = realtimeWsUrl();
  if (configured) {
    const { url, sameDomain } = resolveWsUrl(configured, window.location);
    return new WebSocketLive({ url, ...(sameDomain ? { pingEveryMs: SAME_DOMAIN_PING_MS } : {}), ...reconnection });
  }
  return io(API_URL || window.location.origin, {
    transports: ['websocket', 'polling'],
    withCredentials: true,
    ...(reconnection.attempts !== undefined ? { reconnectionAttempts: reconnection.attempts } : {}),
    ...(reconnection.delay !== undefined ? { reconnectionDelay: reconnection.delay } : {}),
    ...(reconnection.delayMax !== undefined ? { reconnectionDelayMax: reconnection.delayMax } : {})
  }) as unknown as LiveSocket;
}
