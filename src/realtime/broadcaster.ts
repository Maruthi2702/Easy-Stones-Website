/**
 * Pushes an event to the WebSocket connections in some rooms (or to everyone) — what
 * `io.to(room).emit(event, ...args)` did. Recipients come from Postgres
 * (src/db/lambdaRuntime/wsConnections.ts); each frame goes out through `post`
 * (src/realtime/apiGatewayPoster.ts). A connection API Gateway says is gone is deleted.
 * Never throws: a live update that could not be delivered is logged, the answer that caused it is not lost.
 */
import { allConnectionIds, connectionsInRooms, removeConnection } from '../db/lambdaRuntime/index.ts';
import type { Db } from '../db/copy/plan.ts';
import { eventFrame } from './protocol.ts';
import type { Poster } from './apiGatewayPoster.ts';

/** API Gateway takes up to 128 KB in one message. */
export const MAX_MESSAGE_BYTES = 128 * 1024;

export type BroadcastResult = { recipients: number; sent: number; gone: number; failed: number };

type Log = Pick<Console, 'warn' | 'error'>;

export function createBroadcaster({ post, db, concurrency = 25, log = console }: { post: Poster; db?: Db; concurrency?: number; log?: Log }) {
  async function deliver(ids: string[], data: string): Promise<BroadcastResult> {
    const out: BroadcastResult = { recipients: ids.length, sent: 0, gone: 0, failed: 0 };
    for (let i = 0; i < ids.length; i += concurrency) {
      await Promise.all(ids.slice(i, i + concurrency).map(async (id) => {
        try {
          if (await post(id, data) === 'gone') { out.gone += 1; await removeConnection(id, db).catch(() => {}); } else out.sent += 1;
        } catch (err) {
          out.failed += 1;
          log.warn(`[realtime] could not reach a connection: ${(err as Error)?.message || err}`);
        }
      }));
    }
    return out;
  }

  /** `rooms: []` = everyone connected. */
  async function emit(rooms: string[], event: string, args: unknown[]): Promise<BroadcastResult> {
    let data: string;
    try { data = eventFrame(event, args); } catch (err) {
      log.error(`[realtime] "${event}" not sent: its data can't be sent as JSON —`, (err as Error)?.message || err);
      return { recipients: 0, sent: 0, gone: 0, failed: 0 };
    }
    if (Buffer.byteLength(data) > MAX_MESSAGE_BYTES) {
      log.error(`[realtime] "${event}" not sent: ${Buffer.byteLength(data)} bytes is more than a WebSocket message can hold`);
      return { recipients: 0, sent: 0, gone: 0, failed: 0 };
    }
    try {
      const ids = rooms.length ? await connectionsInRooms(rooms, db) : await allConnectionIds(db);
      return await deliver(ids, data);
    } catch (err) {
      log.error(`[realtime] "${event}" not sent:`, (err as Error)?.message || err);
      return { recipients: 0, sent: 0, gone: 0, failed: 1 };
    }
  }

  /** One frame to one connection (an acknowledgement, a pong). */
  async function sendTo(connectionId: string, data: string): Promise<void> {
    try { if (await post(connectionId, data) === 'gone') await removeConnection(connectionId, db).catch(() => {}); } catch (err) {
      log.warn(`[realtime] could not answer a connection: ${(err as Error)?.message || err}`);
    }
  }

  return { emit, sendTo };
}
export type Broadcaster = ReturnType<typeof createBroadcaster>;
