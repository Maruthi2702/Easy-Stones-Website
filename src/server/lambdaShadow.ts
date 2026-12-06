/**
 * Shadow-compare: before a module moves, mirror a share of its reads to the Lambda and say,
 * in the log, where the two answers differ (LAMBDA_SHADOW). The person is always answered by
 * Render and never waits for, or sees, the Lambda: the mirror starts after Render's answer is
 * finished, is capped to a few at a time, and any failure in it is only logged.
 *
 *   LAMBDA_SHADOW=/api/dashboard,/api/customers/dropdown   reads under these prefixes are mirrored
 *   LAMBDA_SHADOW_SAMPLE=0.1                               the share mirrored (default 10%)
 *
 * Mounted after compression (so Render's body is the plain one) and after the forwarder (so a
 * request that already goes to Lambda is not mirrored again). GET only: a write is never
 * repeated. Like pg-compare for the database move, a clean run over a day or two is the
 * evidence to add the prefix to LAMBDA_ROUTES.
 */
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { appendForwardedFor, outgoingHeaders } from './lambdaForward.ts';

/** Fields that legitimately differ between two answers to the same read. */
export const DEFAULT_IGNORED = ['timestamp', 'generatedAt', 'now', 'serverTime', 'commit', 'runtime', 'requestId', 'elapsedMs', 'durationMs', 'dbHost', 'postgresPing', 'dbPing', 'dbStatus'];

export type Answer = { status: number; contentType: string; body: Buffer };

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

export function parseShadow(spec: string | null | undefined): string[] {
  return String(spec ?? '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter((s) => s.startsWith('/'));
}

const without = (value: unknown, ignore: ReadonlySet<string>): unknown => {
  if (Array.isArray(value)) return value.map((v) => without(v, ignore));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([k]) => !ignore.has(k)).map(([k, v]) => [k, without(v, ignore)]));
  }
  return value;
};

/** The first place two JSON values differ ('$.rows[3].name'), or null when they match. */
export function firstDifference(a: unknown, b: unknown, at = '$'): string | null {
  if (Object.is(a, b)) return null;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${at} (length ${a.length} vs ${b.length})`;
    for (let i = 0; i < a.length; i++) { const d = firstDifference(a[i], b[i], `${at}[${i}]`); if (d) return d; }
    return null;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    for (const k of keys) {
      if (!(k in (a as object))) return `${at}.${k} (missing on Render)`;
      if (!(k in (b as object))) return `${at}.${k} (missing on Lambda)`;
      const d = firstDifference((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`);
      if (d) return d;
    }
    return null;
  }
  return at;
}

/** null when the answers agree, else a short reason. */
export function compareAnswers(render: Answer, lambda: Answer, ignored: Iterable<string> = DEFAULT_IGNORED): string | null {
  if (render.status !== lambda.status) return `status ${render.status} vs ${lambda.status}`;
  const typeOf = (a: Answer) => a.contentType.split(';')[0].trim().toLowerCase();
  if (typeOf(render) !== typeOf(lambda)) return `content-type ${typeOf(render)} vs ${typeOf(lambda)}`;
  if (typeOf(render) === 'application/json') {
    const skip = new Set(ignored);
    let a: unknown; let b: unknown;
    try { a = JSON.parse(render.body.toString('utf8')); b = JSON.parse(lambda.body.toString('utf8')); } catch { return 'a JSON answer did not parse'; }
    const where = firstDifference(without(a, skip), without(b, skip));
    return where ? `body differs at ${where}` : null;
  }
  return render.body.equals(lambda.body) ? null : `body differs (${render.body.length} vs ${lambda.body.length} bytes)`;
}

export type ShadowStats = { compared: number; matched: number; mismatched: number; skipped: number; failed: number };

export type ShadowOptions = {
  apiUrl: string | null | undefined;
  secret: string | null | undefined;
  prefixes: string[] | string | null | undefined;
  /** 0–1, the share of matching reads mirrored. */
  sample?: number;
  ignored?: string[];
  maxInFlight?: number;
  maxBodyBytes?: number;
  timeoutMs?: number;
  random?: () => number;
  log?: { warn: (...a: unknown[]) => void; error: (...a: unknown[]) => void };
};

