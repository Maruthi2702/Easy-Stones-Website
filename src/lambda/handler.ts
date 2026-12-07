/**
 * The server on Lambda (src/lambda/README.md): the same Express app as Render,
 * behind API Gateway (HTTP API, payload 2.0), reached through Render's forwarder
 * or, once the front door is on, CloudFront (src/lambda/caller.ts).
 *
 * Cold start: the app's settings come from Secrets Manager (`APP_SECRET_ARN`, a
 * JSON object) into process.env, RUNTIME=lambda, then server.ts is imported (it
 * starts nothing else in Lambda mode) and Postgres is pinged. All of that is
 * started when this file loads, in Lambda's init phase (the bottom of this file),
 * so a provisioned instance is already warm when a request arrives and an
 * on-demand one does it with the init phase's extra CPU. Each request: the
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

  /**
   * Everything the first request needs, started ahead of it: the secret, then the app and its
   * database check. Each part is the same promise the request would wait for, so doing it early
   * costs nothing and a request that arrives meanwhile shares the work. Never rejects: a failed
   * part is tried again by the request itself.
   */
  async function warm(): Promise<void> {
    try {
      await (secrets ??= loadSecrets().catch((err) => { secrets = null; throw err; }));
      const loaded = await (server ??= loadApp());
      await loaded.ready();
    } catch (err) {
      log.error('[lambda] warm-up failed (the first request will try again):', err);
    }
  }

  const handler = async function handler(event: HttpApiEvent, context: LambdaContext = {}): Promise<HttpApiResult> {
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
  return Object.assign(handler, { warm });
}

export const handler = createHandler();

/**
 * Lambda's init phase has 10 s; past that it is thrown away and started again inside the first
 * request. So the warm-up gets 8 s here, and whatever is still running carries on into the request.
 */
export const INIT_BUDGET_MS = 8000;

// Warm up while the function initialises (top-level await keeps the init phase open, which is what
// makes provisioned concurrency worth having). Only in a real Lambda: RUNTIME is the function's
// own setting, so a test importing this file for createHandler starts nothing.
if (process.env.RUNTIME === 'lambda') {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([handler.warm(), new Promise<void>((resolve) => { timer = setTimeout(resolve, INIT_BUDGET_MS); })]);
  clearTimeout(timer);
}
