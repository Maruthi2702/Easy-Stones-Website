/**
 * What the server does with a WebSocket connection (the part of server.ts's `io.on('connection')` that
 * mattered): who is online, and which branch rooms a tab is in. State lives in Postgres
 * (src/db/lambdaRuntime/wsConnections.ts), so any instance can answer any message.
 *
 *   connect      → a row, with the device from the browser's own User-Agent
 *   disconnect   → the row goes; when it was a person's last tab their "last seen" is written and viewers told
 *   message      → presence_hello / presence_active / join_delivery_rooms / join_checkin_rooms / ping
 */
import {
  addConnection, getConnection, leaveRoom, joinRoom, otherTabsOf, removeConnection, replaceRoomsWithPrefix, setUser, signedInConnections, touch
} from '../db/lambdaRuntime/index.ts';
import type { Db } from '../db/copy/plan.ts';
import { IDLE_AFTER_MS, SAVE_EVERY_MS, deviceFromUserAgent, presenceSnapshot } from '../services/presence.ts';
import { DELIVERY_PERMISSIONS } from '../utils/deliveryAccess.ts';
import { CHECKIN_PERMISSIONS } from '../utils/checkInAccess.ts';
import { CHECKIN_ROOM_PREFIX, DELIVERY_ROOM_PREFIX, PRESENCE_VIEWERS_ROOM, ackFrame, eventFrame } from './protocol.ts';
import type { ClientFrame } from './protocol.ts';
import type { Broadcaster } from './broadcaster.ts';

type BranchStaff = { permissions: readonly string[]; assignedLocations?: readonly string[] };

export type HandlerDeps = {
  broadcaster: Broadcaster;
  resolveStaff: (token: string | null | undefined) => Promise<{ userId: string; canSeePresence: boolean } | null>;
  resolveBranchStaff: (token: string | null | undefined) => Promise<BranchStaff | null>;
  touchLastSeen: (userId: string, at: Date) => Promise<unknown>;
  now?: () => number;
  db?: Db;
  log?: Pick<Console, 'warn' | 'error'>;
};

const BRANCH_JOINS = {
  join_delivery_rooms: { prefix: DELIVERY_ROOM_PREFIX, permission: DELIVERY_PERMISSIONS.VIEW },
  join_checkin_rooms: { prefix: CHECKIN_ROOM_PREFIX, permission: CHECKIN_PERMISSIONS.VIEW_LOG }
} as const;

export function createRealtimeHandlers(deps: HandlerDeps) {
  const { broadcaster, db } = deps;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? console;

  /** The online list, to whoever may see it. */
  async function announcePresence(): Promise<void> {
    const list = presenceSnapshot(await signedInConnections(db), now());
    await broadcaster.emit([PRESENCE_VIEWERS_ROOM], 'presence_update', [list]);
  }

  async function connect(connectionId: string, userAgent: unknown): Promise<void> {
    await addConnection(connectionId, deviceFromUserAgent(userAgent), db);
  }

  async function disconnect(connectionId: string): Promise<void> {
    const gone = await removeConnection(connectionId, db);
    if (!gone?.userId) return;
    if (await otherTabsOf(gone.userId, connectionId, db) === 0) await deps.touchLastSeen(gone.userId, gone.lastActiveAt).catch(() => {});
    await announcePresence();
  }

  async function reply(connectionId: string, frame: ClientFrame, data: unknown): Promise<void> {
    if (frame.id !== undefined) await broadcaster.sendTo(connectionId, ackFrame(frame.id, data));
  }

  async function message(connectionId: string, frame: ClientFrame): Promise<void> {
    const payload = (frame.payload && typeof frame.payload === 'object' ? frame.payload : {}) as { token?: string | null };
    try {
      switch (frame.action) {
        case 'ping':
          return await broadcaster.sendTo(connectionId, eventFrame('pong', []));

        case 'presence_hello': {
          const before = await getConnection(connectionId, db);
          if (!before) return await reply(connectionId, frame, { ok: false });
          const who = await deps.resolveStaff(payload.token);
          await leaveRoom(connectionId, PRESENCE_VIEWERS_ROOM, db);
          if (!who) {
            await setUser(connectionId, '', db, new Date(now()));
            await reply(connectionId, frame, { ok: false });
            if (before.userId) await announcePresence();
            return;
          }
          await setUser(connectionId, who.userId, db, new Date(now()));
          if (who.canSeePresence) await joinRoom(connectionId, PRESENCE_VIEWERS_ROOM, db);
          await deps.touchLastSeen(who.userId, new Date(now())).catch(() => {});
          await announcePresence();
          return await reply(connectionId, frame, { ok: true });
        }

        case 'presence_active': {
          const previous = await touch(connectionId, db, new Date(now()));
          if (!previous) return;
          const quietFor = now() - previous.getTime();
          const row = await getConnection(connectionId, db);
          if (row?.userId && quietFor >= SAVE_EVERY_MS) await deps.touchLastSeen(row.userId, new Date(now())).catch(() => {});
          // The list changes only when someone comes back from idle; a tab already active changes nothing visible.
          if (row?.userId && quietFor >= IDLE_AFTER_MS) await announcePresence();
          return;
        }

        case 'join_delivery_rooms':
        case 'join_checkin_rooms': {
          const { prefix, permission } = BRANCH_JOINS[frame.action];
          const staff = await deps.resolveBranchStaff(payload.token);
          if (!staff?.permissions.includes(permission)) {
            await replaceRoomsWithPrefix(connectionId, prefix, [], db);
            return await reply(connectionId, frame, { ok: false });
          }
          const locations = staff.assignedLocations || [];
          const rooms = (locations.includes('*') ? ['*'] : [...locations]).map((l) => `${prefix}${l}`);
          const joined = await replaceRoomsWithPrefix(connectionId, prefix, rooms, db);
          return await reply(connectionId, frame, { ok: joined });
        }
      }
    } catch (err) {
      log.error(`[realtime] ${frame.action} failed:`, (err as Error)?.message || err);
      await reply(connectionId, frame, { ok: false }).catch(() => {});
    }
  }

  return { connect, disconnect, message, announcePresence };
}
export type RealtimeHandlers = ReturnType<typeof createRealtimeHandlers>;
