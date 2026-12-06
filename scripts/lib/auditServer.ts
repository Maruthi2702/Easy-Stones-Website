/**
 * The real server.ts, booted the way a Lambda boots it — RUNTIME=lambda, no MONGO_URI, every area on Postgres
 * (PGlite, in memory; never any real database) — with an admin who holds every permission the source names.
 * Shared by the Postgres audits (scripts/lambda-postgres-audit.ts for reads, lambda-postgres-audit-writes.ts for writes).
 *
 * A model call with no Mongo fails at once with a "bufferCommands" message (server.ts, databaseReady), and every
 * collection call Mongoose is asked to make is counted, so a route that still reaches for Mongo shows either way.
 * Nothing leaves the machine: the audit has no secrets, and `fetch` is replaced by a refusal.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SECRET = 'audit-forward-secret';
const JWT = 'audit-jwt-secret';

export const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

/** Every `some_permission` string the source names, so the audit's admin can do anything. */
export function everyPermission(): string[] {
  const found = new Set<string>();
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.(ts|js)$/.test(e.name) && !/\.test\./.test(e.name)) {
        for (const m of fs.readFileSync(full, 'utf8').matchAll(/'([a-z]{2,}(?:_[a-z]{2,})+)'/g)) found.add(m[1]);
      }
    }
  };
  walk(path.join(root, 'src'));
  for (const m of read('server.ts').matchAll(/'([a-z]{2,}(?:_[a-z]{2,})+)'/g)) found.add(m[1]);
  return [...found];
}

/** Settles with a made-up 504 if the answer takes over `ms`; the timer also keeps the process alive meanwhile. */
export async function withTimeout<T extends { statusCode: number; body?: string; isBase64Encoded?: boolean }>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<T>((resolve) => { timer = setTimeout(() => resolve({ statusCode: 504, body: `no answer within ${ms} ms`, isBase64Encoded: false } as T), ms); });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}

export type Answer = { status: number; text: string; mongoOps: string[]; mongo: boolean; /** Set-Cookie values, as `name=value` (attributes dropped). */ cookies: string[] };

/** What a call may change: its time limit, who it is (the audit admin unless `anonymous`), extra headers (a cookie), or a raw body (multipart) instead of JSON. */
export type CallOptions = { timeoutMs?: number; anonymous?: boolean; headers?: Record<string, string>; raw?: { bytes: Buffer; contentType: string } };

export type AuditServer = {
  /** One request as the signed-in admin. A body (any JSON value) is sent as JSON. */
  call: (method: string, path: string, body?: unknown, opts?: CallOptions) => Promise<Answer>;
  /** The names of the staff the audit made, so a script can add more people. */
  staff: typeof import('../../src/db/staff/index.ts');
  /** The audit admin's id. */
  adminId: string;
  /**
   * Stage a file the way the browser does: ask the app for a key (`POST /api/uploads/presign`, the real route), then put the bytes
   * where the browser's form POST to S3 would. Returns the key to send as `stagedKey`. A key is used once.
   */
  stage: (purpose: string, filename: string, bytes: Buffer, contentType: string) => Promise<string>;
  close: () => Promise<void>;
};


/**
 * The database the audit writes to. Default: PGlite in memory (one connection, so a route that reads through a second
 * connection inside its own transaction hangs it for good). `AUDIT_PG=1`: an EMPTY scratch database on the local Postgres
 * (`AUDIT_PG_URL`, default postgres://localhost:5432/postgres, localhost only), a pool of 3 like a Lambda's, dropped at the end —
 * those routes answer there. It never opens an existing database: the scratch name is new and the create fails if it is taken.
 */
