import fs from 'node:fs';
import path from 'node:path';
import { X509Certificate } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { RUNTIME_FILES, aliasPlan, allPlan, canaryProblems, canaryRefusal, migrationFiles, promotePlan, runningCanary, targetFor } from './lambda-deploy.ts';
import { MODULE_NAMES } from '../src/lambda/modules.ts';

describe('Lambda Postgres TLS assets', () => {
  it('ships the RDS trust bundle at the path the bundled connection code reads', () => {
    const ca = 'src/db/rds-ca/global-bundle.pem';
    expect(RUNTIME_FILES).toContain(ca);
    const pem = fs.readFileSync(path.resolve(import.meta.dirname, '..', ca), 'utf8');
    const certs = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)!;
    expect(certs.length).toBeGreaterThan(0);
    expect(certs.every(cert => new X509Certificate(cert).ca)).toBe(true);
  });
});

describe('which function a deploy targets', () => {
  it('names the three kinds the way the infra does', () => {
    expect(targetFor('api', 'ops', 'dev')).toMatchObject({ functionName: 'easy-surfaces-dev-api-ops', entry: 'src/lambda/handler.ts' });
    expect(targetFor('jobs', undefined, 'prod')).toMatchObject({ functionName: 'easy-surfaces-prod-jobs', entry: 'src/lambda/jobs.ts' });
    expect(targetFor('realtime', undefined, 'dev')).toMatchObject({ functionName: 'easy-surfaces-dev-realtime', entry: 'src/lambda/realtime.ts' });
  });
  it('refuses an API function with no usable module name', () => {
    expect(() => targetFor('api', undefined, 'dev')).toThrow(/--module/);
    expect(() => targetFor('api', '../x', 'dev')).toThrow(/--module/);
  });
  it('builds from entry files that exist and export a handler', () => {
    for (const kind of ['api', 'jobs', 'realtime'] as const) {
      const t = targetFor(kind, 'ops', 'dev');
      const text = fs.readFileSync(path.resolve(import.meta.dirname, '..', t.entry), 'utf8');
      expect(text).toMatch(/export const handler\b/);
    }
  });
});

describe('what the live alias holds after a deploy', () => {
  it('moves to the new version, or weights it as a canary', () => {
    expect(aliasPlan({ version: '4' }, '5')).toEqual({ version: '5', extra: {} });
    expect(aliasPlan({ version: '4' }, '5', 10)).toEqual({ version: '4', extra: { '5': 0.1 } });
    expect(() => aliasPlan({ version: '4' }, '5', 0)).toThrow(/1 to 99/);
    expect(() => aliasPlan({ version: '4' }, '5', 100)).toThrow(/1 to 99/);
  });
  it('promotes the version a canary tests, and refuses when there is none', () => {
    expect(promotePlan({ version: '4', extra: { '5': 0.1 } })).toEqual({ version: '5', extra: {} });
    expect(() => promotePlan({ version: '4' })).toThrow(/No canary/);
  });
});

