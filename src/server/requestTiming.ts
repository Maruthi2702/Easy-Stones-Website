/**
 * Where one API request's time goes: the database (how long, how many queries, how many new
 * connections it had to open) and the whole of it. Sent back as a `Server-Timing` header, which the
 * browser's Network tab shows under Timing, and on Lambda logged as one JSON line per request
 * (src/lambda/handler.ts), so CloudWatch Logs Insights can answer "which routes are slow, and why".
 *
 *   timeRequest(fn)        runs fn with a fresh timing record (the Lambda handler, around the whole event)
 *   requestTimingMiddleware  the same for a request Express serves; reuses the handler's record if there is one
 *   noteQuery(ms)          the Postgres pool calls this for every query it ran (src/db/client.ts)
 *   noteConnect()          ...and this for every new connection it opened
 *   currentTiming()        the record of the request this code is running for, or undefined
 *
 * The record follows the request through every await (AsyncLocalStorage), so concurrent requests on
 * Render each keep their own. Nothing here reads or stores what the request carried.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import type { ServerResponse } from 'node:http';

export type RequestTiming = {
  /** performance.now() when the request started. */
  startedAt: number;
  /** Time spent waiting on Postgres queries (overlapping queries count once each). */
  dbMs: number;
  queries: number;
  /** New Postgres connections opened for this request (TLS + sign-in): 0 when the pool had one ready. */
  connects: number;
  /** Per-request memo for anything read once per request (the cache versions, src/services/versionedCache.ts). */
  memo: Map<string, unknown>;
};

const store = new AsyncLocalStorage<RequestTiming>();

export const newTiming = (now = performance.now()): RequestTiming => ({ startedAt: now, dbMs: 0, queries: 0, connects: 0, memo: new Map() });

export const currentTiming = (): RequestTiming | undefined => store.getStore();

/** Runs `fn` with its own timing record and returns both. */
export function timeRequest<T>(fn: () => T, timing: RequestTiming = newTiming()): { timing: RequestTiming; result: T } {
  return { timing, result: store.run(timing, fn) };
}

export function noteQuery(ms: number, timing: RequestTiming | undefined = store.getStore()): void {
  if (!timing) return;
  timing.dbMs += ms;
  timing.queries += 1;
}

export function noteConnect(timing: RequestTiming | undefined = store.getStore()): void {
  if (timing) timing.connects += 1;
}

const round = (ms: number) => Math.round(ms * 10) / 10;

/** `db;dur=12.3;desc="4 queries, 1 new connection", app;dur=40.1` */
export function serverTimingHeader(timing: RequestTiming, now = performance.now()): string {
  const conn = timing.connects ? `, ${timing.connects} new connection${timing.connects === 1 ? '' : 's'}` : '';
  return `db;dur=${round(timing.dbMs)};desc="${timing.queries} quer${timing.queries === 1 ? 'y' : 'ies'}${conn}", app;dur=${round(now - timing.startedAt)}`;
}

/** Calls `beforeHeaders` once, just before the status line and headers are written. */
function onHeaders(res: ServerResponse, beforeHeaders: () => void): void {
  const writeHead = res.writeHead;
  let done = false;
  res.writeHead = function patched(this: ServerResponse, ...args: Parameters<ServerResponse['writeHead']>) {
    if (!done) {
      done = true;
      try { beforeHeaders(); } catch { /* a header problem never stops the answer */ }
    }
    return writeHead.apply(this, args);
  } as ServerResponse['writeHead'];
}

/**
 * Express middleware: gives the request a timing record (or joins the one the Lambda handler made)
 * and adds `Server-Timing` to its answer. Mount it once, early, for `/api`.
 */
export function requestTimingMiddleware(req: Request, res: Response, next: NextFunction): void {
  const existing = store.getStore();
  const timing = existing ?? newTiming();
  onHeaders(res, () => { if (!res.headersSent) res.setHeader('Server-Timing', serverTimingHeader(timing)); });
  if (existing) return next();
  store.run(timing, next);
}
