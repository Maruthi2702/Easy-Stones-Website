/**
 * Live updates sent after the answer instead of before it.
 *
 * A Lambda freezes once it answers, so everything a request queued — Render's Socket.IO emits and cache
 * busts (src/lambda/relay.ts) and the WebSocket API updates (src/realtime/realtimeIo.ts) — used to be sent
 * before the answer went back: one POST to Render and, for an update to everyone, a POST per open tab
 * (about 200, 25 at a time). The person who saved waited for all of it.
 *
 * With `LIVE_UPDATES_FUNCTION` set (the realtime function's name; aws-infra grants the API functions the
 * right to invoke it), the API function hands the whole batch to that function in ONE asynchronous invoke
 * and answers; the realtime function sends it (`deliverLiveUpdates`, src/lambda/realtime.ts). AWS keeps an
 * asynchronous invoke and retries it if the realtime function is busy, so a burst delays updates rather than
 * losing them. If the invoke itself fails, or the batch is too big for one, it is sent here as before.
 *
 * Only a batch that holds WebSocket updates is handed off: one POST to Render alone costs about what the
 * invoke does, so a Socket.IO-only batch (REALTIME_MODE=socketio) is still sent here.
 */
import type { RelayMessage } from './relay.ts';
import type { WebSocketMessage } from '../realtime/realtimeIo.ts';

/** What the realtime function receives: `{ liveUpdates: LiveUpdateBatch }`. */
export type LiveUpdateBatch = {
  /** Who sent it, for Render's log: `lambda:<module>`. */
  from: string;
  /** The WebSocket API's connection address (REALTIME_WS_ENDPOINT of the sender). */
  endpoint: string;
  relay: RelayMessage[];
  ws: WebSocketMessage[];
};
export type LiveUpdateEvent = { liveUpdates: LiveUpdateBatch };

/** An asynchronous invoke takes up to 256 KB; a little under it, for the envelope. */
export const LIVE_UPDATES_MAX_BYTES = 240_000;

export type Invoke = (functionName: string, payload: string) => Promise<void>;
type Log = Pick<Console, 'warn' | 'error'>;

let lambdaClient: Promise<{ send: (command: unknown) => Promise<unknown> }> | null = null;
let InvokeCommandClass: (new (input: Record<string, unknown>) => unknown) | null = null;

/** An "Event" (asynchronous) invoke through the AWS SDK; one client per instance, kept warm. */
export const invokeAsync: Invoke = async (functionName, payload) => {
  lambdaClient ??= import('@aws-sdk/client-lambda').then((m) => {
    InvokeCommandClass = m.InvokeCommand as unknown as typeof InvokeCommandClass;
    return new m.LambdaClient({}) as unknown as { send: (command: unknown) => Promise<unknown> };
  }).catch((err) => { lambdaClient = null; throw err; });
  const client = await lambdaClient;
  await client.send(new InvokeCommandClass!({ FunctionName: functionName, InvocationType: 'Event', Payload: Buffer.from(payload) }));
};

export function isLiveUpdateEvent(event: unknown): event is LiveUpdateEvent {
  const batch = (event as LiveUpdateEvent | null)?.liveUpdates;
  return !!batch && typeof batch === 'object' && Array.isArray(batch.relay) && Array.isArray(batch.ws) && typeof batch.endpoint === 'string';
}

/**
 * Hands the batch to the realtime function. True = it's on its way (nothing more to send here);
 * false = send it here (not set up, nothing for the WebSocket API, too big, or the invoke failed).
 */
export async function handOffLiveUpdates(
  { relay, ws }: { relay: RelayMessage[]; ws: WebSocketMessage[] },
  {
    env = process.env, invoke = invokeAsync, log = console
  }: { env?: NodeJS.ProcessEnv; invoke?: Invoke; log?: Log } = {}
): Promise<boolean> {
  const functionName = String(env.LIVE_UPDATES_FUNCTION ?? '').trim();
  const endpoint = String(env.REALTIME_WS_ENDPOINT ?? '').trim();
  if (!functionName || !endpoint || !ws.length) return false;
  const payload = JSON.stringify({ liveUpdates: { from: `lambda:${env.MODULE || 'api'}`, endpoint, relay, ws } } satisfies LiveUpdateEvent);
  if (Buffer.byteLength(payload) > LIVE_UPDATES_MAX_BYTES) return false;
  try {
    await invoke(functionName, payload);
    return true;
  } catch (err) {
    log.warn(`[live-updates] could not hand ${ws.length + relay.length} update(s) to ${functionName}, sending them here:`, (err as Error)?.message || err);
    return false;
  }
}

/** The realtime function's side: send the batch to Render and to the WebSocket connections. Never throws (no retry doubles it). */
export async function deliverLiveUpdates(
  batch: LiveUpdateBatch,
  { sendToRender, deliverWs, log = console }: { sendToRender: (messages: RelayMessage[], from: string) => Promise<void>; deliverWs: (endpoint: string, messages: WebSocketMessage[]) => Promise<void>; log?: Log }
): Promise<void> {
  await Promise.all([
    batch.relay.length ? sendToRender(batch.relay, batch.from).catch((err) => log.error('[live-updates] Render not reached:', (err as Error)?.message || err)) : null,
    batch.ws.length ? deliverWs(batch.endpoint, batch.ws).catch((err) => log.error('[live-updates] WebSocket updates failed:', (err as Error)?.message || err)) : null
  ]);
}
