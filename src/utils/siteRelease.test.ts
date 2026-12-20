import { describe, expect, it } from 'vitest';
import { LIVE_SITE_SETTINGS, SMOKE_CHECKS, assetsOf, bundleProblems, judge, parseDotEnv, releaseEnv, sameBuild } from './siteRelease.ts';

describe('parseDotEnv', () => {
  it('reads KEY=value lines, skips comments and blanks, drops quotes and "export"', () => {
    expect(parseDotEnv('# c\n\nA=1\nexport B="two words"\nC=\'x\'\n=bad\nD = spaced \nE=a=b\r\n')).toEqual({ A: '1', B: 'two words', C: 'x', D: 'spaced', E: 'a=b' });
  });
  it('keeps a lone quote character', () => { expect(parseDotEnv('Q="')).toEqual({ Q: '"' }); });
});

describe('releaseEnv', () => {
  const dot = { VITE_API_URL: 'http://localhost:3000', VITE_GOOGLE_MAPS_API_KEY: 'k', VITE_GOOGLE_MAP_ID: 'm', DATABASE_URL: 'secret', OTHER: '1' };
  it('passes only VITE_ settings, never VITE_API_URL, and adds the live ones', () => {
    const { env, missing } = releaseEnv({}, dot);
    expect(missing).toEqual([]);
    expect(env).toEqual({ VITE_GOOGLE_MAPS_API_KEY: 'k', VITE_GOOGLE_MAP_ID: 'm', ...LIVE_SITE_SETTINGS });
  });
  it('lets the shell beat the file, and a shell VITE_API_URL is dropped too', () => {
    const { env } = releaseEnv({ VITE_GOOGLE_MAPS_API_KEY: 'shell', VITE_API_URL: 'http://x' }, dot);
    expect(env.VITE_GOOGLE_MAPS_API_KEY).toBe('shell');
    expect(env.VITE_API_URL).toBeUndefined();
  });
  it('always uses the site\'s own socket path, but takes another files address from the shell', () => {
    const { env } = releaseEnv({ VITE_REALTIME_WS_URL: 'wss://other/x', VITE_FILES_CDN_URL: 'https://files.test' }, dot);
    expect(env.VITE_REALTIME_WS_URL).toBe('/ws');
    expect(env.VITE_FILES_CDN_URL).toBe('https://files.test');
  });
  it('says which of the maps settings are missing, and ignores empty values', () => {
    expect(releaseEnv({ VITE_GOOGLE_MAP_ID: '' }, { VITE_GOOGLE_MAPS_API_KEY: 'k' }).missing).toEqual(['VITE_GOOGLE_MAP_ID']);
    expect(releaseEnv({}, {}).missing).toEqual(['VITE_GOOGLE_MAPS_API_KEY', 'VITE_GOOGLE_MAP_ID']);
  });
});

describe('bundleProblems', () => {
  it('passes a clean build and ignores files that are not code', () => {
    expect(bundleProblems([{ key: 'assets/a.js', text: 'fetch("/api/x")' }, { key: 'logo.png', text: 'http://localhost:3000/api AKIAABCDEFGHIJKLMNOP' }])).toEqual([]);
  });
  it('names the file and the reason for each leak', () => {
    const out = bundleProblems([
      { key: 'assets/a.js', text: 'x="http://localhost:3000/api/y"' },
      { key: 'assets/b.js', text: 'http://127.0.0.1:5000/api' },
      { key: 'assets/c.js', text: 'AKIAABCDEFGHIJKLMNOP' },
      { key: 'index.html', text: 'mongodb+srv://user:pw@cluster/db' }
    ]);
    expect(out).toHaveLength(4);
    expect(out[0]).toContain('assets/a.js');
    expect(out[3]).toContain('MongoDB');
  });
});

describe('judge', () => {
  const home = SMOKE_CHECKS[0];
  it('passes the answer a check wants', () => {
    expect(judge(home, { status: 200, contentType: 'text/html; charset=utf-8', body: '<div id="root"></div>' })).toEqual({ name: 'home page', ok: true, detail: '200' });
  });
  it('lists every way an answer is wrong', () => {
    const r = judge(home, { status: 502, contentType: '', body: 'oops' });
    expect(r.ok).toBe(false);
    expect(r.detail).toContain('status 502, wanted 200');
    expect(r.detail).toContain('lacks');
    expect(r.detail).toContain('(none)');
  });
  it('a signed-out API call must be a 401 and a missing asset a 404', () => {
    expect(judge(SMOKE_CHECKS[2], { status: 401, contentType: 'application/json', body: '' }).ok).toBe(true);
    expect(judge(SMOKE_CHECKS[5], { status: 200, contentType: 'text/html', body: '<div id="root">' }).ok).toBe(false);
  });
});

describe('sameBuild', () => {
  const idx = (h: string) => `<script src="/assets/index-${h}.js"></script><link href="/assets/index-${h}.css" rel="stylesheet">`;
  it('is true only when the live index names the same files', () => {
    expect(assetsOf(idx('a'))).toEqual(['assets/index-a.js', 'assets/index-a.css']);
    expect(sameBuild(idx('a'), idx('a'))).toBe(true);
    expect(sameBuild(idx('a'), idx('b'))).toBe(false);
    expect(sameBuild('<html></html>', '<html></html>')).toBe(false);
  });
});
