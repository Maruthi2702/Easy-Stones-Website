import { describe, expect, it } from 'vitest';
import { JOB_NAMES, SERVER_TIMERS } from './registry.ts';
import { renderJobsOff, renderRuns, timerOnRender, unknownJobNames } from './renderJobs.ts';

describe('which of Render\'s timers run', () => {
  it('runs everything when nothing is listed', () => {
    expect(renderJobsOff({}).size).toBe(0);
    for (const j of JOB_NAMES) expect(renderRuns(j, {})).toBe(true);
    expect(timerOnRender('runHoldExpiry', {})).toBe(true);
  });
  it('turns off exactly the jobs listed, ignoring spaces and case', () => {
    const env = { RENDER_JOBS_OFF: ' Hold-Expiry , freight-catch-up ,' };
    expect(renderRuns('hold-expiry', env)).toBe(false);
    expect(renderRuns('freight-catch-up', env)).toBe(false);
    expect(renderRuns('location-retention', env)).toBe(true);
  });
  it('maps a server.ts timer to its job', () => {
    const env = { RENDER_JOBS_OFF: 'hold-expiry' };
    expect(timerOnRender('runHoldExpiry', env)).toBe(false);
    expect(timerOnRender('reconcileFreight', env)).toBe(true);
    expect(timerOnRender('startAutoSubmitDailyReports', { RENDER_JOBS_OFF: 'daily-report-auto-submit' })).toBe(false);
  });
  it('never switches a job off for a name that is not one: the job keeps running and the typo is reported', () => {
    const env = { RENDER_JOBS_OFF: 'hold-expiery,nonsense' };
    expect(renderJobsOff(env).size).toBe(0);
    expect(renderRuns('hold-expiry', env)).toBe(true);
    expect(unknownJobNames(env)).toEqual(['hold-expiery', 'nonsense']);
    expect(unknownJobNames({ RENDER_JOBS_OFF: 'hold-expiry' })).toEqual([]);
  });
  it('can turn off every timer that has a job, and leaves the ones that have none', () => {
    const env = { RENDER_JOBS_OFF: JOB_NAMES.join(',') };
    for (const [timer, job] of Object.entries(SERVER_TIMERS)) {
      expect(timerOnRender(timer, env), timer).toBe(job.startsWith('('));
    }
  });
});
