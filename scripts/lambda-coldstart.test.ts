// The local cold-start timer's own rules (scripts/lambda-coldstart.ts); the timing itself is checked in lambda-bundle.test.ts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildThisCheckout, coldStartEnv, main, median, timeOnce } from './lambda-coldstart.ts';

describe('lambda-coldstart', () => {
  it('takes the middle run (the mean of the middle two for an even count), and nothing for no runs', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNaN();
  });

  it('starts like a Lambda, every area on Postgres, and reaches nothing on the network', () => {
    const env = coldStartEnv('ops', { PATH: '/bin', APP_SECRET_ARN: 'arn:secret', MONGO_URI: 'mongodb://x' });
    expect(env).toMatchObject({ PATH: '/bin', RUNTIME: 'lambda', MODULE: 'ops', DB_CUSTOMERS: 'postgres', DB_PERMITS: 'postgres' });
    expect(env.DATABASE_URL).toMatch(/127\.0\.0\.1:1\//);
    expect(env).not.toHaveProperty('APP_SECRET_ARN');
    expect(env).not.toHaveProperty('MONGO_URI');
  });
});

describe('timing a build', () => {
  const fixture = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coldstart-fixture-'));
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
    fs.mkdirSync(path.join(dir, 'lazy'));
    fs.writeFileSync(path.join(dir, 'lazy', 'pkg.cjs'), 'module.exports = { x: 1 };');
    return dir;
  };

  it('starts the bundle in a new Node and says how long it took and what it loaded lazily', () => {
    const dir = fixture();
    fs.writeFileSync(path.join(dir, 'index.mjs'), "import { createRequire } from 'node:module'; if (process.env.RUNTIME === 'lambda') createRequire(import.meta.url)('./lazy/pkg.cjs'); console.log('noise'); export const handler = () => {};");
    const r = timeOnce(dir, 'ops');
    expect(r.ms).toBeGreaterThan(0);
    expect(r.lazyLoaded).toEqual(['pkg.cjs']);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('runs a build several times and sums it up (the lazily loaded packages seen in any run)', async () => {
    const dir = fixture();
    fs.writeFileSync(path.join(dir, 'index.mjs'), 'export const handler = () => {};');
    let n = 0;
    const fake = () => ({ ms: [30, 10, 20][n++]!, lazyLoaded: n === 2 ? ['xlsx.cjs'] : [] });
    const summary = await main(['--build-dir', dir, '--runs', '3', '--module', 'auth'], fake);
    expect(summary).toMatchObject({ build: dir, module: 'auth', runs: 3, medianMs: 20, fastestMs: 10, slowestMs: 30, indexMb: 0, lazyLoadedAtStart: ['xlsx.cjs'] });
    expect(fs.existsSync(path.join(dir, 'node_modules'))).toBe(true);
    expect((await main(['--build-dir', dir, '--runs', 'nonsense'], () => ({ ms: 5, lazyLoaded: [] }))).runs).toBe(7);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('builds into a new folder when no build is named', async () => {
    let into = '';
    const summary = await main(['--runs', '1'], () => ({ ms: 7, lazyLoaded: [] }), async (dir) => { into = dir; fs.writeFileSync(path.join(dir, 'index.mjs'), ''); });
    expect(summary.build).toBe(into);
    expect(JSON.parse(fs.readFileSync(path.join(into, 'package.json'), 'utf8'))).toEqual({ type: 'module' });
    expect(summary).toMatchObject({ module: 'sales', runs: 1, medianMs: 7 });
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
