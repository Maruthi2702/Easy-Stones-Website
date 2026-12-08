/**
 * The realtime Lambda: API Gateway's WebSocket API calls it for `$connect`, `$disconnect` and every
 * message (`$default`; the browser sends `{ action, id?, payload? }`, src/realtime/protocol.ts).
 *
 * It never loads server.ts: it needs the app's settings (the JWT secret, the database), the staff
 * lookups and Postgres, nothing else, so a connection storm after a deploy costs small cold starts.
 * Answers go back through the connection API at the address the event itself carries.
 */
import { loadAppSecret } from './secrets.ts';
import { createRealtimeHandlers } from '../realtime/handlers.ts';
import type { RealtimeHandlers } from '../realtime/handlers.ts';
import { createBroadcaster } from '../realtime/broadcaster.ts';
import { createApiGatewayPoster } from '../realtime/apiGatewayPoster.ts';
import { parseClientFrame } from '../realtime/protocol.ts';
import { resolveSocketStaff } from '../realtime/socketStaff.ts';
import { resolveSocketToken } from '../services/staffIdentity.ts';
import * as staffData from '../db/staff/index.ts';
import { postgresOnlyProblems } from './boot.ts';
import { createRelay } from './relay.ts';
import type { RelayMessage } from './relay.ts';
import { deliverLiveUpdates, isLiveUpdateEvent } from './liveUpdates.ts';
import type { LiveUpdateEvent } from './liveUpdates.ts';
import type { WebSocketMessage } from '../realtime/realtimeIo.ts';

export type WsEvent = {
  requestContext: { routeKey: string; connectionId: string; domainName: string; stage: string };
  headers?: Record<string, string | undefined>;
  body?: string | null;
};
type Log = Pick<Console, 'log' | 'warn' | 'error'>;
type Parts = {
  loadSecrets?: () => Promise<void>;
  handlersFor?: (endpoint: string) => RealtimeHandlers;
  /** Live updates an API function handed over (src/lambda/liveUpdates.ts): to Render, and to the WebSocket connections. */
  sendToRender?: (messages: RelayMessage[], from: string) => Promise<void>;
  deliverWsFor?: (endpoint: string) => (messages: WebSocketMessage[]) => Promise<void>;
  log?: Log;
};

const realSendToRender = (messages: RelayMessage[], from: string) => createRelay({ from: () => from }).send(messages);

function realDeliverWsFor(endpoint: string) {
  const broadcaster = createBroadcaster({ post: createApiGatewayPoster({ endpoint }) });
  return async (messages: WebSocketMessage[]) => { await Promise.all(messages.map((m) => broadcaster.emit(m.rooms, m.event, m.args))); };
}

const ok = { statusCode: 200 };

function realHandlersFor(endpoint: string): RealtimeHandlers {
  const broadcaster = createBroadcaster({ post: createApiGatewayPoster({ endpoint }) });
  return createRealtimeHandlers({
    broadcaster,
    resolveStaff: (token) => resolveSocketStaff(token),
    resolveBranchStaff: (token) => resolveSocketToken(token, process.env.JWT_SECRET!),
    touchLastSeen: (userId, at) => staffData.touchLastSeen(userId, at)
  });
}

export function createRealtimeLambda({
  loadSecrets = () => loadAppSecret(), handlersFor = realHandlersFor, sendToRender = realSendToRender, deliverWsFor = realDeliverWsFor, log = console
}: Parts = {}) {
  let secrets: Promise<void> | null = null;
  const cache = new Map<string, RealtimeHandlers>();
  const deliverers = new Map<string, (messages: WebSocketMessage[]) => Promise<void>>();

  return async function handler(event: WsEvent | LiveUpdateEvent): Promise<{ statusCode: number }> {
    await (secrets ??= loadSecrets().then(() => {
      for (const problem of postgresOnlyProblems(process.env)) log.error(`[realtime] ${problem}`);
    }).catch((err) => { secrets = null; throw err; }));

    // Not a WebSocket event: an API function's live updates, sent after it answered.
    if (isLiveUpdateEvent(event)) {
      const { endpoint } = event.liveUpdates;
      let deliverWs = deliverers.get(endpoint);
      if (!deliverWs) deliverers.set(endpoint, deliverWs = deliverWsFor(endpoint));
      await deliverLiveUpdates(event.liveUpdates, { sendToRender, deliverWs: (_e, messages) => deliverWs!(messages), log });
      return ok;
    }

    const { routeKey, connectionId, domainName, stage } = event.requestContext;
    const endpoint = `https://${domainName}/${stage}`;
    let handlers = cache.get(endpoint);
    if (!handlers) cache.set(endpoint, handlers = handlersFor(endpoint));

    try {
      if (routeKey === '$connect') {
        const h = event.headers ?? {};
        await handlers.connect(connectionId, h['User-Agent'] ?? h['user-agent']);
      } else if (routeKey === '$disconnect') {
        await handlers.disconnect(connectionId);
      } else {
        const frame = parseClientFrame(event.body);
        if (frame) await handlers.message(connectionId, frame);
      }
    } catch (err) {
      // A failed message must not become an API Gateway error the browser sees as a dropped socket.
      log.error(`[realtime] ${routeKey} failed:`, (err as Error)?.message || err);
      if (routeKey === '$connect') return { statusCode: 500 };
    }
    return ok;
  };
}

export const handler = createRealtimeLambda();
