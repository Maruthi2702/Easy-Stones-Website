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
import { bodyOverride, fieldValue, idFor, refreshHoldVersion, stagedBody, refreshPurchasing, refreshVersions, seedWorld } from './lib/auditWorld.ts';
import { runStories } from './lib/auditStories.ts';
import { declaredWrites, inlineWrites, plan, routerWrites } from '../src/lambda/auditRoutes.ts';
import type { WriteRoute } from '../src/lambda/auditRoutes.ts';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : '';
/** `--stories-only [name]` runs just the multi-step stories (sign-in, supplier portal, imports…), all or the one named. */
const storiesOnly = args.includes('--stories-only');
const storyName = storiesOnly && args[args.indexOf('--stories-only') + 1] && !args[args.indexOf('--stories-only') + 1].startsWith('--') ? args[args.indexOf('--stories-only') + 1] : '';

/**
 * Routes that read something through the app's database while their own transaction is open. A real Postgres pool (the Lambda
 * keeps 3 connections) answers both; PGlite has one connection, so the audit's database wedges for good and every later call
 * hangs (only with the default in-memory database; AUDIT_PG=1 uses a real pool, where they run in order). They run last, so the wedge costs nothing; anything that stalls anyway stops the run with the rest listed as not run.
 */
const NEEDS_TWO_CONNECTIONS = new Set([
  'DELETE /api/customers/:customerId/visits/:visitId',
  'POST /api/holds/:id/slabs', // holdableLines reads the stock on the app's connection inside the hold's transaction
  'POST /api/holds/:id/swap'
]);

/** A route that can end the audit admin's own session or change their account goes last. */
/**
 * Purchasing is a story: a draft is made against the plan as it is, approved against the same plan, and only then does a new
 * supply order arrive (changing the plan) that the draft is linked to. A warehouse view is edited last, since that moves the plan too.
 */
const LATE = new Map<string, number>([
  ['POST /api/purchasing/scopes/:id/inbound', 8],
  ['PUT /api/purchasing/scopes/:id', 8],
  ['POST /api/purchasing/scopes/:id/incoming/:shipmentId/receipt', 8],
  ['POST /api/purchasing/drafts/:draftId/link', 16],
  ['POST /api/purchasing/drafts/:draftId/cancel', 18]
]);

/** Files whose write routes the single-call scan can't see (their paths are built from a template) but a story walks through. */
const COVERED_BY_STORY: Record<string, string> = { 'src/routes/customerSpsImport.ts': 'sps import' };

const AFFECTS_SESSION = /^\/api\/(auth|user|admin\/users|admin\/roles)(\/|$)/;

