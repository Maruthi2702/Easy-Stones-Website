/**
 * `io` for the routes, over WebSockets: `io.emit(event, ...)` and `io.to(room).emit(event, ...)`
 * the way Socket.IO's server had them, delivered through the broadcaster.
 *
 *   REALTIME_MODE   socketio (default)  every live update goes the old way (Render's Socket.IO)
 *                   both                the old way and the WebSocket API — while browsers are switching
 *                   websocket           the WebSocket API only
 *   REALTIME_WS_ENDPOINT   https://<id>.execute-api.<region>.amazonaws.com/<stage> (any mode but socketio)
 *
 * On Lambda an emit waits in a queue and `flush` sends it before the function freezes (like src/lambda/relay.ts);
 * on Render `immediate` sends at once.
 */
import { createBroadcaster } from './broadcaster.ts';
import type { Broadcaster } from './broadcaster.ts';
import { createApiGatewayPoster } from './apiGatewayPoster.ts';

export type RealtimeMode = 'socketio' | 'both' | 'websocket';
export type IoOperator = {
  emit: (event: string, ...args: unknown[]) => boolean;
  to: (room: string | string[]) => IoOperator;
  in: (room: string | string[]) => IoOperator;
};

export function realtimeMode(env: NodeJS.ProcessEnv = process.env): RealtimeMode {
  const v = String(env.REALTIME_MODE ?? '').trim().toLowerCase();
  return v === 'both' || v === 'websocket' ? v : 'socketio';
}
export const sendsOverWebSocket = (mode: RealtimeMode) => mode !== 'socketio';
export const sendsOverSocketIo = (mode: RealtimeMode) => mode !== 'websocket';

const roomList = (rooms: string | string[]) => (Array.isArray(rooms) ? rooms : [rooms]).map(String).filter(Boolean);

type Log = Pick<Console, 'warn' | 'error'>;

export function createWebSocketIo(broadcaster: Pick<Broadcaster, 'emit'>, { immediate = false, log = console }: { immediate?: boolean; log?: Log } = {}) {
  let queue: WebSocketMessage[] = [];

  const operator = (rooms: string[]): IoOperator => ({
    emit(event, ...args) {
      try {
        // Copy now: a document changed after the emit still sends what was emitted.
        const message = { rooms: [...new Set(rooms)], event: String(event), args: JSON.parse(JSON.stringify(args)) as unknown[] };
        if (immediate) void broadcaster.emit(message.rooms, message.event, message.args);
        else queue.push(message);
      } catch (err) {
        log.error(`[realtime] "${event}" not sent: its data can't be sent as JSON —`, (err as Error)?.message || err);
      }
      return true;
    },
    to: (more) => operator([...rooms, ...roomList(more)]),
    in: (more) => operator([...rooms, ...roomList(more)])
  });

  /** Empties the queue. */
  const take = (): WebSocketMessage[] => { const messages = queue; queue = []; return messages; };
  /** Sends these to every connection in their rooms (here, or in the realtime function: src/lambda/liveUpdates.ts). */
  async function deliver(messages: WebSocketMessage[]): Promise<void> {
    await Promise.all(messages.map((m) => broadcaster.emit(m.rooms, m.event, m.args)));
  }
  async function flush(): Promise<void> {
    await deliver(take());
  }
  return { io: operator([]), flush, take, deliver, pending: () => queue.length };
}

/** One queued WebSocket update: `rooms: []` is everyone. */
export type WebSocketMessage = { rooms: string[]; event: string; args: unknown[] };
/** What the Lambda flush needs from the WebSocket side. */
export type WebSocketQueue = { take: () => WebSocketMessage[]; deliver: (messages: WebSocketMessage[]) => Promise<void> };

/** The operator that does everything each of these does. */
export function teeIo(...targets: IoOperator[]): IoOperator {
  const tee = (parts: IoOperator[]): IoOperator => ({
    emit: (event, ...args) => { for (const p of parts) p.emit(event, ...args); return true; },
    to: (room) => tee(parts.map((p) => p.to(room))),
    in: (room) => tee(parts.map((p) => p.in(room)))
  });
  return tee(targets);
}

/** A broadcaster for REALTIME_WS_ENDPOINT, or null when it is not set. */
export function broadcasterFromEnv(env: NodeJS.ProcessEnv = process.env): Broadcaster | null {
  const endpoint = String(env.REALTIME_WS_ENDPOINT ?? '').trim();
  return endpoint ? createBroadcaster({ post: createApiGatewayPoster({ endpoint }) }) : null;
}
