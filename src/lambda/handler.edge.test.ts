/** The function behind CloudFront (src/lambda/README.md, "Front door"): who the client is, what the app is told. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { createHandler } from './handler.ts';
import { viaOf } from '../server/requestVia.ts';
import type { HttpApiEvent, NodeApp } from './httpApi.ts';

const EDGE = 'edge-secret-for-tests';
const RENDER = 'render-secret-for-tests';
const quiet = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
const CLOUDFRONT_EDGE = '130.176.5.9';
const VIEWER = '203.0.113.77';

function event(headers: Record<string, string>, over: { sourceIp?: string } = {}): HttpApiEvent {
  return {
    version: '2.0',
    rawPath: '/api/test/who',
    rawQueryString: '',
    isBase64Encoded: false,
    headers,
    requestContext: { requestId: 'r1', http: { method: 'GET', path: '/api/test/who', protocol: 'HTTP/1.1', sourceIp: over.sourceIp ?? CLOUDFRONT_EDGE } }
  };
}

const viaEdge = (extra: Record<string, string> = {}) => event({ 'x-origin-verify': EDGE, 'x-forwarded-host': 'easystones.com', 'x-forwarded-proto': 'https', ...extra });

function app() {
  const a = express();
  a.set('trust proxy', 1); // as server.ts
  a.get('/api/test/who', (req, res) => {
    res.json({
      ip: req.ip, host: req.get('host'), secure: req.secure, via: viaOf(req) ?? null,
      forwardSecretSeen: req.get('x-forward-secret') ?? null, originVerifySeen: req.get('x-origin-verify') ?? null, xff: req.get('x-forwarded-for') ?? null
    });
  });
  return a as unknown as NodeApp;
}
const handler = createHandler({ loadSecrets: async () => {}, loadApp: async () => ({ app: app(), ready: async () => {} }), flush: async () => {}, log: quiet });
const who = async (e: HttpApiEvent) => { const r = await handler(e); return { status: r.statusCode, body: r.statusCode === 200 ? JSON.parse(r.body) : r.body }; };

beforeEach(() => { process.env.FORWARD_SECRET = RENDER; process.env.EDGE_SECRET = EDGE; });
afterEach(() => { delete process.env.FORWARD_SECRET; delete process.env.EDGE_SECRET; });

describe('a request through CloudFront', () => {
  it('is let in with the edge secret and refused without it or with Render’s secret in the edge’s header', async () => {
    expect((await who(viaEdge())).status).toBe(200);
    expect((await who(event({ 'x-forwarded-host': 'easystones.com' }))).status).toBe(403);
    expect((await who(event({ 'x-origin-verify': 'guess' }))).status).toBe(403);
    expect((await who(event({ 'x-origin-verify': RENDER }))).status).toBe(403);
  });

  it('is closed when the function has no edge secret, however the header looks', async () => {
    delete process.env.EDGE_SECRET;
    expect((await who(viaEdge())).status).toBe(403);
  });

  it('takes the client address CloudFront added last, never what the viewer put in front of it', async () => {
    const a = await who(viaEdge({ 'x-forwarded-for': `10.9.9.9, 6.6.6.6, ${VIEWER}` }));
    expect(a.body.ip).toBe(VIEWER);
    expect(a.body.via).toBe('edge');
  });

  it('gets the same answer when API Gateway adds the edge’s own address after it', async () => {
    const a = await who(viaEdge({ 'x-forwarded-for': `6.6.6.6, ${VIEWER}, ${CLOUDFRONT_EDGE}` }));
    expect(a.body.ip).toBe(VIEWER);
  });

  it('falls back to the edge’s address when there is no forwarded-for at all', async () => {
    expect((await who(viaEdge())).body.ip).toBe(CLOUDFRONT_EDGE);
  });

  it('tells the app the address the person typed, and that it was https', async () => {
    const a = await who(viaEdge({ 'x-forwarded-for': VIEWER }));
    expect(a.body.host).toBe('easystones.com');
    expect(a.body.secure).toBe(true);
  });

  it('never lets either secret reach the app', async () => {
    const a = await who(viaEdge({ 'x-forwarded-for': VIEWER, 'x-forward-secret': 'junk' }));
    expect(a.body.originVerifySeen).toBeNull();
    expect(a.body.forwardSecretSeen).toBeNull();
  });
});

describe('a request through Render’s forwarder (unchanged)', () => {
  it('still takes Render’s view: the last entry is its own socket peer', async () => {
    const r = await who(event({ 'x-forward-secret': RENDER, 'x-forwarded-host': 'easy-stones.onrender.com', 'x-forwarded-proto': 'https', 'x-forwarded-for': `${VIEWER}, 10.0.0.9` }, { sourceIp: '52.1.2.3' }));
    expect(r.body.ip).toBe(VIEWER);
    expect(r.body.via).toBe('render');
  });

  it('an edge header sent to Render’s door opens nothing', async () => {
    expect((await who(event({ 'x-origin-verify': EDGE.replace('edge', 'x') }))).status).toBe(403);
  });
});
