import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MODULE, MODULES, MODULE_NAMES, UNMAPPED_OK, WORKER_CONCURRENCY, connectionDemand, WAVES, forwardSpec, isListed, isModuleName, moduleFor, routesFor
} from './modules.ts';
import { LAMBDA_POOL } from '../db/poolSize.ts';
import { parseLambdaRoutes, shouldForward } from '../server/lambdaForward.ts';

const root = join(import.meta.dirname, '..', '..');

describe('which function serves a path', () => {
  it('matches by prefix on a slash boundary, longest first', () => {
    expect(moduleFor('/api/deliveries')).toBe('ops');
    expect(moduleFor('/api/deliveries/12/status?x=1')).toBe('ops');
    expect(moduleFor('/api/card-receipts/expenses')).toBe('ops');
    expect(moduleFor('/api/card-receipts/scan')).toBe('heavy');
    // Its wake-up call reaches the same function it wakes (2026-12-21).
    expect(moduleFor('/api/card-receipts/scan/warm')).toBe('heavy');
    expect(moduleFor('/api/card-receipts/files/abc.jpg')).toBe('files');
    expect(moduleFor('/api/customers/5/visits')).toBe('sales');
    expect(moduleFor('/api/customers/import/preview')).toBe('heavy');
  });
  it('keeps the website customer and the staff customers apart', () => {
    expect(moduleFor('/api/customer/login')).toBe('auth'); // moved from public 2026-12-08, see below
    expect(moduleFor('/api/customer/register')).toBe('public');
    expect(moduleFor('/api/customers/dropdown')).toBe('sales');
    expect(moduleFor('/api/permitsx')).toBe(DEFAULT_MODULE);
  });
  it('puts sign-in and users in auth, and the rest of /api/admin in the default', () => {
    expect(moduleFor('/api/auth/login')).toBe('auth');
    expect(moduleFor('/api/admin/users/3/active')).toBe('auth');
    expect(moduleFor('/api/admin/products/list')).toBe('ops');
    expect(moduleFor('/api/admin/data')).toBe(DEFAULT_MODULE);
  });
  it('knows a path is only the default by chance', () => {
    expect(isListed('/api/deliveries')).toBe(true);
    expect(isListed('/api/admin/data')).toBe(false);
  });
  it('lists a function’s routes and recognises names', () => {
    expect(routesFor('permits')).toEqual(['/api/permits']);
    expect(isModuleName('ops')).toBe(true);
    expect(isModuleName('nope')).toBe(false);
    expect(isModuleName('toString')).toBe(false);
  });
});

describe('the registry is consistent', () => {
  it('names a prefix once, and every prefix starts with /api', () => {
    const seen = new Map<string, string>();
    for (const name of MODULE_NAMES) {
      for (const p of MODULES[name].prefixes) {
        expect(p.startsWith('/api/')).toBe(true);
        expect(p.endsWith('/')).toBe(false);
        expect(seen.get(p), `${p} is in ${name} and ${seen.get(p)}`).toBeUndefined();
        seen.set(p, name);
      }
    }
  });
  it('keeps every function within API Gateway’s 30 s and Lambda’s memory range', () => {
    for (const name of MODULE_NAMES) {
      const m = MODULES[name];
      expect(m.timeoutSeconds).toBeLessThanOrEqual(29);
      expect(m.memoryMb).toBeGreaterThanOrEqual(128);
      expect(m.memoryMb).toBeLessThanOrEqual(10240);
    }
  });
  it('caps every function, and the caps fit inside what RDS allows', () => {
    const caps = MODULE_NAMES.map((n) => MODULES[n].reservedConcurrency);
    expect(caps.every((c) => typeof c === 'number' && c > 0)).toBe(true);
    // Every function (API modules and both workers) runs with LAMBDA_POOL connections, so that is what a full burst can hold.
    const demand = connectionDemand();
    expect(demand.total).toBeLessThanOrEqual(demand.limit);
    expect(demand.api + demand.workers + demand.headroom).toBe(demand.total);
    expect(demand.workers).toBe((WORKER_CONCURRENCY.jobs + WORKER_CONCURRENCY.realtime) * LAMBDA_POOL);
    // It follows the pool: a bigger pool breaks the budget instead of silently passing.
    expect(connectionDemand(LAMBDA_POOL + 1).total).toBeGreaterThan(connectionDemand().total);
  });
  it('gives only the session checks (auth) a warm instance all day', () => {
    expect(MODULE_NAMES.filter((n) => MODULES[n].provisioned > 0)).toEqual(['auth']);
  });
  it('serves sign-in from a module that is warm all day, and leaves registration in public', () => {
    for (const path of ['/api/customer/login', '/api/customer/me', '/api/customer/logout']) {
      expect(moduleFor(path)).toBe('auth');
    }
    expect(MODULES.auth.provisioned).toBeGreaterThan(0);
    expect(moduleFor('/api/customer/register')).toBe('public');
    expect(moduleFor('/api/customer/login?next=/sales')).toBe('auth');
    expect(moduleFor('/api/customers/list')).toBe('sales'); // '/api/customer' never matches '/api/customers'
  });
  it('warms only sales and ops in working hours, never more than they may run at once', () => {
    expect(MODULE_NAMES.filter((n) => MODULES[n].warmHours)).toEqual(['sales', 'ops']);
    for (const n of MODULE_NAMES) {
      const w = MODULES[n].warmHours;
      if (!w) continue;
      expect(MODULES[n].provisioned).toBe(0); // one way of staying warm per function
      expect(w.instances).toBeGreaterThan(0);
      expect(w.instances).toBeLessThan(MODULES[n].reservedConcurrency as number); // room left for a burst
      expect(w.from).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
      expect(w.to).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
      expect(w.from < w.to).toBe(true); // a window inside one day
    }
  });
});