/** What the person has been sent so far: status, type and body (up to a limit), read as the answer is written. */
function capture(res: Response, maxBytes: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  let overflow = false;
  const take = (chunk: unknown, encoding?: unknown) => {
    if (chunk === undefined || chunk === null || typeof chunk === 'function') return;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8');
    size += buf.length;
    if (size > maxBytes) { overflow = true; chunks.length = 0; return; }
    if (!overflow) chunks.push(buf);
  };
  const write = res.write.bind(res) as (...a: unknown[]) => boolean;
  const end = res.end.bind(res) as (...a: unknown[]) => Response;
  (res as unknown as { write: unknown }).write = (chunk: unknown, ...rest: unknown[]) => { take(chunk, rest[0]); return write(chunk, ...rest); };
  (res as unknown as { end: unknown }).end = (chunk?: unknown, ...rest: unknown[]) => { take(chunk, rest[0]); return end(chunk, ...rest); };
  return { body: () => (overflow ? null : Buffer.concat(chunks)) };
}

export function createLambdaShadow(options: ShadowOptions): RequestHandler & { stats: () => ShadowStats } {
  const prefixes = Array.isArray(options.prefixes) ? options.prefixes : parseShadow(options.prefixes);
  const base = String(options.apiUrl ?? '').trim().replace(/\/+$/, '');
  const {
    sample = 0.1, ignored = DEFAULT_IGNORED, maxInFlight = 4, maxBodyBytes = 1_000_000, timeoutMs = 10_000, random = Math.random, log = console
  } = options;
  const stats: ShadowStats = { compared: 0, matched: 0, mismatched: 0, skipped: 0, failed: 0 };
  const off = !base || !prefixes.length || sample <= 0;
  const target = off ? null : new URL(base);
  const client = target?.protocol === 'https:' ? https : http;
  const agent = target ? new client.Agent({ keepAlive: true, maxSockets: maxInFlight }) : undefined;
  let inFlight = 0;

  const mirror = (req: Request, rendered: Answer, path: string, requestId: string) => {
    if (!target) return;
    inFlight++;
    const headers = outgoingHeaders(req.headers);
    headers['x-forward-secret'] = String(options.secret ?? '');
    headers['x-forwarded-for'] = appendForwardedFor(req.headers['x-forwarded-for'], req.socket.remoteAddress);
    if (req.headers.host !== undefined) headers['x-forwarded-host'] = req.headers.host;
    headers['x-forwarded-proto'] = req.protocol;
    headers['x-request-id'] = requestId;
    headers['x-shadow'] = '1';
    headers['accept-encoding'] = 'identity';
    delete headers['content-length'];
    let done = false;
    const finish = () => { if (!done) { done = true; inFlight--; } };
    const up = client.request({ protocol: target.protocol, hostname: target.hostname, port: target.port || undefined, method: 'GET', path: `${target.pathname.replace(/\/+$/, '')}${req.originalUrl}`, headers, agent }, (res) => {
      const chunks: Buffer[] = []; let size = 0; let big = false;
      res.on('data', (c: Buffer) => { size += c.length; if (size > maxBodyBytes) big = true; else chunks.push(c); });
      res.on('error', () => { stats.failed++; finish(); });
      res.on('end', () => {
        finish();
        if (big) { stats.skipped++; return; }
        let body = Buffer.concat(chunks);
        if (res.headers['content-encoding'] === 'gzip') { try { body = zlib.gunzipSync(body); } catch { stats.failed++; return; } }
        stats.compared++;
        const why = compareAnswers(rendered, { status: res.statusCode ?? 0, contentType: String(res.headers['content-type'] ?? ''), body }, ignored);
        if (why) { stats.mismatched++; log.warn(`[lambda-shadow] MISMATCH ${path} (${requestId}): ${why}`); } else stats.matched++;
      });
    });
    const timer = setTimeout(() => up.destroy(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs);
    timer.unref?.();
    up.on('error', (err) => { clearTimeout(timer); stats.failed++; finish(); log.error(`[lambda-shadow] ${path}: ${err.message}`); });
    up.on('close', () => clearTimeout(timer));
    up.end();
  };

  const middleware: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    if (off || req.method !== 'GET') return next();
    const path = req.originalUrl.split('?')[0];
    if (!prefixes.some((p) => under(path, p))) return next();
    if (inFlight >= maxInFlight) { stats.skipped++; return next(); }
    if (random() >= sample) return next();
    const requestId = (typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id']) || randomUUID();
    const seen = capture(res, maxBodyBytes);
    res.once('finish', () => {
      const body = seen.body();
      if (!body) { stats.skipped++; return; }
      // Render's own answer may be compressed by something after us; ours is read before it, so it is plain.
      mirror(req, { status: res.statusCode, contentType: String(res.getHeader('content-type') ?? ''), body }, path, requestId);
    });
    next();
  };
  return Object.assign(middleware, { stats: () => ({ ...stats }) });
}
