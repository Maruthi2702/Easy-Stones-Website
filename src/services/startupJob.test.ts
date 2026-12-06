import { describe, expect, it, vi } from 'vitest';
import { migrationsModeOf, runStartupJob } from './startupJob.ts';
import { JOB_SPECS } from '../jobs/registry.ts';

const report = (changes: string[] = [], problems: string[] = []) => ({ changes, problems });
const status = (pending: string[]) => async () => ({ applied: 3, total: 3 + pending.length, pending });

describe('the startup-seeds job', () => {
  it('is on demand: no schedule, so no clock starts it', () => {
    expect(JOB_SPECS['startup-seeds'].schedule).toBeNull();
  });

  it('checks migrations by default, and seeds when none are pending', async () => {
    const seeds = vi.fn(async () => report(['🌱 Seeded standard role: kiosk']));
    const note = await runStartupJob({}, { databaseUrl: 'postgres://x', status: status([]), seeds });
    expect(note).toBe('migrations up to date; seeds: 1 change');
    expect(seeds).toHaveBeenCalledOnce();
  });

  it('refuses to seed while migrations are pending, and says how to run them', async () => {
    const seeds = vi.fn(async () => report());
    await expect(runStartupJob({}, { databaseUrl: 'postgres://x', status: status(['0048_a', '0049_b']), seeds })).rejects.toThrow(/2 database migrations are pending \(0048_a, 0049_b\).*migrations=apply/);
    expect(seeds).not.toHaveBeenCalled();
  });

  it('applies them first when asked, then seeds', async () => {
    const order: string[] = [];
    const note = await runStartupJob({ migrations: 'apply' }, {
      databaseUrl: 'postgres://x', status: status(['0048_a']),
      apply: async () => { order.push('migrate'); return ['0048_a']; },
      seeds: async () => { order.push('seeds'); return report(); }
    });
    expect(order).toEqual(['migrate', 'seeds']);
    expect(note).toMatch(/migrated 1 \(0048_a\); seeds: 0 changes/);
  });

  it('skips the migration check on request, or when there is no database address', async () => {
    const status = vi.fn(async () => ({ applied: 0, total: 1, pending: ['0001'] }));
    expect(await runStartupJob({ migrations: 'skip' }, { databaseUrl: 'postgres://x', status, seeds: async () => report() })).toMatch(/migrations skipped/);
    expect(await runStartupJob({}, { databaseUrl: '', status, seeds: async () => report() })).toMatch(/no DATABASE_URL/);
    expect(status).not.toHaveBeenCalled();
  });

  it('runs every seed, then fails the run when one had a problem', async () => {
    await expect(runStartupJob({}, { databaseUrl: 'postgres://x', status: status([]), seeds: async () => report(['a'], ['Error seeding roles: boom']) })).rejects.toThrow(/1 problem: Error seeding roles: boom/);
  });

  it('refuses a migrations mode it does not know', () => {
    expect(() => migrationsModeOf({ migrations: 'yes' })).toThrow(/check, apply or skip/);
    expect(migrationsModeOf({ migrations: 'APPLY' })).toBe('apply');
    expect(migrationsModeOf({})).toBe('check');
  });
});
