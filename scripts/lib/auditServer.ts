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

export type Answer = { status: number; text: string; mongoOps: string[]; mongo: boolean };

export type AuditServer = {
  /** One request as the signed-in admin. A body (any JSON value) is sent as JSON. */
  call: (method: string, path: string, body?: unknown, opts?: { timeoutMs?: number }) => Promise<Answer>;
  /** The names of the staff the audit made, so a script can add more people. */
  staff: typeof import('../../src/db/staff/index.ts');
  /** The audit admin's id. */
  adminId: string;
  close: () => Promise<void>;
};

const MONGOISH = /bufferCommands|before initial connection|buffering timed out|MongoNotConnected|MongooseError/i;

export async function bootAuditServer(): Promise<AuditServer> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const schema = await import('../../src/db/schema/index.ts');
  const { migrateDb } = await import('../../src/db/client.ts');
  const { useAppDbForTests } = await import('../../src/db/appDb.ts');
  const { ALL_AREAS } = await import('../../src/lambda/boot.ts');
  const client = new PGlite();
  const db = drizzle(client, { schema, casing: 'snake_case' }) as never;
  await migrateDb(db, 'pglite:memory');
  useAppDbForTests(db);

  Object.assign(process.env, { RUNTIME: 'lambda', MODULE: 'sales', JWT_SECRET: JWT, FORWARD_SECRET: SECRET, DATABASE_URL: 'pglite:memory' });
  for (const a of ALL_AREAS) process.env[`DB_${a.toUpperCase()}`] = 'postgres';
  // No way out of the machine: no keys, no mail, no AWS, no fetch.
  for (const k of ['MONGO_URI', 'APP_SECRET_ARN', 'RELAY_URL', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'SMTP_USER', 'SMTP_PASS', 'SES_FROM_EMAIL', 'FILES_BUCKET', 'GOOGLE_GEOCODING_API_KEY', 'GOOGLE_TRANSLATE_API_KEY']) delete process.env[k];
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
  const send = (method: string, p: string, h: Record<string, string>, body?: unknown) => {
    const [rawPath, query = ''] = p.split('?');
    const json = body !== undefined;
    return handler({
      version: '2.0', rawPath, rawQueryString: query, isBase64Encoded: false,
      headers: headers({ ...(json ? { 'content-type': 'application/json' } : {}), ...h }),
      ...(json ? { body: JSON.stringify(body) } : {}),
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

  return {
    staff,
    adminId,
    async call(method, p, body, { timeoutMs = Number(process.env.AUDIT_TIMEOUT_MS || 8000) } = {}) {
      ops = [];
      const res = await withTimeout(send(method, p, { authorization: `Bearer ${await tokenNow()}` }, body), timeoutMs);
      const text = res.isBase64Encoded ? '' : String(res.body ?? '');
      const mongoOps = [...new Set(ops)];
      return { status: res.statusCode, text, mongoOps, mongo: mongoOps.length > 0 || (res.statusCode >= 500 && MONGOISH.test(text)) };
    },
    async close() { globalThis.fetch = realFetch; await client.close(); }
  };
}