describe('the migrations the jobs function carries', () => {
  it('are every migration the journal lists, as SQL, plus the journal, and none of drizzle/meta’s snapshots', () => {
    const root = path.resolve(import.meta.dirname, '..');
    const files = migrationFiles(root);
    const journal = JSON.parse(fs.readFileSync(path.join(root, 'drizzle/meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
    expect(files).toContain('drizzle/meta/_journal.json');
    for (const e of journal.entries) expect(files).toContain(`drizzle/${e.tag}.sql`);
    expect(files.some((f) => /snapshot/.test(f))).toBe(false);
    expect(files.reduce((n, f) => n + fs.statSync(path.join(root, f)).size, 0)).toBeLessThan(2 * 1024 * 1024);
  });
});

describe('what `--all` builds and uploads', () => {
  const plan = allPlan('prod', MODULE_NAMES);

  it('builds each kind once — one API bundle serves every module', () => {
    expect(plan.builds.map((t) => t.kind)).toEqual(['realtime', 'jobs', 'api']);
  });

  it('uploads realtime, then jobs, then every module the registry lists, each from its own kind of build', () => {
    expect(plan.uploads.map((u) => u.target.functionName)).toEqual([
      'easy-surfaces-prod-realtime', 'easy-surfaces-prod-jobs', ...MODULE_NAMES.map((m) => `easy-surfaces-prod-api-${m}`)
    ]);
    for (const u of plan.uploads) expect(u.build).toBe(u.target.kind);
  });

  it('never leaves a module out of the upload that the registry has (a new module is deployed without touching this file)', () => {
    const modules = plan.uploads.filter((u) => u.target.kind === 'api').map((u) => u.target.module);
    expect(modules).toEqual([...MODULE_NAMES]);
  });

  it('refuses to run with no API modules', () => {
    expect(() => allPlan('prod', [])).toThrow(/No API modules/);
  });
});

describe('a deploy never runs over a canary that is already running', () => {
  it('sees a canary (any weight above zero) and ignores a leftover weight of zero', () => {
    expect(runningCanary({ version: '11' })).toBeNull();
    expect(runningCanary({ version: '11', extra: {} })).toBeNull();
    expect(runningCanary({ version: '9', extra: { '10': 0 } })).toBeNull(); // what a rollback leaves on an alias with warm instances
    expect(runningCanary({ version: '11', extra: { '14': 0.1 } })).toEqual({ version: '14', weight: 0.1 });
  });

  it('sees a promote that is still moving: the old version keeps all the traffic until the new one\'s warm instances are ready', () => {
    expect(runningCanary({ version: '14', extra: { '11': 1 } })).toEqual({ version: '11', weight: 1 });
  });

  it('says which function, what share, and how to finish it', () => {
    const why = canaryRefusal('easy-surfaces-prod-api-permits', { version: '10', extra: { '12': 0.1 } })!;
    expect(why).toContain('easy-surfaces-prod-api-permits');
    expect(why).toContain('version 12');
    expect(why).toContain('10%');
    expect(why).toContain('--module permits --promote');
    expect(why).toContain('--module permits --rollback');
    expect(canaryRefusal('easy-surfaces-prod-api-permits', { version: '10' })).toBeNull();
  });

  it('refuses to plan an alias update over a canary — a canary over a canary would replace it, a full deploy would end it', () => {
    const busy = { version: '11', extra: { '12': 0.1 } };
    expect(() => aliasPlan(busy, '13', 10, 'easy-surfaces-prod-api-ops')).toThrow(/easy-surfaces-prod-api-ops.*already has 10%/);
    expect(() => aliasPlan(busy, '13')).toThrow(/canary is running/);
  });

  it('still plans normally on a quiet alias, including one with a leftover zero weight', () => {
    expect(aliasPlan({ version: '9', extra: { '10': 0 } }, '11', 10)).toEqual({ version: '9', extra: { '11': 0.1 } });
    expect(aliasPlan({ version: '9', extra: { '10': 0 } }, '11')).toEqual({ version: '11', extra: {} });
  });

  it('leaves --promote and --rollback working, which are how a canary is finished', () => {
    expect(promotePlan({ version: '11', extra: { '12': 0.1 } })).toEqual({ version: '12', extra: {} });
  });

  describe('the check before anything is built', () => {
    const plan = allPlan('prod', MODULE_NAMES);
    const targets = plan.uploads.map((u) => u.target);

    it('passes when no API function has a canary', async () => {
      expect(await canaryProblems(targets, async () => ({ version: '3' }))).toEqual([]);
    });

    it('names every function that has one, so one run shows everything to finish', async () => {
      const aliases: Record<string, { version: string; extra?: Record<string, number> }> = {
        'easy-surfaces-prod-api-auth': { version: '11', extra: { '14': 0.1 } },
        'easy-surfaces-prod-api-files': { version: '10', extra: { '12': 0.1 } }
      };
      const problems = await canaryProblems(targets, async (fn) => aliases[fn] ?? { version: '1' });
      expect(problems).toHaveLength(2);
      expect(problems[0]).toContain('api-auth');
      expect(problems[1]).toContain('api-files');
    });

    it('reads the alias of API functions only — realtime and jobs have none', async () => {
      const asked: string[] = [];
      await canaryProblems(targets, async (fn) => { asked.push(fn); return { version: '1' }; });
      expect(asked).toEqual(MODULE_NAMES.map((m) => `easy-surfaces-prod-api-${m}`));
    });
  });
});
