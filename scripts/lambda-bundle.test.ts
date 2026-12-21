/**
 * The deploy's build, run for real (no upload, no native packages): the check that would have caught every
 * "the deploy built something that can't start" before it reached AWS. esbuild takes about 3 s for all three.
 *
 * Each bundle is then loaded in its own Node process (not through vitest, which would hide a missing file), the
 * way Lambda's runtime loads `index.mjs`: it must start with nothing set and export a `handler`.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REALTIME_MAX_BYTES, buildCommit, bundle, bundleProblems, targetFor } from './lambda-deploy.ts';
import { LAZY_PACKAGES, lazyFileName } from './lambdaLazy.ts';
import type { Target } from './lambda-deploy.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const KINDS: Target['kind'][] = ['api', 'jobs', 'realtime'];

let work = '';
const built = new Map<Target['kind'], { dir: string; workers: string[] }>();

beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'lambda-bundle-test-'));
  for (const kind of KINDS) {
    const dir = path.join(work, kind);
    fs.mkdirSync(dir, { recursive: true });
    // Same as buildZip's package.json: the bundle is an ES module.
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
    const workers = await bundle(dir, targetFor(kind, 'ops', 'test').entry, { lazy: kind !== 'realtime' });
    built.set(kind, { dir, workers });
  }
}, 120_000);

afterAll(() => { if (work) fs.rmSync(work, { recursive: true, force: true }); });

describe('the three bundles the deploy uploads', () => {
  for (const kind of KINDS) {
    it(`${kind}: builds with nothing missing`, () => {
      const b = built.get(kind)!;
      expect(bundleProblems(b.dir, kind, b.workers)).toEqual([]);
    });

    it(`${kind}: starts with no settings and exports a handler function`, () => {
      const b = built.get(kind)!;
      // RUNTIME is unset on purpose: only a real Lambda warms up at load, and a bare import must start nothing.
      const out = execFileSync(process.execPath, ['--input-type=module', '-e',
        `const m = await import(${JSON.stringify(pathToFileURL(path.join(b.dir, 'index.mjs')).href)}); process.stdout.write(typeof m.handler);`
      ], { env: { PATH: process.env.PATH ?? '' }, timeout: 30_000, encoding: 'utf8' });
      expect(out).toBe('function');
    });

    it(`${kind}: names no path in this checkout (it would work here and fail on Lambda)`, () => {
      const b = built.get(kind)!;
      expect(fs.readFileSync(path.join(b.dir, 'index.mjs'), 'utf8').includes(ROOT)).toBe(false);
    });
  }

  it('API and jobs start the worker threads the server needs (PDF reading, spreadsheet parsing)', () => {
    for (const kind of ['api', 'jobs'] as const) {
      const { dir, workers } = built.get(kind)!;
      expect(workers, kind).toEqual(expect.arrayContaining(['src/utils/workbookParseWorker.ts', 'src/fuelman/pdfWorker.ts']));
      for (const w of workers) expect(fs.existsSync(path.join(dir, w.replace(/\.ts$/, '.mjs'))), w).toBe(true);
    }
  });

  it('the API bundle, started as a Lambda starts it, loads none of the lazily loaded packages', () => {
    const { dir } = built.get('api')!;
    // A cold start's own settings (everything on Postgres, which isn't there: the warm-up fails fast and says so on stderr).
    const areas = ['CUSTOMERS', 'DELIVERIES', 'PAYMENTS', 'CHECKIN', 'DAILY_REPORTS', 'CARD_RECEIPTS', 'LOST_SALES', 'INVENTORY', 'HOLDS', 'FUELMAN', 'ACCOUNTING', 'SUPPLIERS', 'SETTINGS', 'STAFF', 'TYPES', 'SMALL', 'PERMITS'];
    const env = {
      PATH: process.env.PATH ?? '', RUNTIME: 'lambda', MODULE: 'sales', NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40),
      DATABASE_URL: 'postgres://u:p@127.0.0.1:1/none', ANTHROPIC_API_KEY: 'sk-test', CLOUDINARY_CLOUD_NAME: 'c', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's',
      ...Object.fromEntries(areas.map((a) => [`DB_${a}`, 'postgres']))
    };
    // Node's own modules for sharp and pdf.js are next to the real bundle; this one borrows them from the checkout.
    fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
    for (const p of ['sharp', 'pdfjs-dist']) {
      const link = path.join(dir, 'node_modules', p);
      if (!fs.existsSync(link)) fs.symlinkSync(path.join(ROOT, 'node_modules', p), link);
    }
    const out = execFileSync(process.execPath, ['--enable-source-maps', '--input-type=module', '-e',
      `import { createRequire } from 'node:module';
       await import(${JSON.stringify(pathToFileURL(path.join(dir, 'index.mjs')).href)});
       const cache = createRequire(import.meta.url).cache;
       process.stdout.write('\\nLAZY ' + JSON.stringify(Object.keys(cache).filter((k) => k.includes('/lazy/'))));
       process.exit(0);`
    ], { env, timeout: 60_000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    // The server logs its own start-up lines to stdout too; the answer is the last line.
    expect(JSON.parse(out.trim().split('\n').at(-1)!.replace(/^LAZY /, ''))).toEqual([]);
  });

  it('realtime never takes in server.ts, so a connection storm after a deploy pays a small cold start', () => {
    const size = (k: Target['kind']) => fs.statSync(path.join(built.get(k)!.dir, 'index.mjs')).size;
    expect(size('realtime')).toBeLessThan(REALTIME_MAX_BYTES);
    // Since the API bundle shed its lazily loaded packages (2026-12-21) it is only about twice realtime's size, so check the content:
    // a line only server.ts writes.
    expect(fs.readFileSync(path.join(built.get('realtime')!.dir, 'index.mjs'), 'utf8')).not.toContain('Start-up fatal error');
    expect(fs.readFileSync(path.join(built.get('api')!.dir, 'index.mjs'), 'utf8')).toContain('Start-up fatal error');
  });
});

describe('the commit stamped into a bundle', () => {
  it('is a short sha, with +dirty for uncommitted changes (or "unknown" with no git)', () => {
    expect(buildCommit()).toMatch(/^([0-9a-f]{7}(\+dirty)?|unknown)$/);
    expect(buildCommit(os.tmpdir())).toBe('unknown');
  });

  it('is in the API and jobs bundles, where /api/health reads it, and a bare import of the app code still sees none', () => {
    for (const kind of ['api', 'jobs'] as const) {
      const text = fs.readFileSync(path.join(built.get(kind)!.dir, 'index.mjs'), 'utf8');
      expect(text.includes(JSON.stringify(buildCommit())), kind).toBe(true);
    }
  });
});

describe('bundleProblems', () => {
  const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-problems-'));
  /** The lazily loaded packages an API or jobs bundle must carry. */
  const withLazy = (dir: string) => {
    fs.mkdirSync(path.join(dir, 'lazy'), { recursive: true });
    for (const { name } of LAZY_PACKAGES) fs.writeFileSync(path.join(dir, 'lazy', lazyFileName(name)), 'module.exports = {};');
    return dir;
  };

  it('says so when the entry was not built', () => {
    const dir = temp();
    expect(bundleProblems(dir, 'api', [])).toEqual(['api: index.mjs was not built']);
    fs.rmSync(dir, { recursive: true });
  });

  it('names a worker that was started but not built', () => {
    const dir = withLazy(temp());
    fs.writeFileSync(path.join(dir, 'index.mjs'), 'export const handler = () => {};');
    const problems = bundleProblems(dir, 'api', ['src/x/someWorker.ts']);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('src/x/someWorker.ts');
    fs.rmSync(dir, { recursive: true });
  });

  it('flags a realtime bundle that has grown past the budget', () => {
    const dir = temp();
    fs.writeFileSync(path.join(dir, 'index.mjs'), Buffer.alloc(REALTIME_MAX_BYTES + 1));
    expect(bundleProblems(dir, 'realtime', [])[0]).toContain('server.ts');
    withLazy(dir);
    expect(bundleProblems(dir, 'api', [])).toEqual([]); // the same size is fine for the API
    fs.rmSync(dir, { recursive: true });
  });

  it('names each lazily loaded package missing from an API or jobs bundle (its first use would fail), never from realtime', () => {
    const dir = withLazy(temp());
    fs.writeFileSync(path.join(dir, 'index.mjs'), 'export const handler = () => {};');
    fs.rmSync(path.join(dir, 'lazy', 'xlsx.cjs'));
    expect(bundleProblems(dir, 'jobs', [])).toEqual(['jobs: xlsx was not built to lazy/xlsx.cjs (the first use would fail)']);
    expect(bundleProblems(dir, 'realtime', [])).toEqual([]);
    fs.rmSync(dir, { recursive: true });
  });

  it('flags a bundle that names its source map (every cold start would read it)', () => {
    const dir = withLazy(temp());
    fs.writeFileSync(path.join(dir, 'index.mjs'), 'export const handler = () => {};\n//# sourceMappingURL=index.mjs.map\n');
    expect(bundleProblems(dir, 'api', [])).toEqual(['api: index.mjs names its source map, so every cold start would read it (SOURCE_MAPS)']);
    fs.rmSync(dir, { recursive: true });
  });
});