describe('rollout waves', () => {
  it('only add prefixes, in the order the plan says (sign-in last)', () => {
    expect(WAVES.map((w) => w.wave)).toEqual([1, 2, 3, 4]);
    const last = WAVES[3].add;
    expect(last).toContain('/api/auth');
    for (const w of WAVES.slice(0, 3)) expect(w.add).not.toContain('/api/auth');
    expect(forwardSpec(0)).toBe('');
    expect(forwardSpec(1).split(',').length).toBeLessThan(forwardSpec(2).split(',').length);
    expect(forwardSpec(2).startsWith(forwardSpec(1))).toBe(true);
  });
  it('leave nothing on Render inside a forwarded prefix: the online list and Permits Refresh are forwarded', () => {
    const spec = forwardSpec(4);
    expect(spec).not.toContain('!');
    expect(parseLambdaRoutes(spec).exclude).toEqual([]);
    expect(shouldForward('/api/admin/users/presence', parseLambdaRoutes(spec))).toBe(true);
    expect(shouldForward('/api/permits/refresh', parseLambdaRoutes(spec))).toBe(true);
  });

  it('produce a LAMBDA_ROUTES the forwarder reads without complaint', () => {
    const parsed = parseLambdaRoutes(forwardSpec(4));
    expect(parsed.invalid).toEqual([]);
    expect(shouldForward('/api/permits/meta', parsed)).toBe(true);
    expect(shouldForward('/api/permits/refresh', parsed)).toBe(true);
    expect(shouldForward('/api/internal/relay', parsed)).toBe(false);
  });
  it('never put a path in a wave that names a prefix nobody serves', () => {
    for (const w of WAVES) {
      for (const entry of w.add) {
        const p = entry.replace(/^!/, '');
        expect(p.startsWith('/api/'), p).toBe(true);
      }
    }
  });
});

/** The `/api/<name>` the server answers: server.ts, and the three routers it mounts at /api. */
function serverSegments(): string[] {
  const found = new Set<string>();
  const server = readFileSync(join(root, 'server.ts'), 'utf8');
  for (const m of server.matchAll(/app\.(?:get|post|put|patch|delete|use|all)\(\s*'\/api\/([a-z0-9-]+)/g)) found.add(m[1]);
  for (const file of ['schedule', 'deliveries', 'userOnboarding']) {
    const text = readFileSync(join(root, 'src', 'routes', `${file}.ts`), 'utf8');
    for (const m of text.matchAll(/router\.(?:get|post|put|patch|delete|use)\(\s*'\/([a-z0-9-]+)/g)) found.add(m[1]);
  }
  return [...found].sort();
}

describe('nothing is routed by accident', () => {
  it('has a decision for every top-level /api name the server answers', () => {
    const undecided = serverSegments().filter((seg) => {
      if (UNMAPPED_OK.includes(seg)) return false;
      return !isListed(`/api/${seg}`) && !MODULE_NAMES.some((n) => MODULES[n].prefixes.some((p) => p.startsWith(`/api/${seg}/`)));
    });
    expect(undecided, 'add these to a module in src/lambda/modules.ts (or UNMAPPED_OK on purpose)').toEqual([]);
  });
  it('still finds the routes it is checking (so the scan can not pass by finding nothing)', () => {
    const segs = serverSegments();
    for (const expected of ['customers', 'deliveries', 'permits', 'card-receipts', 'daily-reports', 'auth']) expect(segs).toContain(expected);
    expect(readdirSync(join(root, 'src', 'routes')).length).toBeGreaterThan(20);
  });
});
