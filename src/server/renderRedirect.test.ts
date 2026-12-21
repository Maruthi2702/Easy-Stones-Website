import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import {
  MOVED_MESSAGE, createRenderRedirect, passesThrough, redirectOrigin, redirectTarget
} from './renderRedirect.ts';

const quiet = () => ({ warn: vi.fn(), info: vi.fn() });

/** A stand-in for Render: whatever the switch lets through answers "render". */
function renderApp(to: string | undefined) {
  const app = express();
  const mw = createRenderRedirect({ to, log: quiet() });
  if (mw) app.use(mw);
  app.all(/.*/, (req, res) => { res.json({ servedBy: 'render', method: req.method, url: req.originalUrl }); });
  return app;
}

describe('redirectOrigin', () => {
  it('keeps only the origin of an http(s) address', () => {
    expect(redirectOrigin('https://app.easystones.com')).toBe('https://app.easystones.com');
    expect(redirectOrigin(' https://app.easystones.com/ ')).toBe('https://app.easystones.com');
    expect(redirectOrigin('https://app.easystones.com/sales?x=1')).toBe('https://app.easystones.com');
    expect(redirectOrigin('http://localhost:5173')).toBe('http://localhost:5173');
  });

  it('is null when unset, blank, not a URL, not http(s) or carrying a login', () => {
    expect(redirectOrigin(undefined)).toBeNull();
    expect(redirectOrigin('')).toBeNull();
    expect(redirectOrigin('   ')).toBeNull();
    expect(redirectOrigin('app.easystones.com')).toBeNull();
    expect(redirectOrigin('javascript:alert(1)')).toBeNull();
    expect(redirectOrigin('ftp://app.easystones.com')).toBeNull();
    expect(redirectOrigin('https://user:pw@app.easystones.com')).toBeNull();
  });
});

describe('passesThrough', () => {
  it('lets Render keep answering its health check and Apple\'s app-link file', () => {
    expect(passesThrough('/api/health')).toBe(true);
    expect(passesThrough('/api/health/')).toBe(true);
    expect(passesThrough('/.well-known/apple-app-site-association')).toBe(true);
  });

  it('matches those paths exactly, nothing beside or below them', () => {
    expect(passesThrough('/api/healthz')).toBe(false);
    expect(passesThrough('/api/health/x')).toBe(false);
    expect(passesThrough('/api')).toBe(false);
    expect(passesThrough('/')).toBe(false);
    expect(passesThrough('/sales')).toBe(false);
  });
});

describe('redirectTarget', () => {
  const o = 'https://app.easystones.com';

  it('keeps the path and the query', () => {
    expect(redirectTarget(o, '/')).toBe('https://app.easystones.com/');
    expect(redirectTarget(o, '/checkin?location=Seattle')).toBe('https://app.easystones.com/checkin?location=Seattle');
    expect(redirectTarget(o, '/set-password?token=abc')).toBe('https://app.easystones.com/set-password?token=abc');
  });

  it('never lets the request choose the host', () => {
    expect(new URL(redirectTarget(o, '//evil.example/x')).host).toBe('app.easystones.com');
    expect(new URL(redirectTarget(o, '/@evil.example')).host).toBe('app.easystones.com');
    expect(new URL(redirectTarget(o, 'http://evil.example/')).host).toBe('app.easystones.com');
    expect(new URL(redirectTarget(o, '/\\evil.example')).host).toBe('app.easystones.com');
  });
});

describe('switch off (unset, today\'s behaviour)', () => {
  it('mounts nothing', () => {
    expect(createRenderRedirect({ to: undefined })).toBeNull();
    expect(createRenderRedirect({ to: '' })).toBeNull();
    expect(createRenderRedirect({ to: '  ' })).toBeNull();
  });

  it('Render answers every request itself', async () => {
    const app = renderApp(undefined);
    for (const [method, url] of [['get', '/sales'], ['post', '/api/customers'], ['get', '/checkin?location=Kent']] as const) {
      const r = await request(app)[method](url);
      expect(r.status).toBe(200);
      expect(r.body.servedBy).toBe('render');
      expect(r.headers.location).toBeUndefined();
    }
  });

  it('a setting that is not an address leaves the switch off and says so', async () => {
    const log = quiet();
    expect(createRenderRedirect({ to: 'app.easystones.com', log })).toBeNull();
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0][0]).toMatch(/switch left off/);
  });
});

describe('switch on', () => {
  const app = renderApp('https://app.easystones.com/');

  it('sends a page, a link and a QR code to the same path and query on the new host', async () => {
    for (const url of ['/', '/sales?tab=dashboard', '/checkin?location=Seattle', '/supplier', '/privacy', '/assets/app.js']) {
      const r = await request(app).get(url);
      expect(r.status).toBe(301);
      expect(r.headers.location).toBe(`https://app.easystones.com${url}`);
      expect(r.headers['cache-control']).toBe('no-store');
    }
  });

  it('redirects an API read and a HEAD too', async () => {
    const r = await request(app).get('/api/card-receipts/files/abc.pdf');
    expect(r.status).toBe(301);
    expect(r.headers.location).toBe('https://app.easystones.com/api/card-receipts/files/abc.pdf');
    const h = await request(app).head('/sales');
    expect(h.status).toBe(301);
    expect(h.headers.location).toBe('https://app.easystones.com/sales');
  });

  it('never redirects a write: 410 with the new address, and nothing reaches Render', async () => {
    for (const method of ['post', 'put', 'patch', 'delete', 'options'] as const) {
      const r = await request(app)[method]('/api/customers/1').send({ name: 'x' });
      expect(r.status).toBe(410);
      expect(r.headers.location).toBeUndefined();
      expect(r.body).toEqual({
        error: MOVED_MESSAGE, movedTo: 'https://app.easystones.com', location: 'https://app.easystones.com/api/customers/1'
      });
    }
  });

  it('refuses the Lambdas\' relay too (switch it off with --no-relay first)', async () => {
    const r = await request(app).post('/api/internal/relay').send({});
    expect(r.status).toBe(410);
  });

  it('keeps the health check and Apple\'s app-link file on Render', async () => {
    for (const url of ['/api/health', '/api/health?deep=1', '/.well-known/apple-app-site-association']) {
      const r = await request(app).get(url);
      expect(r.status).toBe(200);
      expect(r.body.servedBy).toBe('render');
    }
    expect((await request(app).head('/api/health')).status).toBe(200);
  });

  it('keeps a crafted path on the new host', async () => {
    const r = await request(app).get('//evil.example/x');
    expect(r.status).toBe(301);
    expect(new URL(r.headers.location).host).toBe('app.easystones.com');
  });
});

describe('server.ts', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'server.ts'), 'utf8');

  it('mounts the switch on Render only, before CORS, the Lambda forwarder and the static files', () => {
    const at = src.indexOf('createRenderRedirect({ to: process.env.RENDER_REDIRECT_TO })');
    expect(at).toBeGreaterThan(-1);
    expect(src.lastIndexOf('if (!IS_LAMBDA) {', at)).toBeGreaterThan(src.lastIndexOf('\n}', at));
    for (const later of ['app.use(cors(', 'app.use(createLambdaForward(', 'express.static(']) {
      expect(src.indexOf(later)).toBeGreaterThan(at);
    }
  });
});
