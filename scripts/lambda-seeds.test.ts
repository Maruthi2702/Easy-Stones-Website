import { describe, expect, it } from 'vitest';
import { describeResult, seedsPayload } from './lambda-seeds.ts';

describe('lambda-seeds', () => {
  it('asks for the startup-seeds job, checking migrations unless told otherwise', () => {
    expect(seedsPayload([])).toEqual({ job: 'startup-seeds', payload: { migrations: 'check' } });
    expect(seedsPayload(['--migrations', 'apply']).payload.migrations).toBe('apply');
    expect(() => seedsPayload(['--migrations', 'now'])).toThrow(/check, apply or skip/);
  });
  it('turns what the function answered into a line and an exit code', () => {
    expect(describeResult({ ok: true, note: 'migrations up to date; seeds: 0 changes', ms: 900 })).toEqual({ text: 'OK: migrations up to date; seeds: 0 changes (900 ms)', code: 0 });
    expect(describeResult({ ok: false, note: '2 database migrations are pending' }).code).toBe(1);
    expect(describeResult({ ok: true, skipped: true }).code).toBe(1);
    expect(describeResult(null).code).toBe(1);
    expect(describeResult(null, 'Unhandled').code).toBe(1);
  });
});
