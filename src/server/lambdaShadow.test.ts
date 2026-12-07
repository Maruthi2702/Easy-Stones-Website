import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compareAnswers, createLambdaShadow, firstDifference, parseShadow } from './lambdaShadow.ts';

const json = (value: unknown) => ({ status: 200, contentType: 'application/json; charset=utf-8', body: Buffer.from(JSON.stringify(value)) });

describe('comparing two answers', () => {
  it('agrees on the same JSON, whatever its key order, and ignores fields that always differ', () => {
    expect(compareAnswers(json({ a: 1, b: [1, 2] }), json({ b: [1, 2], a: 1 }))).toBeNull();
    expect(compareAnswers(json({ a: 1, timestamp: 'x', nested: { commit: 'abc' } }), json({ a: 1, timestamp: 'y', nested: { commit: 'def' } }))).toBeNull();
  });
  it('says where JSON differs', () => {
    expect(compareAnswers(json({ rows: [{ name: 'a' }, { name: 'b' }] }), json({ rows: [{ name: 'a' }, { name: 'c' }] }))).toBe('body differs at $.rows[1].name');
    expect(compareAnswers(json({ rows: [1] }), json({ rows: [1, 2] }))).toBe('body differs at $.rows (length 1 vs 2)');
    expect(compareAnswers(json({ a: 1 }), json({ a: 1, b: 2 }))).toBe('body differs at $.b (missing on Render)');
  });
  it('catches a different status or type', () => {
    expect(compareAnswers(json({}), { ...json({}), status: 500 })).toBe('status 200 vs 500');
    expect(compareAnswers(json({}), { status: 200, contentType: 'text/html', body: Buffer.from('x') })).toBe('content-type application/json vs text/html');
  });
  it('compares other bodies byte for byte', () => {
    const text = (s: string) => ({ status: 200, contentType: 'text/csv', body: Buffer.from(s) });
    expect(compareAnswers(text('a,b'), text('a,b'))).toBeNull();
    expect(compareAnswers(text('a,b'), text('a,c'))).toMatch(/body differs/);
  });
  it('treats the order of an array as part of the answer', () => {
    expect(firstDifference([1, 2], [2, 1])).toBe('$[0]');
  });
});

describe('the shadow setting', () => {
  it('reads prefixes and drops anything that is not a path', () => {
    expect(parseShadow(' /api/dashboard/ , nope,/api/x')).toEqual(['/api/dashboard', '/api/x']);
    expect(parseShadow(undefined)).toEqual([]);
  });
});

// ── through real servers ────────────────────────────────────────────────────

const servers: http.Server[] = [];
const listen = (s: http.Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)));
afterEach(async () => { for (const s of servers.splice(0)) { s.closeAllConnections(); await new Promise<void>((r) => s.close(() => r())); } });

async function setup(lambdaAnswer: (req: http.IncomingMessage, res: http.ServerResponse) => void, opts: { sample?: number; prefixes?: string } = {}) {
  const lambdaSeen: http.IncomingHttpHeaders[] = [];
  const lambda = http.createServer((req, res) => { lambdaSeen.push(req.headers); lambdaAnswer(req, res); });
  servers.push(lambda);
  const lambdaPort = await listen(lambda);
  const warn = vi.fn();
  const shadow = createLambdaShadow({ apiUrl: `http://127.0.0.1:${lambdaPort}`, secret: 's3cret', prefixes: opts.prefixes ?? '/api/dashboard', sample: opts.sample ?? 1, log: { warn, error: vi.fn() } });
  const app = express();
  app.use(shadow);
  app.get('/api/dashboard/stats', (_req, res) => { res.json({ total: 3, timestamp: 'render-now' }); });
  app.get('/api/other', (_req, res) => { res.json({ total: 3 }); });
  app.post('/api/dashboard/stats', (_req, res) => { res.json({ ok: true }); });
  const render = http.createServer(app);
  servers.push(render);
  const base = `http://127.0.0.1:${await listen(render)}`;
  return { base, shadow, warn, lambdaSeen };
}
const settle = () => new Promise((r) => setTimeout(r, 80));

describe('the shadow middleware', () => {
  it('answers from Render untouched, mirrors the read, and counts a match', async () => {
    const t = await setup((_req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ timestamp: 'lambda-now', total: 3 })); });
    const r = await fetch(`${t.base}/api/dashboard/stats?x=1`, { headers: { cookie: 'a=b' } });
    expect(await r.json()).toEqual({ total: 3, timestamp: 'render-now' });
    await settle();
    expect(t.shadow.stats()).toMatchObject({ compared: 1, matched: 1, mismatched: 0 });
    expect(t.lambdaSeen[0]['x-forward-secret']).toBe('s3cret');
    expect(t.lambdaSeen[0]['x-shadow']).toBe('1');
    expect(t.lambdaSeen[0]['accept-encoding']).toBe('identity');
    expect(t.lambdaSeen[0].cookie).toBe('a=b');
  });

  it('logs a mismatch with where it differs', async () => {
    const t = await setup((_req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ total: 4 })); });
    await fetch(`${t.base}/api/dashboard/stats`);
    await settle();
    expect(t.shadow.stats().mismatched).toBe(1);
    expect(t.warn.mock.calls[0][0]).toMatch(/MISMATCH \/api\/dashboard\/stats .*body differs at \$\.total/);
  });

  it('never mirrors a write, another path, or when the sample says no', async () => {
    const t = await setup((_req, res) => { res.end('{}'); });
    await fetch(`${t.base}/api/dashboard/stats`, { method: 'POST' });
    await fetch(`${t.base}/api/other`);
    await settle();
    expect(t.lambdaSeen).toHaveLength(0);
    const none = await setup((_req, res) => { res.end('{}'); }, { sample: 0 });
    await fetch(`${none.base}/api/dashboard/stats`);
    await settle();
    expect(none.lambdaSeen).toHaveLength(0);
  });

  it('keeps answering when the Lambda is down or slow', async () => {
    const t = await setup((_req, res) => { res.destroy(); });
    const r = await fetch(`${t.base}/api/dashboard/stats`);
    expect(r.status).toBe(200);
    await settle();
    expect(t.shadow.stats().failed).toBe(1);
  });

  it('does nothing without a URL or prefixes', async () => {
    const off = createLambdaShadow({ apiUrl: '', secret: 'x', prefixes: '/api/dashboard' });
    const next = vi.fn();
    off({ method: 'GET', originalUrl: '/api/dashboard/stats', headers: {} } as never, {} as never, next);
    expect(next).toHaveBeenCalledOnce();
  });
});
