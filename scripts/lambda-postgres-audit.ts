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
 * `AUDIT_PG=1` runs it on a scratch database in the local Postgres (see lambda-postgres-audit-writes.ts): the in-memory one
 * has a single connection, and a route that reads through a second one inside its transaction (Fuel Man's revision) stalls it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootAuditServer, read, root } from './lib/auditServer.ts';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : '';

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

async function main() {
  const server = read('server.ts');
  const routes: Found[] = inlineGets(server);
  for (const { prefix, file } of mountedRouters(server)) {
    const p = path.join(root, file);
    if (fs.existsSync(p)) routes.push(...routerGets(prefix, file, fs.readFileSync(p, 'utf8')));
  }
  const unique = [...new Map(routes.map((r) => [r.route, r])).values()].filter((r) => !only || r.route.startsWith(only));

  const app = await bootAuditServer();

  let notAsked: string[] = [];
  const results: Array<{ route: string; asked: string; status: number; mongo: boolean; mongoOps: string[]; note: string; source: string }> = [];
  for (const r of unique) {
    const asked = fillParams(r.route);
    if (process.env.AUDIT_VERBOSE) console.error(`> ${asked}`);
    // A route that never ends its answer would let Node exit quietly with the sweep half done: a timer holds the loop, and 8 s is the limit.
    const a = await app.call('GET', asked);
    results.push({ route: r.route, asked, status: a.status, mongoOps: a.mongoOps, mongo: a.mongo, note: a.status >= 500 ? a.text.slice(0, 160) : '', source: r.source });
    // A stall wedges the in-memory database for good: stop, and say what was not asked, rather than wait out every route after it.
    if (a.status === 504) { notAsked = unique.slice(unique.indexOf(r) + 1).map((x) => x.route); break; }
  }
  // A wedged in-memory database never closes, and awaiting it let Node exit before the report was printed: only the scratch
  // Postgres (which has to be dropped) is closed here, and process.exit below ends the rest.
  if (process.env.AUDIT_PG) await app.close();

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
    if (notAsked.length) console.log(`\nStopped at the first stall: ${notAsked.length} routes after it were NOT asked (run with AUDIT_PG=1, a real pool, to ask them):\n${notAsked.map((x) => `    ${x}`).join('\n')}`);
    console.log(`\nAnswers: ${[...by.entries()].sort((a, b) => a[0] - b[0]).map(([s, n]) => `${s}×${n}`).join('  ')}`);
  }
  process.exit(needsPostgres.length ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err); process.exit(2); });
}
