/**
 * The WebSocket wire format, shared by the browser (src/api/socket.ts) and the realtime function
 * (src/lambda/realtime.ts). It carries what the app used from Socket.IO and nothing more: named
 * events with arguments, and acknowledgements for the few messages that wait for an answer.
 *
 *   browser → server   { action, id?, payload? }           (API Gateway routes on `action`)
 *   server → browser   { event, args }                      a pushed event
 *                      { ack, data }                        the answer to the message that sent `id`
 */
export const PRESENCE_VIEWERS_ROOM = 'presence-viewers';
export const DELIVERY_ROOM_PREFIX = 'delivery-location:';
export const CHECKIN_ROOM_PREFIX = 'checkin-location:';

/** The messages the server answers; anything else is ignored. */
export const ACTIONS = ['presence_hello', 'presence_active', 'join_delivery_rooms', 'join_checkin_rooms', 'ping'] as const;
export type Action = (typeof ACTIONS)[number];

export type ClientFrame = { action: Action; id?: number; payload?: unknown };
export type ServerFrame = { event: string; args: unknown[] } | { ack: number; data: unknown };

/** API Gateway takes frames up to 32 KB (messages up to 128 KB). */
export const MAX_FRAME_BYTES = 32 * 1024;

export const isAction = (v: unknown): v is Action => typeof v === 'string' && (ACTIONS as readonly string[]).includes(v);

/** A frame from the browser, or null when it is not one this server answers. */
export function parseClientFrame(text: unknown): ClientFrame | null {
  if (typeof text !== 'string' || text.length > MAX_FRAME_BYTES) return null;
  try {
    const f: unknown = JSON.parse(text);
    if (!f || typeof f !== 'object' || Array.isArray(f)) return null;
    const { action, id, payload } = f as Record<string, unknown>;
    if (!isAction(action)) return null;
    if (id !== undefined && !(Number.isSafeInteger(id) && (id as number) >= 0)) return null;
    return { action, ...(id !== undefined ? { id: id as number } : {}), ...(payload !== undefined ? { payload } : {}) };
  } catch { return null; }
}

export const eventFrame = (event: string, args: unknown[]): string => JSON.stringify({ event, args } satisfies ServerFrame);
export const ackFrame = (ack: number, data: unknown): string => JSON.stringify({ ack, data } satisfies ServerFrame);
