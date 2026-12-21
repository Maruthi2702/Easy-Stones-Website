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
import { mongoWanted } from './boot.ts';
import { pingPostgres } from '../db/appDb.ts';
import { MAX_ANSWER_BYTES, answerSize, capAnswerSize, jsonResult, runHttpApiEvent } from './httpApi.ts';
import { offloadLargeAnswer } from '../services/largeAnswers.ts';
import type { HttpApiEvent, HttpApiResult, NodeApp } from './httpApi.ts';
import { newTiming, timeRequest } from '../server/requestTiming.ts';
import type { RequestTiming } from '../server/requestTiming.ts';

type LambdaContext = { callbackWaitsForEmptyEventLoop?: boolean; awsRequestId?: string };
type Log = Pick<Console, 'log' | 'warn' | 'error'>;

export { isKeptEnv, applySecretEnv, loadAppSecret } from './secrets.ts';

/**
 * Opens the Postgres connection (the IAM token, TLS, the first query) now, for a Postgres-only function. Cold start used to do it
 * after server.ts had finished loading — two steps of about 1.5–2 s each, one after the other; started here it runs while server.ts
 * loads (2026-12-11). The pool is the app's one shared connection (appDb), so the readiness check that follows finds it open.
 * Never throws: a failure here is met again, and reported, by that check.
 */
export function startDatabaseEarly(env: NodeJS.ProcessEnv = process.env, ping: () => Promise<void> = pingPostgres): Promise<void> | null {
  if (mongoWanted(env) || !String(env.DATABASE_URL ?? '').trim()) return null;
  return ping().catch(() => { /* databaseReady() tries again and says why */ });
}

/** server.ts in Lambda mode: the app, and a promise that it's connected to MongoDB. */
export async function loadServer(
  { importApp = () => import('../../server.ts') as Promise<{ app: unknown; databaseReady: () => Promise<unknown> }>, early = startDatabaseEarly }:
    { importApp?: () => Promise<{ app: unknown; databaseReady: () => Promise<unknown> }>; early?: () => Promise<void> | null } = {}
): Promise<{ app: NodeApp; ready: () => Promise<unknown> }> {
  process.env.RUNTIME = 'lambda';
  early();
  const server = await importApp();
  return { app: server.app as unknown as NodeApp, ready: server.databaseReady };
}

type HandlerParts = {
  /** ms since the process started (performance.now), for the cold-start line; a test passes its own. */
  now?: () => number;
  loadSecrets?: () => Promise<void>;
  loadApp?: () => Promise<{ app: NodeApp; ready: () => Promise<unknown> }>;
  flush?: () => Promise<void>;
  /** Moves an answer over Lambda's 6 MB into S3 (src/services/largeAnswers.ts); null = couldn't. */
  offload?: (result: HttpApiResult, log: Log) => Promise<HttpApiResult | null>;
  log?: Log;
};

/** A path with its ids taken out, so the log can be grouped by route: /api/customers/:id/visits. */
export function routeShape(path: string): string {
  return path.split('/').map((part) => (
    /^[0-9a-f]{24}$/i.test(part) || /^\d+$/.test(part) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(part) ? ':id' : part
  )).join('/');
}

const ms = (n: number) => Math.round(n);

/**
 * One JSON line per request, for CloudWatch Logs Insights (`filter t = "req" | stats avg(ms), pct(ms, 95) by route`):
 * where the time went — waiting for the instance to be ready, the app (of it, the database), the work the
 * request left running, and sending its live updates.
 */
export function requestLogLine(parts: {
  method: string; path: string; status: number; cold: boolean; module: string;
  readyMs: number; appMs: number; settleMs: number; flushMs: number; totalMs: number; timing: RequestTiming;
}): string {
  const { method, path, status, cold, module, readyMs, appMs, settleMs, flushMs, totalMs, timing } = parts;
  return JSON.stringify({
    t: 'req', module, method, route: routeShape(path), status, cold,
    ms: ms(totalMs), ready: ms(readyMs), app: ms(appMs), db: ms(timing.dbMs), q: timing.queries, conn: timing.connects,
    settle: ms(settleMs), flush: ms(flushMs)
  });
}

