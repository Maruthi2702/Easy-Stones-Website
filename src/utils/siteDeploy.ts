/**
 * Putting the built site (`dist/`) in the front door's bucket (src/lambda/README.md, "Front door"). Every rule
 * here is what the Render server does for the same files (server.ts, "Serve React production build"), so the
 * site behaves the same from either place; scripts/frontend-deploy.ts only reads files and calls S3.
 */
import { appSiteAssociation } from './appLinks.ts';

/** Files whose name stays the same across builds: checked again every time, uploaded LAST, `index.html` very last. */
export const ENTRY_FILES = ['sw.js', 'registerSW.js', 'manifest.webmanifest', 'index.html'] as const;

/** Apple reads this from the site itself. It has no extension, and the server builds it from `appSiteAssociation()`. */
export const ASSOCIATION_KEY = '.well-known/apple-app-site-association';

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', json: 'application/json', map: 'application/json', webmanifest: 'application/manifest+json',
  txt: 'text/plain; charset=utf-8', xml: 'application/xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', pdf: 'application/pdf',
  mp4: 'video/mp4', webm: 'video/webm', wasm: 'application/wasm'
};

export function contentTypeFor(key: string): string {
  if (key === ASSOCIATION_KEY) return 'application/json';
  const ext = key.includes('.') ? key.slice(key.lastIndexOf('.') + 1).toLowerCase() : '';
  return TYPES[ext] ?? 'application/octet-stream';
}

/** `/assets/*` carries a content hash: a year, immutable. The entry files: always checked. Apple's file: an hour. The rest: a day, as the server serves `public/`. */
export function cacheControlFor(key: string): string {
  if (key.startsWith('assets/')) return 'public, max-age=31536000, immutable';
  if ((ENTRY_FILES as readonly string[]).includes(key)) return 'no-cache, must-revalidate';
  if (key.startsWith('.well-known/')) return 'public, max-age=3600';
  return 'public, max-age=86400';
}

export type PlannedFile = { key: string; contentType: string; cacheControl: string; stage: 1 | 2 | 3 };

/** Things a build folder can hold that must never reach a public bucket. */
export const isJunk = (key: string): boolean => /(^|\/)(\.DS_Store|Thumbs\.db|\.env[^/]*|\.git[^/]*)$/.test(key);

/**
 * What to upload and in which order. A page opened mid-deploy asks for files by name: the new `assets/*` go first
 * (nothing points at them yet), then the other files, then the entry files that name them, `index.html` last. So a
 * visitor sees the old site or the new one, never a page whose chunks are missing.
 */
export function planSite(keys: readonly string[]): PlannedFile[] {
  const all = [...new Set([...keys.filter((k) => !isJunk(k)), ASSOCIATION_KEY])];
  const entryRank = (k: string) => (ENTRY_FILES as readonly string[]).indexOf(k);
  const stage = (k: string): 1 | 2 | 3 => (entryRank(k) >= 0 ? 3 : k.startsWith('assets/') ? 1 : 2);
  return all
    .map((key) => ({ key, contentType: contentTypeFor(key), cacheControl: cacheControlFor(key), stage: stage(key) }))
    .sort((a, b) => a.stage - b.stage || (a.stage === 3 ? entryRank(a.key) - entryRank(b.key) : a.key.localeCompare(b.key)));
}

export function associationBody(): string {
  return JSON.stringify(appSiteAssociation());
}

/** Problems with a build that should stop the upload. Empty = fine. */
export function buildProblems(keys: readonly string[], indexHtml: string | undefined): string[] {
  const problems: string[] = [];
  if (!keys.length) return ['the build folder is empty — run `npm run build` first'];
  if (indexHtml === undefined) return ['there is no index.html in the build folder'];
  const have = new Set(keys);
  const wanted = new Set([...indexHtml.matchAll(/(?:src|href)="\/(assets\/[^"?#]+)"/g)].map((m) => m[1]));
  if (!wanted.size) problems.push('index.html names no files under /assets — it does not look like a Vite build');
  for (const key of wanted) if (!have.has(key)) problems.push(`index.html needs ${key}, which is not in the build folder`);
  return problems;
}

/**
 * Old build files that can go: not in this build and older than `keepDays` (a tab opened before the deploy may
 * still ask for its chunks; the Render server drops them at once, which `lazyRetry` copes with, so this is generous).
 */
export function oldKeys(existing: ReadonlyArray<{ key: string; modifiedMs: number }>, keep: ReadonlySet<string>, nowMs: number, keepDays = 14): string[] {
  const cutoff = nowMs - keepDays * 24 * 60 * 60 * 1000;
  return existing.filter((o) => !keep.has(o.key) && o.modifiedMs < cutoff).map((o) => o.key);
}
