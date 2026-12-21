/**
 * Times the API bundle's cold start on this computer (2026-12-21): what Lambda's init does with index.mjs, minus the
 * network (no Secrets Manager; Postgres points at a closed port, so the warm-up fails at once instead of connecting).
 * It runs with `--enable-source-maps`, like the functions. Each run is a new Node process, so every one is cold.
 *
 *   node scripts/lambda-coldstart.ts                        builds this checkout, then 7 runs
 *   node scripts/lambda-coldstart.ts --build-dir /tmp/b     times an existing build (e.g. one of main, to compare)
 *   --runs 11  --module ops
 *
 * Prints the median, fastest and slowest load, the bundle's size and any lazily loaded package (scripts/lambdaLazy.ts)
 * that was loaded during the start — there should be none. A Lambda (arm64, about one vCPU) is a few times slower than a
 * laptop: compare two builds here, and read the real figure from the `t = "init"` log line after a deploy.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const AREAS = ['CUSTOMERS', 'DELIVERIES', 'PAYMENTS', 'CHECKIN', 'DAILY_REPORTS', 'CARD_RECEIPTS', 'LOST_SALES', 'INVENTORY', 'HOLDS', 'FUELMAN', 'ACCOUNTING', 'SUPPLIERS', 'SETTINGS', 'STAFF', 'TYPES', 'SMALL', 'PERMITS'];

export function median(values: number[]): number {
  if (!values.length) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The settings a cold start runs with, minus anything that would reach the network. */
export function coldStartEnv(module: string, base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return {
    PATH: base.PATH ?? '', RUNTIME: 'lambda', MODULE: module, NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40),
    DATABASE_URL: 'postgres://u:p@127.0.0.1:1/none', REALTIME_MODE: 'websocket',
    ...Object.fromEntries(AREAS.map((a) => [`DB_${a}`, 'postgres']))
  };
}

/** One cold start in a new process: how long `import(index.mjs)` took (the warm-up included) and what it loaded lazily. */
export function timeOnce(dir: string, module = 'sales'): { ms: number; lazyLoaded: string[] } {
  const script = `
    import { createRequire } from 'node:module';
    console.log = console.warn = console.error = () => {};
    const began = performance.now();
    await import(${JSON.stringify(pathToFileURL(path.join(dir, 'index.mjs')).href)});
    const ms = performance.now() - began;
    const lazyLoaded = Object.keys(createRequire(import.meta.url).cache).filter((k) => k.includes('/lazy/')).map((k) => k.split('/lazy/')[1]);
    process.stdout.write('\\nCOLD ' + JSON.stringify({ ms, lazyLoaded }));
    process.exit(0);`;
  const out = execFileSync(process.execPath, ['--enable-source-maps', '--input-type=module', '-e', script], { env: coldStartEnv(module), encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(out.trim().split('\n').at(-1)!.replace(/^COLD /, ''));
}

export type ColdStartSummary = { build: string; module: string; runs: number; medianMs: number; fastestMs: number; slowestMs: number; indexMb: number; lazyLoadedAtStart: string[] };

/** The command: `args` as on the command line; builds this checkout unless `--build-dir` names a build. */
/** The API bundle of this checkout, as the deploy builds it. */
export async function buildThisCheckout(dir: string): Promise<void> {
  const { bundle } = await import('./lambda-deploy.ts');
  await bundle(dir, 'src/lambda/handler.ts');
}

export async function main(args: string[], time: typeof timeOnce = timeOnce, buildInto: (dir: string) => Promise<void> = buildThisCheckout): Promise<ColdStartSummary> {
  const valueOf = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const runs = Math.max(1, Number(valueOf('--runs') ?? 7) || 7);
  const module = valueOf('--module') ?? 'sales';
  let dir = valueOf('--build-dir');
  if (!dir) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lambda-coldstart-'));
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
    await buildInto(dir);
  }
  // sharp and pdf.js stay real packages next to the bundle; borrow this checkout's.
  fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
  for (const p of ['sharp', 'pdfjs-dist']) {
    const link = path.join(dir, 'node_modules', p);
    if (!fs.existsSync(link) && fs.existsSync(path.join(ROOT, 'node_modules', p))) fs.symlinkSync(path.join(ROOT, 'node_modules', p), link);
  }
  const times: number[] = [];
  let lazyLoaded: string[] = [];
  for (let i = 0; i < runs; i++) {
    const r = time(dir, module);
    times.push(r.ms);
    lazyLoaded = [...new Set([...lazyLoaded, ...r.lazyLoaded])];
  }
  const size = fs.statSync(path.join(dir, 'index.mjs')).size;
  return {
    build: dir, module, runs, medianMs: Math.round(median(times)), fastestMs: Math.round(Math.min(...times)), slowestMs: Math.round(Math.max(...times)),
    indexMb: Number((size / 1024 / 1024).toFixed(1)), lazyLoadedAtStart: lazyLoaded
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((summary) => { console.log(JSON.stringify(summary, null, 2)); })
    .catch((err) => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1; });
}
