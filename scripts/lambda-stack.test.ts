// A Lambda stack trace (positions in index.mjs, lazy/<pkg>.cjs or a worker's .mjs) read back to source lines with the build's maps.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildThisCheckout, main, mapStack, mapsIn } from './lambda-stack.ts';

let work = '';
let stack = '';

beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'lambda-stack-test-'));
  const src = path.join(work, 'src', 'demo');
  fs.mkdirSync(src, { recursive: true });
  // The throw is on line 4 of thrower.ts, column 9.
  fs.writeFileSync(path.join(src, 'thrower.ts'), "export function explode(): never {\n  const why = 'on purpose';\n  void why;\n  throw new Error('boom');\n}\n");
  fs.writeFileSync(path.join(src, 'main.ts'), "import { explode } from './thrower.ts';\ntry { explode(); } catch (err) { process.stdout.write((err as Error).stack ?? ''); }\n");
  const out = path.join(work, 'build');
  const { build } = await import('esbuild');
  await build({ entryPoints: [path.join(src, 'main.ts')], outfile: path.join(out, 'index.mjs'), bundle: true, platform: 'node', format: 'esm', sourcemap: 'external', minifyWhitespace: true, logLevel: 'error' });
  stack = execFileSync(process.execPath, [path.join(out, 'index.mjs')], { encoding: 'utf8' });
}, 60_000);

afterAll(() => { if (work) fs.rmSync(work, { recursive: true, force: true }); });

describe('mapStack', () => {
  it('turns a bundle position into the source file and line it came from', () => {
    expect(stack).toMatch(/index\.mjs:\d+:\d+/);
    const mapped = mapStack(stack, mapsIn(path.join(work, 'build')));
    expect(mapped).toMatch(/src\/demo\/thrower\.ts:4:\d+/);
    expect(mapped).not.toMatch(/index\.mjs:\d+:\d+/);
    expect(mapped.split('\n')[0]).toBe('Error: boom');
  });

  it('leaves a line it can\'t place as it came: no map, or a position the map doesn\'t cover', () => {
    const lookup = mapsIn(path.join(work, 'build'));
    const text = 'at x (/var/task/lazy/xlsx.cjs:3:120)\nat y (/var/task/index.mjs:999999:1)\nat z (node:internal/x:1:2)';
    expect(mapStack(text, lookup)).toBe(text);
  });

  it('reads CloudWatch\'s forms of the path: file:// URLs and /var/task paths', () => {
    const at = (file: string) => (file === 'index.mjs' ? { findEntry: () => ({ originalSource: '../../src/routes/visits.ts', originalLine: 41, originalColumn: 7 }) } : null) as never;
    expect(mapStack('at f (file:///var/task/index.mjs:1:2)\nat g (/var/task/index.mjs:3:4)', at)).toBe('at f (src/routes/visits.ts:42:8)\nat g (src/routes/visits.ts:42:8)');
  });
});

describe('the command', () => {
  it('reads a pasted trace with the maps of the build it is pointed at', async () => {
    expect(await main(['--build-dir', path.join(work, 'build')], stack)).toMatch(/src\/demo\/thrower\.ts:4:\d+/);
  });

  it('builds a bundle for its maps when no build is named, and leaves an unmapped trace as it came', async () => {
    let into = '';
    const text = 'at f (/var/task/index.mjs:1:1)';
    expect(await main([], text, async (dir) => { into = dir; })).toBe(text);
    expect(fs.existsSync(path.join(into, 'package.json'))).toBe(true);
    fs.rmSync(into, { recursive: true, force: true });
  });

  it('builds this checkout the way the deploy does (with its maps, not named in the bundle)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-this-checkout-'));
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
    await buildThisCheckout(dir);
    expect(fs.existsSync(path.join(dir, 'index.mjs.map'))).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'index.mjs'), 'utf8')).not.toContain('//# sourceMappingURL=');
    fs.rmSync(dir, { recursive: true, force: true });
  }, 120_000);
});
