/**
 * Building the site for the front door (scripts/frontend-release.ts, 2026-12-20). A build that came from a developer's
 * checkout once carried `VITE_API_URL` (the local server) and only the owner's `.env` held the maps key, so the rules for
 * "what the live site is built with" and "what a good build / a live site looks like" are here, tested, and the script
 * only runs git, vite and S3.
 */

/** What the live site is built with, beside the maps key and map id taken from the local `.env`. */
export const LIVE_SITE_SETTINGS = {
  /** The live socket on the site's own domain: CloudFront sends /ws to the WebSocket API. */
  VITE_REALTIME_WS_URL: '/ws',
  /** Files we stored are served from here (src/utils/fileUrls.ts). */
  VITE_FILES_CDN_URL: 'https://d3jkh0nk0thmxp.cloudfront.net'
} as const;

/** Without these the site loads but its maps don't. They are the owner's, not in git. */
export const REQUIRED_FROM_ENV = ['VITE_GOOGLE_MAPS_API_KEY', 'VITE_GOOGLE_MAP_ID'] as const;

/** Never reaches a live build: it points the browser at one server instead of the site's own `/api`. */
export const NEVER_IN_LIVE_BUILD = ['VITE_API_URL'] as const;

/** `KEY=value` lines of a `.env` file (comments and blanks skipped, quotes around a value dropped). Only the text, no files. */
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).replace(/^export\s+/, '').trim();
    let value = line.slice(eq + 1).trim();
    if (/^(['"]).*\1$/.test(value) && value.length >= 2) value = value.slice(1, -1);
    out[key] = value;
  }
  return out;
}

/**
 * The environment `vite build` gets: the process's own PATH-style variables are kept by the caller, so this is only the
 * `VITE_*` part. The shell's setting beats the `.env` file; the live settings beat both; nothing in NEVER_IN_LIVE_BUILD is passed.
 */
export function releaseEnv(shell: Record<string, string | undefined>, dotenv: Record<string, string>): { env: Record<string, string>; missing: string[] } {
  const merged: Record<string, string> = {};
  for (const source of [dotenv, shell]) {
    for (const [k, v] of Object.entries(source)) if (k.startsWith('VITE_') && typeof v === 'string' && v !== '') merged[k] = v;
  }
  for (const k of NEVER_IN_LIVE_BUILD) delete merged[k];
  // A shell can name another files address (a test bucket); the socket path is always the site's own.
  const env: Record<string, string> = { ...merged, VITE_REALTIME_WS_URL: LIVE_SITE_SETTINGS.VITE_REALTIME_WS_URL, VITE_FILES_CDN_URL: merged.VITE_FILES_CDN_URL || LIVE_SITE_SETTINGS.VITE_FILES_CDN_URL };
  return { env, missing: REQUIRED_FROM_ENV.filter((k) => !env[k]) };
}

/** What can't be in a site that people sign in on: the local server, or a secret that was only meant for the server. */
export function bundleProblems(files: ReadonlyArray<{ key: string; text: string }>): string[] {
  const problems: string[] = [];
  const checks: Array<[RegExp, string]> = [
    [/https?:\/\/localhost:\d+\/api/, 'a call to a local server (localhost) — VITE_API_URL was in the build'],
    [/https?:\/\/127\.0\.0\.1:\d+\/api/, 'a call to a local server (127.0.0.1) — VITE_API_URL was in the build'],
    [/AKIA[0-9A-Z]{16}/, 'something that looks like an AWS access key id'],
    [/mongodb(\+srv)?:\/\/[^\s"']+@/, 'a MongoDB connection string with a password']
  ];
  for (const f of files) {
    if (!/\.(js|mjs|html|css)$/.test(f.key)) continue;
    for (const [re, why] of checks) if (re.test(f.text)) problems.push(`${f.key}: ${why}`);
  }
  return problems;
}

export type SmokeResult = { name: string; ok: boolean; detail: string };

/** One thing the live address must answer: a path, the status it must give, and optionally a word in the body. */
export type SmokeCheck = { name: string; path: string; status: number; bodyHas?: string; contentType?: RegExp };

export const SMOKE_CHECKS: readonly SmokeCheck[] = [
  { name: 'home page', path: '/', status: 200, bodyHas: '<div id="root">', contentType: /text\/html/ },
  { name: 'deep link opens the app', path: '/sales', status: 200, bodyHas: '<div id="root">', contentType: /text\/html/ },
  { name: 'API answers (signed out)', path: '/api/user/me', status: 401 },
  { name: 'health', path: '/api/health', status: 200, bodyHas: '"status":"ok"' },
  { name: 'Apple app-link file', path: '/.well-known/apple-app-site-association', status: 200, bodyHas: 'applinks', contentType: /json/ },
  { name: 'a missing file is a 404, not the app', path: '/assets/this-file-does-not-exist.js', status: 404 }
];

/** Compare what a check got with what it needs. */
export function judge(check: SmokeCheck, got: { status: number; contentType: string; body: string }): SmokeResult {
  const problems: string[] = [];
  if (got.status !== check.status) problems.push(`status ${got.status}, wanted ${check.status}`);
  if (check.bodyHas && !got.body.includes(check.bodyHas)) problems.push(`answer lacks ${check.bodyHas}`);
  if (check.contentType && !check.contentType.test(got.contentType)) problems.push(`content-type ${got.contentType || '(none)'}`);
  return { name: check.name, ok: problems.length === 0, detail: problems.join('; ') || `${got.status}` };
}

/** The `/assets/…` files an index.html loads, in the order it names them. */
export function assetsOf(indexHtml: string): string[] {
  return [...new Set([...indexHtml.matchAll(/(?:src|href)="\/(assets\/[^"?#]+)"/g)].map((m) => m[1]))];
}

/** True when the live index names exactly the files of the build that was uploaded: the deploy is what people now get. */
export function sameBuild(uploadedIndex: string, liveIndex: string): boolean {
  const a = assetsOf(uploadedIndex).join('|');
  return a !== '' && a === assetsOf(liveIndex).join('|');
}