/**
 * One JSON line per cold start, for CloudWatch Logs Insights (`filter t = "init" | stats avg(total), pct(total, 95), avg(secret), avg(app), avg(db) by module`):
 * `load` is the bundle's own load before this file's code ran, then the three steps of the warm-up. Lambda's REPORT
 * `Init Duration` is about `total` (it also counts starting Node itself).
 */
export function initLogLine(parts: { module: string; ok: boolean; loadMs: number; secretMs: number; appMs: number; dbMs: number; totalMs: number }): string {
  const { module, ok, loadMs, secretMs, appMs, dbMs, totalMs } = parts;
  return JSON.stringify({ t: 'init', module, ok, load: ms(loadMs), secret: ms(secretMs), app: ms(appMs), db: ms(dbMs), total: ms(totalMs) });
}

export function createHandler({ now = () => performance.now(), loadSecrets = () => loadAppSecret(), loadApp = loadServer, flush = flushRelay, offload = (result, l) => offloadLargeAnswer(result, {}, l), log = console }: HandlerParts = {}) {
  let secrets: Promise<void> | null = null;
  let server: Promise<{ app: NodeApp; ready: () => Promise<unknown> }> | null = null;

  /**
   * Everything the first request needs, started ahead of it: the secret, then the app and its
   * database check. Each part is the same promise the request would wait for, so doing it early
   * costs nothing and a request that arrives meanwhile shares the work. Never rejects: a failed
   * part is tried again by the request itself.
   */
  async function warm(): Promise<void> {
    const began = now();
    const marks = { secret: began, app: began, db: began };
    let ok = false;
    try {
      await (secrets ??= loadSecrets().catch((err) => { secrets = null; throw err; }));
      marks.secret = marks.app = marks.db = now();
      const loaded = await (server ??= loadAppOnce());
      marks.app = marks.db = now();
      await loaded.ready();
      marks.db = now();
      ok = true;
    } catch (err) {
      log.error('[lambda] warm-up failed (the first request will try again):', err);
    }
    log.log(initLogLine({
      module: process.env.MODULE ?? '', ok, loadMs: began, secretMs: marks.secret - began, appMs: marks.app - marks.secret,
      dbMs: marks.db - marks.app, totalMs: now()
    }));
  }

  /** Loads the app once; a failure is forgotten, so the next request tries again instead of every one answering the same 503 until the instance is replaced. */
  function loadAppOnce() {
    return loadApp().catch((err) => { server = null; throw err; });
  }

  let served = 0;

  const handler = async function handler(event: HttpApiEvent, context: LambdaContext = {}): Promise<HttpApiResult> {
    context.callbackWaitsForEmptyEventLoop = false;
    const what = `${event.requestContext?.http?.method} ${event.rawPath}`;
    const startedAt = performance.now();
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
      const loaded = await (server ??= loadAppOnce());
      await loaded.ready();
      app = loaded.app;
    } catch (err) {
      log.error(`[lambda] not ready for ${what}:`, err);
      return jsonResult(503, { error: 'The server is busy — please try again.' });
    }

    const cold = served++ === 0;
    const readyMs = performance.now() - startedAt;
    const timing = newTiming();
    let status = 500;
    let appMs = 0;
    try {
      const answer = await timeRequest(() => runHttpApiEvent(app, event, via), timing).result;
      appMs = performance.now() - timing.startedAt;
      status = answer.statusCode;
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
      const settleAt = performance.now();
      await settlePending(10_000, log as Pick<Console, 'warn'>);
      const flushAt = performance.now();
      await flush();
      const endAt = performance.now();
      log.log(requestLogLine({
        method: event.requestContext?.http?.method ?? '', path: event.rawPath ?? '', status, cold, module: process.env.MODULE ?? '',
        readyMs, appMs: appMs || settleAt - timing.startedAt, settleMs: flushAt - settleAt, flushMs: endAt - flushAt, totalMs: endAt - startedAt, timing
      }));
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
