/**
 * Which WRITE routes (POST / PUT / PATCH / DELETE) still reach for MongoDB? (Wave 0 of the Lambda move.)
 *
 *   node scripts/lambda-postgres-audit-writes.ts [--json] [--only /api/customers]
 *
 * The same boot as the read audit (scripts/lib/auditServer.ts: RUNTIME=lambda, no MONGO_URI, every area on Postgres
 * in PGlite, an admin holding every permission, no network). Each write route is called once, as that admin, with a
 * body built from what its own handler reads (src/lambda/auditRoutes.ts) — an empty body would answer 400 before the
 * route touched a database. Only PGlite is written to, and it is thrown away.
 *
 * Reported apart: routes that reach Mongo (exit code 1), other 5xx, routes that answered 401 / 403 / 404 / 400 / 422
 * (not tested any deeper than the guard — a clean report does not cover them), routes never called with why, and a
 * coverage warning where a file declares more write routes than the audit found (a nested router).
 * A sweep, not a proof: "clean" means no write found with a plain Mongo call on the path this body takes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootAuditServer, read, root } from './lib/auditServer.ts';
import { fillParams, mountedRouters } from './lambda-postgres-audit.ts';
import { declaredWrites, inlineWrites, plan, routerWrites } from '../src/lambda/auditRoutes.ts';
import type { WriteRoute } from '../src/lambda/auditRoutes.ts';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : '';

/** A route that can end the audit admin's own session or change their account goes last. */
const AFFECTS_SESSION = /^\/api\/(auth|user|admin\/users|admin\/roles)(\/|$)/;

async function main() {
  const server = read('server.ts');
  const found = inlineWrites(server).map((f) => ({ ...f, source: 'server.ts' }));
  const coverage: Array<{ file: string; declared: number; found: number }> = [{ file: 'server.ts', declared: declaredWrites(server.replace(/\brouter\./g, 'r.')), found: found.length }];
  const seenFiles = new Set<string>();
  for (const { prefix, file } of mountedRouters(server)) {
    const p = path.join(root, file);
    if (!fs.existsSync(p)) continue;
    const text = fs.readFileSync(p, 'utf8');
    const mine = routerWrites(prefix, text).map((f) => ({ ...f, source: file }));
    found.push(...mine);
    if (!seenFiles.has(file)) { seenFiles.add(file); coverage.push({ file, declared: declaredWrites(text), found: mine.length }); }
  }
  const { routes, skipped } = plan(found.filter((f) => !only || f.route.startsWith(only)));
  routes.sort((a: WriteRoute, b: WriteRoute) => Number(AFFECTS_SESSION.test(a.route)) - Number(AFFECTS_SESSION.test(b.route)));

  const app = await bootAuditServer();
  const results: Array<{ method: string; route: string; asked: string; status: number; mongo: boolean; mongoOps: string[]; note: string; source: string }> = [];
  for (const r of routes) {
    const asked = fillParams(r.route);
    if (process.env.AUDIT_VERBOSE) console.error(`> ${r.method} ${asked}`);
    const a = await app.call(r.method, asked, r.method === 'DELETE' ? undefined : r.body);
    results.push({ method: r.method, route: r.route, asked, status: a.status, mongo: a.mongo, mongoOps: a.mongoOps, note: a.text.slice(0, 160), source: r.source });
  }
  await app.close();

  const needsPostgres = results.filter((r) => r.mongo);
  const otherErrors = results.filter((r) => r.status >= 500 && !r.mongo);
  const guarded = results.filter((r) => [400, 401, 403, 404, 405, 409, 422].includes(r.status) && !r.mongo);
  const reached = results.filter((r) => r.status < 400 && !r.mongo);
  const gaps = coverage.filter((c) => c.declared > c.found);

  if (asJson) {
    console.log(JSON.stringify({ checked: results.length, needsPostgres, otherErrors, guarded: guarded.length, skipped, gaps }, null, 2));
  } else {
    console.log(`Called ${results.length} write routes (Lambda mode, no MongoDB, every area on Postgres); ${reached.length} did their work (2xx/3xx).`);
    console.log(`\nStill reach for MongoDB: ${needsPostgres.length}`);
    for (const r of needsPostgres) console.log(`  ${r.status} ${r.method} ${r.route}  (${r.source})\n      Mongo calls: ${r.mongoOps.join(', ') || '(none counted — the answer named Mongo)'}`);
    console.log(`\nOther 5xx, no Mongo call made: ${otherErrors.length}`);
    for (const r of otherErrors) console.log(`  ${r.status} ${r.method} ${r.route}  (${r.source})  ${r.note.replace(/\s+/g, ' ').slice(0, 110)}`);
    console.log(`\nAnswered 4xx before doing anything (guard, missing data, bad body) — NOT tested any deeper: ${guarded.length}`);
    for (const r of guarded) console.log(`  ${r.status} ${r.method} ${r.route}  ${r.note.replace(/\s+/g, ' ').slice(0, 80)}`);
    console.log(`\nNever called: ${skipped.length}`);
    for (const s of skipped) console.log(`  ${s.method} ${s.route} — ${s.why}`);
    if (gaps.length) {
      console.log(`\nCoverage gaps (a file declares more write routes than the audit found — a nested router or a path built from a variable):`);
      for (const g of gaps) console.log(`  ${g.file}: declared ${g.declared}, found ${g.found}`);
    }
  }
  process.exit(needsPostgres.length ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err); process.exit(2); });
}
