/**
 * Which GET routes still reach for MongoDB? (Wave 0 of the Lambda move.)
 *
 *   node scripts/lambda-postgres-audit.ts [--json] [--only /api/customers]
 *
 * Boots the real server.ts the way a Lambda does — RUNTIME=lambda, no MONGO_URI, every area on
 * Postgres (PGlite, in memory; never any real database) — signs in as an admin who holds every
 * permission the source names, calls every GET route it can find with made-up ids, and lists the
 * ones that answer 5xx. A model call with no Mongo fails at once with a "bufferCommands" message
 * (server.ts, databaseReady), so a 5xx carrying it is a route that still needs Postgres.
 *
 * It finds routes by reading server.ts (inline `app.get`) and each `app.use('<prefix>', createXRouter(…))`'s
 * router file (`router.get`). It is a sweep, not a proof: a route that needs a body, a real id or
 * data the empty database lacks may answer 4xx and hide a Mongo call behind it. Treat "clean" as
 * "no GET found with a plain Mongo call", and read the unmatched list at the end.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const asJson = args.includes('--json');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : '';

const SECRET = 'audit-forward-secret';
const JWT = 'audit-jwt-secret';

const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

/** `/api/x/:id/y` with something plausible in each slot. */
export function fillParams(route: string): string {
  return route.replace(/:([A-Za-z]+)\??/g, (_m, name: string) => {
    if (/date/i.test(name)) return '2026-12-01';
    if (/month/i.test(name)) return '2026-12';
    if (/year/i.test(name)) return '2026';
    if (/id$|^id$/i.test(name)) return 'aaaaaaaaaaaaaaaaaaaaaaaa';
    return 'x';
  });
}

/** Settles with a made-up 504 if the answer takes over `ms`; the timer also keeps the process alive meanwhile. */
async function withTimeout<T extends { statusCode: number; body?: string; isBase64Encoded?: boolean }>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<T>((resolve) => { timer = setTimeout(() => resolve({ statusCode: 504, body: `no answer within ${ms} ms`, isBase64Encoded: false } as T), ms); });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}

type Found = { method: 'GET'; route: string; source: string };

