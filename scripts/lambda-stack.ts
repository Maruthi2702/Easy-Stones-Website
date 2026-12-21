/**
 * Turns a Lambda stack trace back into source lines (2026-12-21).
 *
 * The bundle no longer names its source map (scripts/lambda-deploy.ts SOURCE_MAPS: reading it cost every cold start
 * about 40%), so CloudWatch shows `index.mjs:12:3456` and `lazy/xlsx.cjs:3:120`. Paste such a trace here and it reads
 * them with the maps of a build of the same commit (the `commit` that `/api/health` gives, checked out here):
 *
 *   pbpaste | node scripts/lambda-stack.ts                 builds this checkout to a temporary folder and uses its maps
 *   node scripts/lambda-stack.ts --build-dir /tmp/b < err  uses an earlier build (`lambda-deploy.ts --zip-only --out /tmp/b`)
 *
 * Lines it can't place are printed as they came.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SourceMap } from 'node:module';
import { fileURLToPath } from 'node:url';

type Lookup = (file: string) => SourceMap | null;

/** `index.mjs` or `lazy/<name>.cjs` (or a worker's `src/…/x.mjs`) at the end of a frame's path, with its line and column (1-based). */
const FRAME = /((?:file:\/\/)?[^\s()]*?((?:lazy\/[\w.-]+\.cjs)|(?:src\/[\w/.-]+\.mjs)|(?:index\.mjs))):(\d+):(\d+)/g;

/** Every bundle position in `text` replaced by `source:line:col`, where a map knows it. */
export function mapStack(text: string, mapFor: Lookup): string {
  return text.replace(FRAME, (whole, _path: string, file: string, line: string, column: string) => {
    const map = mapFor(file);
    const entry = map?.findEntry(Number(line) - 1, Number(column) - 1) as { generatedLine?: number; originalSource?: string; originalLine?: number; originalColumn?: number } | undefined;
    // findEntry answers with the nearest mapping it has; one on another line is a different build's position.
    if (!entry?.originalSource || (entry.generatedLine !== undefined && entry.generatedLine !== Number(line) - 1)) return whole;
    const source = entry.originalSource.replace(/^.*?(?=(?:src|node_modules)\/)/, '').replace(/^(?:\.\.\/)+/, '');
    return `${source}:${(entry.originalLine ?? 0) + 1}:${(entry.originalColumn ?? 0) + 1}`;
  });
}

/** The maps in a build folder, read once each. */
export function mapsIn(dir: string): Lookup {
  const cache = new Map<string, SourceMap | null>();
  return (file) => {
    if (!cache.has(file)) {
      const at = path.join(dir, `${file}.map`);
      cache.set(file, fs.existsSync(at) ? new SourceMap(JSON.parse(fs.readFileSync(at, 'utf8'))) : null);
    }
    return cache.get(file)!;
  };
}

/** The command: `args` as on the command line, the trace from `input`; returns the mapped text. */
export async function main(args: string[], input: string, buildInto: (dir: string) => Promise<void> = buildThisCheckout): Promise<string> {
  const at = args.indexOf('--build-dir');
  let dir = at >= 0 ? args[at + 1] : undefined;
  if (!dir) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lambda-stack-'));
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
    await buildInto(dir);
  }
  return mapStack(input, mapsIn(dir));
}

/** The API bundle of this checkout, for its maps (its commit should be the one the trace came from). */
export async function buildThisCheckout(dir: string): Promise<void> {
  const { bundle, buildCommit } = await import('./lambda-deploy.ts');
  process.stderr.write(`Building ${buildCommit()} for its maps…\n`);
  await bundle(dir, 'src/lambda/handler.ts');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2), fs.readFileSync(0, 'utf8')).then((text) => { process.stdout.write(text); })
    .catch((err) => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1; });
}