async function openScratchDatabase(schema: Record<string, unknown>): Promise<{ db: never; url: string; close: () => Promise<void> }> {
  if (!process.env.AUDIT_PG) {
    const { PGlite } = await import('@electric-sql/pglite');
    const { drizzle } = await import('drizzle-orm/pglite');
    const client = new PGlite();
    return { db: drizzle(client, { schema, casing: 'snake_case' }) as never, url: 'pglite:memory', close: () => client.close() };
  }
  const adminUrl = process.env.AUDIT_PG_URL || 'postgres://localhost:5432/postgres';
  const host = new URL(adminUrl).hostname;
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) throw new Error(`AUDIT_PG only uses a Postgres on this machine, not ${host}.`);
  const { default: pg } = await import('pg');
  const { drizzle } = await import('drizzle-orm/node-postgres');
  const name = `es_audit_${process.pid}_${Date.now().toString(36)}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(adminUrl); url.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: url.toString(), max: 3 });
  return {
    db: drizzle(pool, { schema, casing: 'snake_case' }) as never,
    url: url.toString(),
    close: async () => { await pool.end().catch(() => undefined); await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => undefined); await admin.end().catch(() => undefined); }
  };
}

const MONGOISH = /bufferCommands|before initial connection|buffering timed out|MongoNotConnected|MongooseError/i;

export async function bootAuditServer(): Promise<AuditServer> {
  const schema = await import('../../src/db/schema/index.ts');
  const { migrateDb } = await import('../../src/db/client.ts');
  const { useAppDbForTests } = await import('../../src/db/appDb.ts');
  const { ALL_AREAS } = await import('../../src/lambda/boot.ts');
  const scratch = await openScratchDatabase(schema);
  await migrateDb(scratch.db, scratch.url);
  const client = { close: scratch.close };
  useAppDbForTests(scratch.db);

  // The file store the Lambda has: S3 (an in-memory stand-in), with staged uploads on (the env is set below, after the secrets are cleared).
  const files = new Map<string, { body: Buffer; contentType: string; metadata: Record<string, string> }>();
  const { S3Client } = await import('@aws-sdk/client-s3');
  (S3Client.prototype as { send: unknown }).send = async function send(command: { constructor: { name: string }; input: Record<string, any> }) {
    const { Key: key, Body: body, ContentType: contentType, Metadata: metadata } = command.input;
    switch (command.constructor.name) {
      case 'PutObjectCommand': {
        const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body ?? '');
        files.set(String(key), { body: bytes, contentType: contentType || 'application/octet-stream', metadata: metadata ?? {} });
        return {};
      }
      case 'GetObjectCommand':
      case 'HeadObjectCommand': {
        const f = files.get(String(key));
        if (!f) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
        return { Body: { transformToByteArray: async () => new Uint8Array(f.body) }, ContentType: f.contentType, ContentLength: f.body.length, Metadata: f.metadata };
      }
      case 'DeleteObjectCommand': files.delete(String(key)); return {};
      default: throw new Error(`the audit's S3 stand-in does not do ${command.constructor.name}`);
    }
  };
  Object.assign(process.env, { RUNTIME: 'lambda', MODULE: 'sales', JWT_SECRET: JWT, FORWARD_SECRET: SECRET, DATABASE_URL: scratch.url });
  for (const a of ALL_AREAS) process.env[`DB_${a.toUpperCase()}`] = 'postgres';
  // No way out of the machine: no keys, no mail, no AWS, no fetch.
  for (const k of ['MONGO_URI', 'APP_SECRET_ARN', 'RELAY_URL', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'SMTP_USER', 'SMTP_PASS', 'SES_FROM_EMAIL', 'FILES_BUCKET', 'GOOGLE_GEOCODING_API_KEY', 'GOOGLE_TRANSLATE_API_KEY']) delete process.env[k];
  // The model is "set up" so its routes take the real path, but its address is a closed local port: nothing can reach Anthropic, and every call fails the way an outage does.
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'audit-not-a-real-key', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' });
  Object.assign(process.env, { FILE_STORE: 's3', FILES_BUCKET: 'audit-files', FILES_CDN_URL: 'https://files.audit.test', STAGED_UPLOADS: 'on', AWS_REGION: 'us-east-2', AWS_ACCESS_KEY_ID: 'AKIAAUDITFAKE0000000', AWS_SECRET_ACCESS_KEY: 'audit-not-a-real-secret' }); // only to sign a presigned form offline
  const realFetch = globalThis.fetch;
  globalThis.fetch = (() => Promise.reject(new Error('network is off in the audit'))) as typeof fetch;

  const { handler } = await import('../../src/lambda/handler.ts');
  const staff = await import('../../src/db/staff/index.ts');
  const { signStaffSession } = await import('../../src/services/staffSession.ts');

  await (await staff.newRoleDoc({ name: 'admin', displayName: 'Admin', isSystem: true, permissions: everyPermission() })).save();
  const adminDoc = await staff.newUserDoc({ username: 'audit', displayName: 'Audit Admin', email: 'audit@example.test', role: 'admin', assignedLocations: ['*'], password: 'not-used-here', sessionVersion: 0 });
  await adminDoc.save();
  const adminId = String(adminDoc._id);
  // A route may end the session (password change, sign-out all): sign a fresh token from the account's own version each call.
  const tokenNow = async () => signStaffSession({ _id: adminId, sessionVersion: Number((await staff.userById(adminId))?.sessionVersion ?? 0) }, JWT);

  const headers = (extra: Record<string, string> = {}) => ({ 'x-forward-secret': SECRET, 'x-forwarded-for': '203.0.113.5, 10.0.0.9', 'x-forwarded-host': 'audit.test', 'x-forwarded-proto': 'https', ...extra });
  const send = (method: string, p: string, h: Record<string, string>, body?: unknown, raw?: CallOptions['raw']) => {
    const [rawPath, query = ''] = p.split('?');
    const json = body !== undefined && !raw;
    return handler({
      version: '2.0', rawPath, rawQueryString: query, isBase64Encoded: Boolean(raw),
      headers: headers({ ...(json ? { 'content-type': 'application/json' } : {}), ...(raw ? { 'content-type': raw.contentType } : {}), ...h }),
      ...(json ? { body: JSON.stringify(body) } : raw ? { body: raw.bytes.toString('base64') } : {}),
      requestContext: { http: { method, path: rawPath, sourceIp: '52.1.2.3' } }
    });
  };

  // Start the app, then count every collection call Mongoose is asked to make (it logs the call before it buffers or sends it).
  await send('GET', '/api/health', {});
  const { default: mongoose } = await import('mongoose');
  let ops: string[] = [];
  mongoose.set('debug', (collection: string, method: string) => { ops.push(`${collection}.${method}`); });
  const { default: Customer } = await import('../../src/models/Customer.ts');
  await Customer.findOne({}).catch(() => undefined);
  if (!ops.length) throw new Error('The Mongo-call counter did not see a test call: the audit can not classify routes.');
  ops = [];

  const server: AuditServer = {
    staff,
    adminId,
    async stage(purpose, filename, bytes, contentType) {
      const r = await server.call('POST', '/api/uploads/presign', { purpose, filename, size: bytes.length });
      const key = (() => { try { return String(JSON.parse(r.text).key ?? ''); } catch { return ''; } })();
      if (!key) throw new Error(`could not stage ${filename}: ${r.status} ${r.text.slice(0, 120)}`);
      files.set(key, { body: bytes, contentType, metadata: {} });
      return key;
    },
    async call(method, p, body, { timeoutMs = Number(process.env.AUDIT_TIMEOUT_MS || 8000), anonymous = false, headers: extra = {}, raw } = {}) {
      ops = [];
      // The token is read from the database too, so it is inside the timeout: after a stall the next call must not hang with no timer.
      const res = await withTimeout((async () => send(method, p, { ...(anonymous ? {} : { authorization: `Bearer ${await tokenNow()}` }), ...extra }, body, raw))(), timeoutMs);
      const text = res.isBase64Encoded ? '' : String(res.body ?? '');
      const mongoOps = [...new Set(ops)];
      const cookies = ((res as { cookies?: string[] }).cookies ?? []).map((c) => c.split(';')[0]);
      return { status: res.statusCode, text, mongoOps, mongo: mongoOps.length > 0 || (res.statusCode >= 500 && MONGOISH.test(text)), cookies };
    },
    async close() { globalThis.fetch = realFetch; await client.close(); }
  };
  return server;
}
