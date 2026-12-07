/**
 * Runs one scheduled job under its lease (src/jobs/registry.ts, src/db/lambdaRuntime/jobLeases.ts).
 *
 * The lease is taken first: a job that is already running (a slow run, a retry, two schedules that
 * overlap) answers `skipped` and does nothing. A job that throws is recorded as failed and logged on
 * one `[job] … failed` line (the alarm filter reads it) but never rethrown — the next schedule is the
 * retry, and an automatic one would only run it twice. An unknown job name is a configuration error and does throw.
 */
import { acquireLease, finishLease, extendLease } from '../db/lambdaRuntime/index.ts';
import type { Db } from '../db/copy/plan.ts';
import { JOB_SPECS, isJobName } from './registry.ts';
import type { JobContext, ServerJobs } from './registry.ts';

export type JobResult = { job: string; ok: boolean; skipped?: boolean; note: string; ms: number };

type Log = Pick<Console, 'log' | 'warn' | 'error'>;

/** One lease per job, except the permit pulls (one per source) and import runs (one per run), so different ones run side by side. */
export const leaseKeyOf = (job: string, payload: Record<string, unknown>) => {
  const part = typeof payload.source === 'string' && payload.source ? payload.source : typeof payload.runId === 'string' && payload.runId ? payload.runId : '';
  return part ? `${job}:${part}` : job;
};

export async function runJob(
  job: unknown,
  payload: Record<string, unknown>,
  deps: { holder: string; server: ServerJobs; invoke: JobContext['invoke']; now?: () => Date; db?: Db; log?: Log }
): Promise<JobResult> {
  if (!isJobName(job)) throw new Error(`Unknown job "${String(job)}"`);
  const spec = JOB_SPECS[job];
  const log = deps.log ?? console;
  const now = deps.now ?? (() => new Date());
  const key = leaseKeyOf(job, payload);
  const began = Date.now();

  if (!(await acquireLease(key, deps.holder, spec.leaseMs, deps.db))) {
    log.log(`[job] ${key} skipped: another run holds it`);
    return { job: key, ok: true, skipped: true, note: 'another run holds it', ms: Date.now() - began };
  }
  // Keeps the lease alive while a long run is still going (only its holder may extend it).
  const keep = setInterval(() => { void extendLease(key, deps.holder, spec.leaseMs, deps.db).catch(() => {}); }, Math.max(1000, spec.leaseMs / 3));
  keep.unref?.();
  try {
    const note = String((await spec.run({ now: now(), server: deps.server, payload, invoke: deps.invoke })) ?? 'done');
    await finishLease(key, deps.holder, { ok: true, note }, deps.db);
    log.log(`[job] ${key} ok: ${note}`);
    return { job: key, ok: true, note, ms: Date.now() - began };
  } catch (err) {
    const note = String((err as Error)?.message || err).slice(0, 400);
    await finishLease(key, deps.holder, { ok: false, note }, deps.db).catch(() => {});
    log.error(`[job] ${key} failed: ${note}`);
    return { job: key, ok: false, note, ms: Date.now() - began };
  } finally {
    clearInterval(keep);
  }
}