async function main() {
  const server = read('server.ts');
  const found = inlineWrites(server).map((f) => ({ ...f, source: 'server.ts' }));
  const coverage: Array<{ file: string; declared: number; found: number }> = [{ file: 'server.ts', declared: declaredWrites(server.replace(/\brouter\./g, 'r.')), found: found.length }];
  const seenFiles = new Set<string>();
  for (const { prefix, file } of mountedRouters(server)) {
    const p = path.join(root, file);
    if (!fs.existsSync(p)) continue;
    let text = fs.readFileSync(p, 'utf8');
    // One file holds both Team Files routers: the old /api/sales-dashboard one starts at its own function.
    if (file.endsWith('routes/teamFiles.ts')) { const at = text.indexOf('export function createLegacyTeamFilesRouter'); text = prefix === '/api/team-files' ? text.slice(0, at) : text.slice(at); }
    const mine = routerWrites(prefix, text).map((f) => ({ ...f, source: file }));
    found.push(...mine);
    if (!seenFiles.has(file)) { seenFiles.add(file); coverage.push({ file, declared: declaredWrites(text), found: mine.length }); }
  }
  // Registered by a helper (and one of them with a path built in a loop), which the scan of a mounted router can't see.
  for (const [method, route] of [
    ['POST', '/api/purchasing/scopes/:id/drafts'], ['POST', '/api/purchasing/drafts/:draftId/approve'],
    ['POST', '/api/purchasing/drafts/:draftId/cancel'], ['POST', '/api/purchasing/drafts/:draftId/link']
  ] as const) found.push({ method, route, source: 'src/purchasing/draftRoutes.ts', snippet: '' });
  const app = await bootAuditServer();
  const world = await seedWorld(app);
  const { routes, skipped } = plan(found.filter((f) => !storiesOnly && (!only || f.route.startsWith(only))), (field) => fieldValue(world, field));
  // Purchasing reads through a second connection inside its transactions: the in-memory database can't answer it (see auditWorld.ts).
  if (!process.env.AUDIT_PG) {
    for (const r of routes.filter((x) => x.route.startsWith('/api/purchasing/'))) skipped.push({ method: r.method, route: r.route, why: 'needs AUDIT_PG=1 (a real connection pool)' });
    routes.splice(0, routes.length, ...routes.filter((x) => !x.route.startsWith('/api/purchasing/')));
  }
  // Changes first, deletes after (so a delete can't take away what a later change needs), the audit admin's own session last.
  const rank = (r: WriteRoute) => (LATE.get(`${r.method} ${r.route}`) ?? 0) + (!process.env.AUDIT_PG && NEEDS_TWO_CONNECTIONS.has(`${r.method} ${r.route}`) ? 4 : 0) + Number(AFFECTS_SESSION.test(r.route)) * 2 + Number(r.method === 'DELETE');
  const depth = (r: WriteRoute) => r.route.split('/').length;
  // Among deletes the deeper ones go first (a visit before its customer); Array.sort is stable, so the rest keep the source's order.
  routes.sort((a: WriteRoute, b: WriteRoute) => rank(a) - rank(b) || (rank(a) % 2 === 1 ? depth(b) - depth(a) : 0));
  let wedgedAt = -1;
  const results: Array<{ method: string; route: string; asked: string; status: number; mongo: boolean; mongoOps: string[]; note: string; source: string }> = [];
  for (const r of routes) {
    const asked = fillParams(r.route.replace(/:([A-Za-z]+)\??/g, (m, name: string) => idFor(world, r.route, name) || m));
    if (process.env.AUDIT_VERBOSE) console.error(`> ${r.method} ${asked}`);
    if (r.route.startsWith('/api/accounting/')) await refreshVersions(app, world);
    if (r.route.startsWith('/api/holds/:id')) await refreshHoldVersion(app, world);
    if (r.route.startsWith('/api/purchasing/')) await refreshPurchasing(app, world);
    const override = (await stagedBody(app, r.method, r.route)) ?? bodyOverride(world, r.method, r.route);
    const a = await app.call(r.method, asked, r.method === 'DELETE' && !override ? undefined : (override ?? r.body));
    if (process.env.AUDIT_VERBOSE) console.error(`< ${a.status}`);
    if (r.method === 'POST' && r.route === '/api/sales-dashboard/upload' && a.status < 300) { try { const d = JSON.parse(a.text); world.ids.legacyFile = String(d._id ?? d.id ?? d.resource?._id ?? d.item?._id ?? ''); } catch { /* reported with the answer */ } }
    if (r.method === 'POST' && r.route === '/api/team-files' && a.status < 300) { try { const d = JSON.parse(a.text); world.ids.teamFile = String(d._id ?? d.id ?? d.file?._id ?? d.item?._id ?? ''); } catch { /* the answer is in the report */ } }
    if (r.method === 'POST' && r.route === '/api/purchasing/scopes/:id/drafts' && a.status < 300) { try { const d = JSON.parse(a.text); world.ids.draft = String(d._id ?? d.id ?? ''); } catch { /* the answer is in the report */ } }
    results.push({ method: r.method, route: r.route, asked, status: a.status, mongo: a.mongo, mongoOps: a.mongoOps, note: a.text.slice(0, 160), source: r.source });
    if (a.status === 504) { wedgedAt = routes.indexOf(r); break; }
  }
  const notRun = wedgedAt >= 0 ? routes.slice(wedgedAt + 1) : [];
  // Stories need the database to answer, so they run only when the sweep did not wedge it. Mongo calls in a story count like any other.
  const stories = wedgedAt < 0 && (!only || storiesOnly) ? await runStories(app, world, (n) => !storyName || n === storyName) : { steps: [], broken: [] };
  if (wedgedAt < 0 || process.env.AUDIT_PG) await app.close();

  const storyMongo = stories.steps.filter((x) => x.mongo);
  const needsPostgres = [...results.filter((r) => r.mongo), ...storyMongo.map((x) => ({ method: x.method, route: x.route, source: `story: ${x.story}`, status: x.status, mongo: true, mongoOps: x.mongoOps, asked: x.route, note: x.note }))];
  const otherErrors = results.filter((r) => r.status >= 500 && r.status !== 504 && !r.mongo);
  const guarded = results.filter((r) => [400, 401, 403, 404, 405, 409, 422].includes(r.status) && !r.mongo);
  const reached = results.filter((r) => r.status < 400 && !r.mongo);
  const storyRan = (name: string) => stories.steps.some((x) => x.story === name);
  const gaps = coverage.filter((c) => c.declared > c.found && !(COVERED_BY_STORY[c.file] && storyRan(COVERED_BY_STORY[c.file])));

  if (asJson) {
    console.log(JSON.stringify({ checked: results.length, needsPostgres, otherErrors, guarded: guarded.length, skipped, gaps, stories }, null, 2));
  } else {
    const seedFailed = world.report.filter((x) => !x.ok);
    console.log(`Seeded the audit's data: ${world.report.length - seedFailed.length} of ${world.report.length} steps${seedFailed.map((x) => `\n  could not seed ${x.step}: ${x.status} ${x.note}`).join('')}`);
    console.log(`Called ${results.length} write routes (Lambda mode, no MongoDB, every area on Postgres); ${reached.length} did their work (2xx/3xx).`);
    console.log(`\nStill reach for MongoDB: ${needsPostgres.length}`);
    for (const r of needsPostgres) console.log(`  ${r.status} ${r.method} ${r.route}  (${r.source})\n      Mongo calls: ${r.mongoOps.join(', ') || '(none counted — the answer named Mongo)'}`);
    console.log(`\nOther 5xx, no Mongo call made: ${otherErrors.length}`);
    for (const r of otherErrors) console.log(`  ${r.status} ${r.method} ${r.route}  (${r.source})  ${r.note.replace(/\s+/g, ' ').slice(0, 110)}`);
    console.log(`\nAnswered 4xx before doing anything (guard, missing data, bad body) — NOT tested any deeper: ${guarded.length}`);
    for (const r of guarded) console.log(`  ${r.status} ${r.method} ${r.route}  ${r.note.replace(/\s+/g, ' ').slice(0, 80)}`);
    const stalled = results.filter((r) => r.status === 504);
    if (stalled.length) {
      console.log(`\nStalled (no answer in time — the audit's one-connection database, not a Lambda fault, when the route reads through a second connection inside its transaction): ${stalled.length}`);
      for (const r of stalled) console.log(`  ${r.method} ${r.route}  (${r.source})`);
      if (notRun.length) console.log(`  The database is wedged after a stall, so ${notRun.length} routes after it were NOT run:\n${notRun.map((x) => `    ${x.method} ${x.route}`).join('\n')}`);
    }
    if (stories.steps.length) {
      const names = [...new Set(stories.steps.map((x) => x.story))];
      console.log(`\nStories (steps that expect an answer, not just "not a 500"): ${stories.steps.filter((x) => x.ok).length} of ${stories.steps.length} steps as expected, ${stories.broken.length} story step(s) broken`);
      for (const n of names) {
        const mine = stories.steps.filter((x) => x.story === n);
        const bad = mine.filter((x) => !x.ok);
        console.log(`  ${bad.length ? '✗' : '✓'} ${n}: ${mine.filter((x) => x.ok).length}/${mine.length}`);
        for (const b of bad) console.log(`      ✗ ${b.step} — ${b.method} ${b.route} answered ${b.status}, expected ${b.expected.join(' or ')}${b.mongo ? ' (reached MongoDB)' : ''}\n        ${b.note}`);
      }
    }
    console.log(`\nNever called: ${skipped.length}`);
    for (const s of skipped) console.log(`  ${s.method} ${s.route} — ${s.why}`);
    if (gaps.length) {
      console.log(`\nCoverage gaps (a file declares more write routes than the audit found — a nested router or a path built from a variable):`);
      for (const g of gaps) console.log(`  ${g.file}: declared ${g.declared}, found ${g.found}`);
    }
  }
  process.exit(needsPostgres.length ? 1 : 0); // process.exit also drops a wedged database's connection
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err); process.exit(2); });
}
