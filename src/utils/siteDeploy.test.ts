import { describe, expect, it } from 'vitest';
import { ASSOCIATION_KEY, associationBody, buildProblems, cacheControlFor, contentTypeFor, isJunk, oldKeys, planSite } from './siteDeploy.ts';
import { appSiteAssociation } from './appLinks.ts';

describe('how each file is served', () => {
  it('caches hashed build files for a year and never lets the entry files go stale', () => {
    expect(cacheControlFor('assets/index-abc123.js')).toBe('public, max-age=31536000, immutable');
    for (const entry of ['index.html', 'sw.js', 'registerSW.js', 'manifest.webmanifest']) expect(cacheControlFor(entry)).toBe('no-cache, must-revalidate');
  });

  it('gives the other files a day (as the server does for public/) and Apple’s file an hour', () => {
    expect(cacheControlFor('favicon.png')).toBe('public, max-age=86400');
    expect(cacheControlFor('images/login/slab.jpg')).toBe('public, max-age=86400');
    expect(cacheControlFor('workbox-1a2b3c.js')).toBe('public, max-age=86400');
    expect(cacheControlFor(ASSOCIATION_KEY)).toBe('public, max-age=3600');
  });

  it('names the types a browser is strict about', () => {
    expect(contentTypeFor('assets/app.js')).toBe('text/javascript; charset=utf-8');
    expect(contentTypeFor('assets/app.css')).toBe('text/css; charset=utf-8');
    expect(contentTypeFor('manifest.webmanifest')).toBe('application/manifest+json');
    expect(contentTypeFor('assets/Inter.woff2')).toBe('font/woff2');
    expect(contentTypeFor('icons/logo.SVG')).toBe('image/svg+xml');
    expect(contentTypeFor(ASSOCIATION_KEY)).toBe('application/json');
    expect(contentTypeFor('mystery')).toBe('application/octet-stream');
  });
});

describe('the upload order', () => {
  const plan = planSite(['index.html', 'sw.js', 'assets/b.js', 'assets/a.css', 'favicon.png', 'registerSW.js', 'manifest.webmanifest', 'images/x.png']);
  const order = plan.map((p) => p.key);

  it('sends the new build files first, then the rest, then the files that name them, index.html last', () => {
    expect(order.slice(0, 2)).toEqual(['assets/a.css', 'assets/b.js']);
    expect(order[order.length - 1]).toBe('index.html');
    expect(order.slice(-4)).toEqual(['sw.js', 'registerSW.js', 'manifest.webmanifest', 'index.html']);
    expect(plan.map((p) => p.stage)).toEqual([...plan.map((p) => p.stage)].sort());
  });

  it('adds Apple’s association file, made from the one list the server uses', () => {
    expect(order).toContain(ASSOCIATION_KEY);
    expect(JSON.parse(associationBody())).toEqual(appSiteAssociation());
  });

  it('never uploads editor or secret leftovers', () => {
    for (const junk of ['.DS_Store', 'assets/.DS_Store', '.env', '.env.production', '.git', 'Thumbs.db']) expect(isJunk(junk)).toBe(true);
    expect(planSite(['index.html', '.DS_Store', '.env.local']).map((p) => p.key)).toEqual([ASSOCIATION_KEY, 'index.html']);
    expect(isJunk('.well-known/apple-app-site-association')).toBe(false);
  });
});

describe('checking a build before it goes up', () => {
  const html = '<script type="module" src="/assets/index-abc.js"></script><link rel="stylesheet" href="/assets/index-def.css">';

  it('passes a build whose page finds all its files', () => {
    expect(buildProblems(['index.html', 'assets/index-abc.js', 'assets/index-def.css'], html)).toEqual([]);
  });

  it('stops an empty folder, a missing index.html and a page naming files that are not there', () => {
    expect(buildProblems([], undefined)[0]).toMatch(/empty/);
    expect(buildProblems(['assets/x.js'], undefined)[0]).toMatch(/no index\.html/);
    expect(buildProblems(['index.html', 'assets/index-abc.js'], html)).toEqual(['index.html needs assets/index-def.css, which is not in the build folder']);
  });

  it('does not take a page with no build files for a build', () => {
    expect(buildProblems(['index.html'], '<html></html>')[0]).toMatch(/does not look like a Vite build/);
  });
});

describe('clearing out old builds', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = Date.UTC(2026, 11, 5);
  const existing = [
    { key: 'assets/new.js', modifiedMs: now },
    { key: 'assets/last-week.js', modifiedMs: now - 7 * DAY },
    { key: 'assets/old.js', modifiedMs: now - 30 * DAY },
    { key: 'favicon.png', modifiedMs: now - 90 * DAY },
  ];

  it('removes only what this build lacks and is older than two weeks', () => {
    expect(oldKeys(existing, new Set(['assets/new.js', 'assets/old.js', 'favicon.png']), now)).toEqual([]);
    expect(oldKeys(existing, new Set(['assets/new.js', 'favicon.png']), now)).toEqual(['assets/old.js']);
    expect(oldKeys(existing, new Set(['assets/new.js']), now)).toEqual(['assets/old.js', 'favicon.png']);
  });

  it('keeps last week’s chunks for a tab that was open during the deploy', () => {
    expect(oldKeys(existing, new Set(), now)).not.toContain('assets/last-week.js');
  });
});
