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
    const workers = await bundle(dir, targetFor(kind, 'ops', 'test').entry);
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

  it('realtime never takes in server.ts, so a connection storm after a deploy pays a small cold start', () => {
    const size = (k: Target['kind']) => fs.statSync(path.join(built.get(k)!.dir, 'index.mjs')).size;
    expect(size('realtime')).toBeLessThan(REALTIME_MAX_BYTES);
    expect(size('realtime')).toBeLessThan(size('api') / 2);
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

  it('says so when the entry was not built', () => {
    const dir = temp();
    expect(bundleProblems(dir, 'api', [])).toEqual(['api: index.mjs was not built']);
    fs.rmSync(dir, { recursive: true });
  });

  it('names a worker that was started but not built', () => {
    const dir = temp();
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
    expect(bundleProblems(dir, 'api', [])).toEqual([]); // the same size is fine for the API
    fs.rmSync(dir, { recursive: true });
  });
});
