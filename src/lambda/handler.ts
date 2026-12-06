/**
 * The server on Lambda (src/lambda/README.md): the same Express app as Render,
 * behind API Gateway (HTTP API, payload 2.0), reached through Render's forwarder
 * or, once the front door is on, CloudFront (src/lambda/caller.ts).
 *
 * Cold start: the app's settings come from Secrets Manager (`APP_SECRET_ARN`, a
 * JSON object) into process.env, RUNTIME=lambda, then server.ts is imported (it
 * connects MongoDB and starts nothing else in Lambda mode). Each request: the
 * caller's secret is checked, the event runs through Express, and the socket
 * emits / cache busts it queued are sent to Render before the answer goes back.
 */
import { callerOf } from './caller.ts';
import { flushRelay } from './relay.ts';
import { settlePending } from '../services/pendingWork.ts';
import { loadAppSecret } from './secrets.ts';
import { MAX_ANSWER_BYTES, answerSize, capAnswerSize, jsonResult, runHttpApiEvent } from './httpApi.ts';
import { offloadLargeAnswer } from '../services/largeAnswers.ts';
import type { HttpApiEvent, HttpApiResult, NodeApp } from './httpApi.ts';

type LambdaContext = { callbackWaitsForEmptyEventLoop?: boolean; awsRequestId?: string };
type Log = Pick<Console, 'log' | 'warn' | 'error'>;

export { isKeptEnv, applySecretEnv, loadAppSecret } from './secrets.ts';

/** server.ts in Lambda mode: the app, and a promise that it's connected to MongoDB. */
export async function loadServer(): Promise<{ app: NodeApp; ready: () => Promise<unknown> }> {
  process.env.RUNTIME = 'lambda';
  const server = await import('../../server.ts');
  return { app: server.app as unknown as NodeApp, ready: server.databaseReady };
}

type HandlerParts = {
  loadSecrets?: () => Promise<void>;
  loadApp?: () => Promise<{ app: NodeApp; ready: () => Promise<unknown> }>;
  flush?: () => Promise<void>;
  /** Moves an answer over Lambda's 6 MB into S3 (src/services/largeAnswers.ts); null = couldn't. */
  offload?: (result: HttpApiResult, log: Log) => Promise<HttpApiResult | null>;
  log?: Log;
};

export function createHandler({ loadSecrets = () => loadAppSecret(), loadApp = loadServer, flush = flushRelay, offload = (result, l) => offloadLargeAnswer(result, {}, l), log = console }: HandlerParts = {}) {
  let secrets: Promise<void> | null = null;
  let server: Promise<{ app: NodeApp; ready: () => Promise<unknown> }> | null = null;

  return async function handler(event: HttpApiEvent, context: LambdaContext = {}): Promise<HttpApiResult> {
    context.callbackWaitsForEmptyEventLoop = false;
    const what = `${event.requestContext?.http?.method} ${event.rawPath}`;
    try {
      await (secrets ??= loadSecrets().catch((err) => { secrets = null; throw err; }));
    } catch (err) {
      log.error('[lambda] could not load the app secret:', err);
      return jsonResult(503, { error: 'The server is starting — please try again.' });
    }

    // Only Render's forwarder (x-forward-secret) or CloudFront (x-origin-verify) knows a secret; API Gateway's own URL answers nothing else.
    const via = callerOf(event.headers, process.env);
    if (!via) return jsonResult(403, { error: 'Forbidden' });

    let app: NodeApp;
    try {
      const loaded = await (server ??= loadApp());
      await loaded.ready();
      app = loaded.app;
    } catch (err) {
      log.error(`[lambda] not ready for ${what}:`, err);
      return jsonResult(503, { error: 'The server is busy — please try again.' });
    }

    try {
      const answer = await runHttpApiEvent(app, event, via);
      // Over 6 MB: the answer goes to S3 and Render's forwarder fetches it (or a 502 when that isn't possible).
      if (answerSize(answer) > MAX_ANSWER_BYTES) {
        const moved = await offload(answer, log);
        if (moved) return moved;
      }
      return capAnswerSize(answer, log, what);
    } catch (err) {
      log.error(`[lambda] ${what} failed:`, err);
      return jsonResult(500, { error: 'Something went wrong on the server.' });
    } finally {
      // A frozen Lambda would stop emails, pushes and the like half-done: let them finish, then send the live updates they made.
      await settlePending(10_000, log as Pick<Console, 'warn'>);
      await flush();
    }
  };
}

export const handler = createHandler();
