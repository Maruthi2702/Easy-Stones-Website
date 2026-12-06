/**
 * Finding the write routes (POST / PUT / PATCH / DELETE) in the source and making a request body each one would read —
 * the pure half of scripts/lambda-postgres-audit-writes.ts, so it can be tested. Nothing here touches a database.
 *
 * A route that is sent `{}` answers 400 before it reads anything, which tells the audit nothing. So the body is built
 * from what the handler's own code reads off `req.body` (`req.body.name`, `const { a, b } = req.body`), each field filled
 * with a plausible value for its name. A route that still answers 4xx is simply not deep-tested: the report counts them.
 */

export type WriteMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type WriteRoute = { method: WriteMethod; route: string; source: string; body: Record<string, unknown> };

/** Routes the audit never calls, with why: they start real work against the outside world or are not the app's own. */
export const SKIPPED: ReadonlyArray<{ prefix: string; why: string }> = [
  { prefix: '/api/internal', why: 'the Render ↔ Lambda relay, not an app route' },
  { prefix: '/api/permits', why: 'a pull reads county websites' },
  { prefix: '/api/debug', why: 'debug helpers' },
  { prefix: '/api/migrate-collection', why: 'one-time Mongo migration' },
  { prefix: '/api/assistant/turn', why: 'calls the Anthropic API (the "model unreachable" story asks it, with the model switched off)' },
  { prefix: '/api/card-receipts/scan', why: 'calls the Anthropic API (the "model unreachable" story asks it, with the model switched off)' },
  { prefix: '/api/push-send', why: 'sends phone pushes' },
  { prefix: '/api/contact', why: 'sends the contact-form email' }
];

export function skipReason(route: string): string | null {
  const hit = SKIPPED.find((s) => route === s.prefix || route.startsWith(`${s.prefix}/`));
  return hit ? hit.why : null;
}

const DECLARATION = /\b(app|router)\.(post|put|patch|delete)\(\s*(\[[^\]]*\]|'[^']*'|"[^"]*"|`[^`]*`)/g;

/** The `/api/...` strings in one declaration's path argument (a string or an array of strings). */
export function pathsOf(arg: string): string[] {
  return [...arg.matchAll(/['"`]([^'"`]*)['"`]/g)].map((m) => m[1]).filter((p) => p.startsWith('/') && !p.includes('${'));
}

/** How many write routes the source declares (a route with several paths counts once). */
export function declaredWrites(text: string): number {
  return [...text.matchAll(DECLARATION)].length;
}

type Found = { method: WriteMethod; route: string; snippet: string };

function declarations(text: string, owner: 'app' | 'router'): Array<{ method: WriteMethod; paths: string[]; snippet: string }> {
  const all = [...text.matchAll(new RegExp(DECLARATION.source, 'g'))];
  // A handler's code runs until the next declaration of any method.
  const starts = [...text.matchAll(/\b(?:app|router)\.(?:get|post|put|patch|delete|use)\(/g)].map((m) => m.index ?? 0);
  return all.filter((m) => m[1] === owner).map((m) => {
    const at = m.index ?? 0;
    const next = starts.find((s) => s > at) ?? text.length;
    return { method: m[2].toUpperCase() as WriteMethod, paths: pathsOf(m[3]), snippet: text.slice(at, Math.min(next, at + 12000)) };
  });
}

/** Write routes written straight into server.ts. */
export function inlineWrites(server: string): Found[] {
  return declarations(server, 'app').flatMap((d) => d.paths.filter((p) => p.startsWith('/api/')).map((route) => ({ method: d.method, route, snippet: d.snippet })));
}

/** Write routes of a router file mounted at `prefix` (`/api` for the ones that carry their own paths). */
export function routerWrites(prefix: string, text: string): Found[] {
  return declarations(text, 'router').flatMap((d) => d.paths.map((p) => ({ method: d.method, route: `${prefix}${p === '/' ? '' : p}`, snippet: d.snippet })));
}

const NAME = /^[A-Za-z_]\w*$/;

/** The body fields a handler's code reads. */
export function bodyFieldsOf(snippet: string): string[] {
  const names = new Set<string>();
  for (const m of snippet.matchAll(/\breq\.body\??\.([A-Za-z_]\w*)/g)) names.add(m[1]);
  for (const m of snippet.matchAll(/\{([^{}]*)\}\s*=\s*\(?\s*req\.body\b/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().replace(/^\.\.\./, '').split(/[:=]/)[0].trim();
      if (NAME.test(name) && !part.trim().startsWith('...')) names.add(name);
    }
  }
  if (/=\s*(?:\(\s*)?req\.body\b/.test(snippet)) {
    for (const m of snippet.matchAll(/\bbody\??\.([A-Za-z_]\w*)/g)) names.add(m[1]);
  }
  return [...names].slice(0, 25);
}

const LISTY = /(ids|list|items|rows|lines|entries|files|urls|names|emails|tags|branches|reps|users|customers|contacts|visits|stops|slabs|permissions|roles|locations|columns|attachments|photos|images)$/i;

/** A plausible value for a body field of this name. */
export function valueFor(name: string): unknown {
  if (LISTY.test(name)) return [];
  if (/^(is|has|can|should|confirm|force|replace|active|enabled|keep|skip|dry)([A-Z_]|$)/.test(name)) return true;
  if (/(^|[a-z])Id$|^id$|^_id$/.test(name)) return 'aaaaaaaaaaaaaaaaaaaaaaaa';
  if (/email/i.test(name)) return 'audit@example.test';
  if (/month/i.test(name)) return '2026-12';
  if (/year/i.test(name)) return 2026;
  if (/date|day|^on$|^from$|^to$|until|since/i.test(name)) return '2026-12-01';
  if (/amount|total|qty|quantity|count|price|cents|limit|slabs|sqft|miles|days|weeks|number|index|order/i.test(name)) return 5;
  if (/phone/i.test(name)) return '2065550100';
  if (/password/i.test(name)) return 'Audit-Password-12345';
  return 'x';
}

/** `known` may know a better value for a field (an id that exists in the audit's seeded data); otherwise the name decides. */
export function bodyFor(snippet: string, known?: (field: string) => unknown): Record<string, unknown> {
  return Object.fromEntries(bodyFieldsOf(snippet).map((f) => [f, known?.(f) ?? valueFor(f)]));
}

/** The write routes a mounted router and the server's own declarations make, each with the body to try; the skipped ones apart. */
export function plan(found: Array<Found & { source: string }>, known?: (field: string) => unknown): { routes: WriteRoute[]; skipped: Array<{ method: WriteMethod; route: string; why: string }> } {
  const routes: WriteRoute[] = [];
  const skipped: Array<{ method: WriteMethod; route: string; why: string }> = [];
  const seen = new Set<string>();
  for (const f of found) {
    const key = `${f.method} ${f.route}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const why = skipReason(f.route);
    if (why) skipped.push({ method: f.method, route: f.route, why });
    else routes.push({ method: f.method, route: f.route, source: f.source, body: bodyFor(f.snippet, known) });
  }
  return { routes, skipped };
}
