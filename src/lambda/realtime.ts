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

export type WsEvent = {
  requestContext: { routeKey: string; connectionId: string; domainName: string; stage: string };
  headers?: Record<string, string | undefined>;
  body?: string | null;
};
type Log = Pick<Console, 'log' | 'warn' | 'error'>;
type Parts = {
  loadSecrets?: () => Promise<void>;
  handlersFor?: (endpoint: string) => RealtimeHandlers;
  log?: Log;
};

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

export function createRealtimeLambda({ loadSecrets = () => loadAppSecret(), handlersFor = realHandlersFor, log = console }: Parts = {}) {
  let secrets: Promise<void> | null = null;
  const cache = new Map<string, RealtimeHandlers>();

  return async function handler(event: WsEvent): Promise<{ statusCode: number }> {
    await (secrets ??= loadSecrets().then(() => {
      for (const problem of postgresOnlyProblems(process.env)) log.error(`[realtime] ${problem}`);
    }).catch((err) => { secrets = null; throw err; }));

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
