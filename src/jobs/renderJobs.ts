/**
 * Which of Render's own timers run (the move of the jobs to AWS, one at a time).
 *
 * Every job in `JOB_SPECS` (src/jobs/registry.ts) has a timer in server.ts and an EventBridge schedule that calls the
 * `jobs` Lambda. While both exist the job runs from both places. `RENDER_JOBS_OFF` on Render is a comma list of job names
 * (`hold-expiry,freight-catch-up`) whose timer on Render stays off — set it in the same window the job's schedule is
 * enabled in aws-infra (`api.workers.enabledSchedules`), or nobody runs the job.
 *
 *   - A name that is not a job is ignored (the job keeps running on Render) and reported by `unknownJobNames`, so a typo
 *     never silently switches a job off.
 *   - `JOBS=off` (a local test server) still stops every timer; this list only turns single ones off.
 *   - Only Render reads it; a Lambda never starts timers.
 */
import { isJobName, SERVER_TIMERS } from './registry.ts';

type Env = Record<string, string | undefined>;

const namesIn = (env: Env): string[] =>
  String(env.RENDER_JOBS_OFF ?? '').split(',').map((n) => n.trim().toLowerCase()).filter(Boolean);

/** The jobs whose timer stays off on Render (real job names only). */
export function renderJobsOff(env: Env = process.env): Set<string> {
  return new Set(namesIn(env).filter(isJobName));
}

/** Names in the list that are not a job (typos): reported at start-up, never acted on. */
export function unknownJobNames(env: Env = process.env): string[] {
  return namesIn(env).filter((n) => !isJobName(n));
}

/** Whether Render runs this job's timer. */
export function renderRuns(job: string, env: Env = process.env): boolean {
  return !renderJobsOff(env).has(job);
}

/** Whether Render runs the timer started by this server.ts call (the keys of `SERVER_TIMERS`). */
export function timerOnRender(timer: keyof typeof SERVER_TIMERS | string, env: Env = process.env): boolean {
  const job = SERVER_TIMERS[timer];
  return !job || !isJobName(job) ? true : renderRuns(job, env);
}
