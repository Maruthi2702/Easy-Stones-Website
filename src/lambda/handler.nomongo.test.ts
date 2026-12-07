/**
 * server.ts in Lambda mode with MONGO_ENABLED=false: a request is answered without
 * MongoDB ever being connected (or its address even being read), so a cold start
 * doesn't pay for Atlas. A stray Mongo call fails at once (bufferCommands off).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import type { HttpApiEvent } from './httpApi.ts';

const SECRET = 'nomongo-forward-secret';
let handler: (event: HttpApiEvent) => Promise<{ statusCode: number; body: string; headers: Record<string, string> }>;

const event = (path: string): HttpApiEvent => ({
  version: '2.0', rawPath: path, rawQueryString: '', isBase64Encoded: false,
  headers: { 'x-forward-secret': SECRET, 'x-forwarded-for': '203.0.113.5, 10.0.0.9', 'x-forwarded-host': 'easy-stones.test', 'x-forwarded-proto': 'https' },
  requestContext: { http: { method: 'GET', path, sourceIp: '52.1.2.3' } }
});

beforeAll(async () => {
  // A MONGO_URI nothing listens on: if the handler tried it, the request would hang or fail.
  Object.assign(process.env, { RUNTIME: 'lambda', MODULE: 'permits', MONGO_ENABLED: 'false', MONGO_URI: 'mongodb://127.0.0.1:1/never', JWT_SECRET: 'smoke-jwt-secret', FORWARD_SECRET: SECRET });
  delete process.env.APP_SECRET_ARN;
  delete process.env.RELAY_URL;
  ({ handler } = await import('./handler.ts'));
}, 120000);

afterAll(() => {
  for (const k of ['RUNTIME', 'MODULE', 'MONGO_ENABLED', 'MONGO_URI', 'JWT_SECRET', 'FORWARD_SECRET']) delete process.env[k];
});

describe('server.ts on Lambda with MONGO_ENABLED=false', () => {
  it('answers without connecting to MongoDB', async () => {
    const started = Date.now();
    const r = await handler(event('/api/health'));
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body)).toMatchObject({ status: 'ok', dbStatus: 'disconnected' });
    expect(mongoose.connection.readyState).toBe(0);
    expect(Date.now() - started).toBeLessThan(5000);
  }, 120000);

  it('makes a stray Mongo call fail at once instead of waiting', async () => {
    const started = Date.now();
    await expect(async () => mongoose.connection.collection('anything').findOne({})).rejects.toThrow(/bufferCommands/);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
