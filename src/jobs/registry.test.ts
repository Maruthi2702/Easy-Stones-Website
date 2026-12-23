import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { JOB_NAMES, JOB_SPECS, SERVER_TIMERS, isJobName } from './registry.ts';

// permit-source asks the database whether the source already has an open run; none here.
vi.mock('../db/permits/index.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), syncOpenRunExists: async () => false }));

const root = join(import.meta.dirname, '..', '..');
const FUNCTION_TIMEOUT_MS = 15 * 60_000;

describe('the job registry', () => {
  it('knows names exactly', () => {
    expect(isJobName('hold-expiry')).toBe(true);
    expect(isJobName('toString')).toBe(false);
    expect(isJobName(undefined)).toBe(false);
  });
  it('gives every scheduled job a valid EventBridge schedule', () => {
    for (const name of JOB_NAMES) {
      const s = JOB_SPECS[name].schedule;
      if (!s) continue;
      if ('rate' in s) expect(s.rate, name).toMatch(/^rate\(1 (minute|hour|day)\)$|^rate\([2-9]\d* (minutes|hours|days)\)$|^rate\(\d{2,} (minutes|hours|days)\)$/);
      else { expect(s.cron, name).toMatch(/^cron\(.+\)$/); expect(s.timezone, name).toMatch(/^[A-Za-z_]+\/[A-Za-z_]+$/); }
    }
  });
  it('holds a lease longer than the run can take, within what the function can run', () => {
    for (const name of JOB_NAMES) {
      expect(JOB_SPECS[name].leaseMs, name).toBeGreaterThan(0);
      expect(JOB_SPECS[name].leaseMs, name).toBeLessThanOrEqual(FUNCTION_TIMEOUT_MS);
    }
  });
  it('leases a frequent job for less than its period, so a missed finish never skips a whole schedule', () => {
    const minutes = (rate: string) => { const m = /rate\((\d+) (minute|hour)s?\)/.exec(rate)!; return Number(m[1]) * (m[2] === 'hour' ? 60 : 1); };
    for (const name of JOB_NAMES) {
      const s = JOB_SPECS[name].schedule;
      if (s && 'rate' in s) expect(JOB_SPECS[name].leaseMs / 60_000, name).toBeLessThanOrEqual(Math.max(minutes(s.rate), 5));
    }
  });
  it('only leaves unscheduled the jobs another job starts, the ones a request starts (checkin-alert) and the one a person asks for (startup-seeds)', () => {
    expect(JOB_NAMES.filter((n) => JOB_SPECS[n].schedule === null)).toEqual(['sps-import-run', 'checkin-alert', 'weekly-report-draft', 'startup-seeds', 'permit-source']);
  });
});

describe('nothing the server starts on Render is forgotten on Lambda', () => {
  const server = readFileSync(join(root, 'server.ts'), 'utf8');
  it('names a replacement for every timer in startServer', () => {
    const block = server.slice(server.indexOf('httpServer.listen(PORT'), server.indexOf('const started: Promise<unknown>'));
    const calls = new Set<string>();
    for (const m of block.matchAll(/\b(start[A-Z]\w+|resumeRunningImports|resumePendingGeocoding|permitSync\.start|reconcileFreight|runHoldExpiry)\(/g)) calls.add(m[1]);
    expect(calls.size).toBeGreaterThan(6);
    const unknown = [...calls].filter((c) => !(c in SERVER_TIMERS));
    expect(unknown, 'add each to SERVER_TIMERS in src/jobs/registry.ts with the job that replaces it').toEqual([]);
  });
  it('points every replacement at a real job, or at a note in brackets', () => {
    for (const [timer, to] of Object.entries(SERVER_TIMERS)) {
      if (to.startsWith('(')) continue;
      expect(isJobName(to), `${timer} → ${to}`).toBe(true);
    }
  });
  it('has a timer for every job the clock starts', () => {
    const covered = new Set(Object.values(SERVER_TIMERS));
    // Born on AWS, with no Render timer to replace: the permit checks and the Weekly Report's reminders.
    const bornOnAws = ['permit-checks', 'weekly-report-reminders'];
    for (const name of JOB_NAMES) if (JOB_SPECS[name].schedule && !bornOnAws.includes(name)) expect(covered.has(name), name).toBe(true);
  });
});

describe('permit-source', () => {
  const run = async (payload: Record<string, unknown>) => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const server = {
      permitsWritesPaused: () => false,
      permitSync: {
        sourceIds: () => ['tacoma'],
        runSource: async (source: string, opts: Record<string, unknown>) => { calls.push([source, opts]); return { ok: true, added: 1, updated: 2 }; }
      }
    };
    const note = await JOB_SPECS['permit-source'].run({ now: new Date('2026-12-20T20:00:00Z'), server: server as never, payload, invoke: async () => {} });
    return { note, calls };
  };
  it('is the timer\'s daily pull unless Refresh handed it over', async () => {
    expect((await run({ source: 'tacoma' })).calls).toEqual([['tacoma', { kind: 'daily', by: '' }]]);
  });
  it('keeps the manual kind and the name of whoever pressed Refresh, and nothing else', async () => {
    const { calls, note } = await run({ source: 'tacoma', kind: 'whatever', by: 'Krish' });
    expect(calls).toEqual([['tacoma', { kind: 'daily', by: 'Krish' }]]);
    expect(note).toBe('added 1, updated 2');
    expect((await run({ source: 'tacoma', kind: 'manual', by: 'K'.repeat(300) })).calls[0][1]).toEqual({ kind: 'manual', by: 'K'.repeat(120) });
  });
});