/** GET routes written straight into server.ts. */
export function inlineGets(server: string): Found[] {
  return [...server.matchAll(/app\.get\(\s*'(\/api\/[^']*)'/g)].map((m) => ({ method: 'GET' as const, route: m[1], source: 'server.ts' }));
}

/** `app.use('/api/x', createXRouter(` → the file `createXRouter` is imported from. */
export function mountedRouters(server: string): Array<{ prefix: string; file: string }> {
  const imports = new Map<string, string>();
  // `import createX, { createY as z } from './src/…'` and `import { createX } from './src/…'`
  for (const m of server.matchAll(/import\s+([^;'"]*?)\s+from\s+'\.\/(src\/[^']+)'/g)) {
    const clause = m[1].trim();
    const braces = clause.match(/\{([^}]*)\}/);
    const def = clause.replace(/\{[^}]*\}/, '').replace(/,/g, '').trim();
    if (def && !def.startsWith('*') && !def.startsWith('type ')) imports.set(def, m[2]);
    if (braces) for (const name of braces[1].split(',').map((x) => x.trim().split(/\s+as\s+/).pop() ?? '')) if (name) imports.set(name, m[2]);
  }
  const out: Array<{ prefix: string; file: string }> = [];
  for (const m of server.matchAll(/app\.use\(\s*'(\/api[^']*)'\s*,\s*(create\w+)\(/g)) {
    const file = imports.get(m[2]);
    if (file) out.push({ prefix: m[1], file });
  }
  return out;
}

export function routerGets(prefix: string, file: string, text: string): Found[] {
  const base = prefix === '/api' ? '/api' : prefix;
  return [...text.matchAll(/router\.get\(\s*'(\/[^']*)'/g)].map((m) => ({ method: 'GET' as const, route: `${base}${m[1] === '/' ? '' : m[1]}`, source: file }));
}

function everyPermission(): string[] {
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

async function main() {
  const server = read('server.ts');
  const routes: Found[] = inlineGets(server);
  for (const { prefix, file } of mountedRouters(server)) {
    const p = path.join(root, file);
    if (fs.existsSync(p)) routes.push(...routerGets(prefix, file, fs.readFileSync(p, 'utf8')));
  }
  const unique = [...new Map(routes.map((r) => [r.route, r])).values()].filter((r) => !only || r.route.startsWith(only));

  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const schema = await import('../src/db/schema/index.ts');
  const { migrateDb } = await import('../src/db/client.ts');
  const { useAppDbForTests } = await import('../src/db/appDb.ts');
  const { ALL_AREAS } = await import('../src/lambda/boot.ts');
  const client = new PGlite();
  const db = drizzle(client, { schema, casing: 'snake_case' }) as never;
  await migrateDb(db, 'pglite:memory');
  useAppDbForTests(db);

  Object.assign(process.env, { RUNTIME: 'lambda', MODULE: 'sales', JWT_SECRET: JWT, FORWARD_SECRET: SECRET, DATABASE_URL: 'pglite:memory' });
  for (const a of ALL_AREAS) process.env[`DB_${a.toUpperCase()}`] = 'postgres';
  delete process.env.MONGO_URI; delete process.env.APP_SECRET_ARN; delete process.env.RELAY_URL;

  const { handler } = await import('../src/lambda/handler.ts');
  const staff = await import('../src/db/staff/index.ts');
  const { signStaffSession } = await import('../src/services/staffSession.ts');

  await (await staff.newRoleDoc({ name: 'admin', displayName: 'Admin', isSystem: true, permissions: everyPermission() })).save();
  const adminDoc = await staff.newUserDoc({ username: 'audit', displayName: 'Audit Admin', email: 'audit@example.test', role: 'admin', assignedLocations: ['*'], password: 'not-used-here', sessionVersion: 0 });
  await adminDoc.save();
  const token = signStaffSession({ _id: String(adminDoc._id), sessionVersion: 0 }, JWT);

  // Count every collection call Mongoose is asked to make (it logs the call before it buffers or sends it).
  const warm = (p: string) => handler({ version: '2.0', rawPath: p, rawQueryString: '', isBase64Encoded: false, headers: { 'x-forward-secret': SECRET, 'x-forwarded-for': '203.0.113.5, 10.0.0.9', 'x-forwarded-host': 'audit.test', 'x-forwarded-proto': 'https' }, requestContext: { http: { method: 'GET', path: p, sourceIp: '52.1.2.3' } } });
  await warm('/api/health');
  const { default: mongoose } = await import('mongoose');
  let ops: string[] = [];
  mongoose.set('debug', (collection: string, method: string) => { ops.push(`${collection}.${method}`); });
  const { default: Customer } = await import('../src/models/Customer.ts');
  await Customer.findOne({}).catch(() => undefined);
  if (!ops.length) { console.error('The Mongo-call counter did not see a test call: the audit can not classify routes. Stopping.'); process.exit(2); }
  ops = [];

  const mongoish = /bufferCommands|before initial connection|buffering timed out|MongoNotConnected|MongooseError/i;
  const results: Array<{ route: string; asked: string; status: number; mongo: boolean; mongoOps: string[]; note: string; source: string }> = [];
  for (const r of unique) {
    const asked = fillParams(r.route);
    if (process.env.AUDIT_VERBOSE) console.error(`> ${asked}`);
    ops = [];
    // A route that never ends its answer would let Node exit quietly with the sweep half done: a timer holds the loop, and 8 s is the limit.
    const res = await withTimeout(handler({
      version: '2.0', rawPath: asked, rawQueryString: '', isBase64Encoded: false,
      headers: { 'x-forward-secret': SECRET, authorization: `Bearer ${token}`, 'x-forwarded-for': '203.0.113.5, 10.0.0.9', 'x-forwarded-host': 'audit.test', 'x-forwarded-proto': 'https' },
      requestContext: { http: { method: 'GET', path: asked, sourceIp: '52.1.2.3' } }
    }), Number(process.env.AUDIT_TIMEOUT_MS || 8000));
    const text = res.isBase64Encoded ? '' : String(res.body ?? '');
    const touched = [...new Set(ops)];
    results.push({ route: r.route, asked, status: res.statusCode, mongoOps: touched, mongo: touched.length > 0 || (res.statusCode >= 500 && mongoish.test(text)), note: res.statusCode >= 500 ? text.slice(0, 160) : '', source: r.source });
  }
  await client.close();

  const needsPostgres = results.filter((r) => r.mongo);
  const otherErrors = results.filter((r) => r.status >= 500 && !r.mongo);
  const stalled = otherErrors.filter((r) => r.status === 504);
  if (asJson) {
    console.log(JSON.stringify({ checked: results.length, needsPostgres, otherErrors }, null, 2));
  } else {
    console.log(`Checked ${results.length} GET routes (Lambda mode, no MongoDB, every area on Postgres).`);
    console.log(`\nStill reach for MongoDB: ${needsPostgres.length}`);
    for (const r of needsPostgres) console.log(`  ${r.status} ${r.route}  (${r.source})\n      Mongo calls: ${r.mongoOps.join(', ') || '(none counted — the answer named Mongo)'}`);
    console.log(`\nOther 5xx, no Mongo call made (a missing key, an empty database, or — 504 — the test database's single connection stalling a transaction): ${otherErrors.length} (${stalled.length} stalled)`);
    for (const r of otherErrors.filter((x) => x.status !== 504)) console.log(`  ${r.status} ${r.route}  (${r.source})  ${r.note.replace(/\s+/g, ' ').slice(0, 110)}`);
    const by = new Map<number, number>();
    for (const r of results) by.set(r.status, (by.get(r.status) ?? 0) + 1);
    console.log(`\nAnswers: ${[...by.entries()].sort((a, b) => a[0] - b[0]).map(([s, n]) => `${s}×${n}`).join('  ')}`);
  }
  process.exit(needsPostgres.length ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err); process.exit(2); });
}
