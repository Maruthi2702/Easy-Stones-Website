/**
 * The real server.ts in Lambda mode with NO MongoDB at all: no MONGO_URI, every area on
 * Postgres (PGlite). This is what a Lambda in the VPC is — it has no route to Atlas — and
 * it must start, answer health and refuse (not hang) anything that still reaches for Mongo.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import { useAppDbForTests } from '../db/appDb.ts';
import type { Db } from '../db/copy/plan.ts';
import { ALL_AREAS } from './boot.ts';
import type { HttpApiEvent } from './httpApi.ts';

const SECRET = 'pg-only-forward-secret';
let client: PGlite;
let handler: (event: HttpApiEvent) => Promise<{ statusCode: number; body: string; headers: Record<string, string> }>;

const event = (path: string, headers: Record<string, string> = {}): HttpApiEvent => ({
  version: '2.0', rawPath: path, rawQueryString: '', isBase64Encoded: false,
  headers: { 'x-forward-secret': SECRET, 'x-forwarded-for': '203.0.113.5, 10.0.0.9', 'x-forwarded-host': 'easy-stones.test', 'x-forwarded-proto': 'https', ...headers },
  requestContext: { http: { method: 'GET', path, sourceIp: '52.1.2.3' } }
});

beforeAll(async () => {
  client = new PGlite();
  const db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  useAppDbForTests(db);
  Object.assign(process.env, { RUNTIME: 'lambda', MODULE: 'sales', JWT_SECRET: 'pg-only-jwt', FORWARD_SECRET: SECRET, DATABASE_URL: 'pglite:memory' });
  for (const a of ALL_AREAS) process.env[`DB_${a.toUpperCase()}`] = 'postgres';
  delete process.env.MONGO_URI;
  delete process.env.APP_SECRET_ARN;
  delete process.env.RELAY_URL;
  ({ handler } = await import('./handler.ts'));
}, 120000);

afterAll(async () => {
  useAppDbForTests(null);
  await client?.close();
  await mongoose.disconnect();
  for (const k of ['RUNTIME', 'MODULE', 'JWT_SECRET', 'FORWARD_SECRET', 'DATABASE_URL']) delete process.env[k];
  for (const a of ALL_AREAS) delete process.env[`DB_${a.toUpperCase()}`];
});

describe('server.ts on Lambda with no MongoDB', () => {
  it('starts and says it is Postgres-only', async () => {
    const r = await handler(event('/api/health'));
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body)).toMatchObject({ status: 'ok', dbStatus: 'not used', dbPing: 'not used', postgresPing: 'success', runtime: 'lambda:sales', customersOn: 'postgres', staffOn: 'postgres' });
    expect(mongoose.connection.readyState).toBe(0);
  }, 120000);

  it('answers a real route that needs sign-in without touching Mongo', async () => {
    const r = await handler(event('/api/dashboard/stats'));
    expect(r.statusCode).toBe(401);
  });

  it('refuses a request that did not come through the forwarder', async () => {
    expect((await handler(event('/api/health', { 'x-forward-secret': 'guess' }))).statusCode).toBe(403);
  });

  it('fails fast, not after ten seconds, when a model still reaches for Mongo', async () => {
    const { default: Customer } = await import('../models/Customer.ts');
    const started = Date.now();
    await expect(Customer.findOne({})).rejects.toBeTruthy();
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
