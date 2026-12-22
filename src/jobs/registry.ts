/**
 * Every scheduled job, in one place (Lambda move; src/lambda/README.md).
 *
 * On Render each job starts itself with a timer inside server.ts. A Lambda lives for one request, so
 * EventBridge Scheduler calls the `jobs` function with `{ job: '<name>' }` on the schedule below and
 * `runJob` (src/jobs/runJob.ts) takes the job's lease first (job_leases), so a slow run and the next
 * schedule — or a retry — never do the same work twice. The infra repo reads `JOB_SPECS` to build the
 * schedules; `registry.test.ts` fails when server.ts starts a job nobody listed here.
 *
 * A job returns a short line about what it did (kept in job_leases.last_note).
 */
import type { createPermitSync } from '../permits/sync.ts';
import { autoSubmitDueDays } from './autoSubmitDailyReports.ts';
import { runFollowUpPush } from './followUpPush.ts';
import { runLocationRetention } from './locationRetention.ts';
import { tick as missingReceiptTick } from './missingReceiptReminders.ts';
import { runVisitDueReminders } from './visitDueReminders.ts';
import * as permitsDb from '../db/permits/index.ts';
import { STALE_RUN_MS } from '../permits/staleRun.ts';
import { leaseOf } from '../db/lambdaRuntime/index.ts';
import { broadcasterFromEnv, realtimeMode, sendsOverWebSocket } from '../realtime/realtimeIo.ts';
import { presenceTick } from '../realtime/presenceTick.ts';
import { runItems, runningRunIds } from '../services/spsImportRunner.ts';
import { geocodePendingCustomers } from '../services/customerGeocoding.ts';
import { runStartupJob } from '../services/startupJob.ts';
import { sendCheckInAlertEmail } from '../services/emailService.ts';
import { sweepAudits } from '../services/receiptAudit.ts';
import { runDraft } from '../services/weeklyReportDraft.ts';
import { runWeeklyReportReminders } from './weeklyReportReminders.ts';

type PermitSync = ReturnType<typeof createPermitSync>;

/** What a job gets from server.ts (`serverJobs`). */
export type ServerJobs = {
  reconcileFreight: () => Promise<unknown>;
  runHoldExpiry: () => Promise<unknown>;
  permitSync: Pick<PermitSync, 'dueSources' | 'runSource' | 'runChecks' | 'sourceIds'>;
  permitsWritesPaused: () => boolean;
  /** Socket emits (`customer_update` when an import ends). */
  io: { emit: (event: string, ...args: unknown[]) => unknown };
};

export type JobContext = {
  now: Date;
  server: ServerJobs;
  payload: Record<string, unknown>;
  /** Starts another job in its own invocation (the permit pulls: one per source). Never waits for it. */
  invoke: (job: string, payload?: Record<string, unknown>) => Promise<void>;
};

export type JobSchedule =
  | { rate: string }                       // 'rate(10 minutes)'
  | { cron: string; timezone: string }     // EventBridge Scheduler cron, in that timezone
  | null;                                  // started by another job, never by the clock

export type JobSpec = {
  about: string;
  schedule: JobSchedule;
  /** How long a run may hold the job before another may take over (longer than the run can take). */
  leaseMs: number;
  run: (ctx: JobContext) => Promise<string | void>;
};

const MIN = 60_000;
const text = (v: unknown, fallback = 'done') => (v == null ? fallback : typeof v === 'string' ? v : JSON.stringify(v)).slice(0, 400);

/**
 * How many permit pulls one tick starts. The jobs function runs 6 at once (`WORKER_CONCURRENCY`, src/lambda/modules.ts) and the
 * small jobs share that room, so 4 pulls leave two free. At a pull of about a minute each, a morning's 30 sources are all done
 * within about 70 minutes of 5 AM (8 ticks), long before the 8 AM county checks.
 */
export const PERMIT_STARTS_PER_TICK = 4;

export const JOB_SPECS = {
  'freight-catch-up': {
    about: 'Accounting: create and update freight charges from the Delivery Schedule',
    schedule: { rate: 'rate(10 minutes)' }, leaseMs: 9 * MIN,
    run: async ({ server }) => { await server.reconcileFreight(); }
  },
  'hold-expiry': {
    about: 'Holds: note what expired, free slabs 7 days after expiry',
    schedule: { rate: 'rate(5 minutes)' }, leaseMs: 4 * MIN,
    run: async ({ server }) => text(await server.runHoldExpiry(), 'skipped') // {"noted":n,"released":n}, kept in job_leases.last_note
  },
  'daily-report-auto-submit': {
    about: 'Daily Report: sign off each branch\'s day at 11:59 PM on its own clock',
    schedule: { rate: 'rate(1 minute)' }, leaseMs: 5 * MIN,
    run: async ({ now }) => {
      if (String(process.env.DAILY_REPORT_AUTO_SUBMIT).toLowerCase() === 'false') return 'off (DAILY_REPORT_AUTO_SUBMIT=false)';
      const done = await autoSubmitDueDays(now);
      return done.length ? done.map((d) => `${d.location}: ${d.count}`).join(', ') : 'nothing due';
    }
  },
  'location-retention': {
    about: 'Location points older than 90 days are deleted',
    schedule: { rate: 'rate(6 hours)' }, leaseMs: 14 * MIN,
    run: async ({ now }) => `deleted ${await runLocationRetention(now)}`
  },
  'follow-up-push': {
    about: 'Phone push for follow-ups that are due',
    schedule: { rate: 'rate(15 minutes)' }, leaseMs: 10 * MIN,
    run: async ({ now }) => `pushed ${await runFollowUpPush(now)}`
  },
  'missing-receipt-reminders': {
    about: 'Credit card receipts: the 48 h / 72 h reminders (only while the automatic-reminders switch is on)',
    schedule: { rate: 'rate(1 hour)' }, leaseMs: 14 * MIN,
    run: async () => text(await missingReceiptTick(), 'switch is off')
  },
  'visit-due-reminders': {
    about: 'Visit schedule: each branch\'s reminders and the manager summary',
    schedule: { rate: 'rate(1 hour)' }, leaseMs: 14 * MIN,
    run: async ({ now }) => text(await runVisitDueReminders(now))
  },
  'realtime-tick': {
    about: 'Realtime: sweeps dead WebSocket connections and refreshes the online list when it changed by itself',
    schedule: { rate: 'rate(1 minute)' }, leaseMs: 3 * MIN,
    run: async ({ now }) => {
      if (!sendsOverWebSocket(realtimeMode())) return 'off (REALTIME_MODE is socketio)';
      const broadcaster = broadcasterFromEnv();
      if (!broadcaster) throw new Error('REALTIME_WS_ENDPOINT is not set');
      const previousNote = (await leaseOf('realtime-tick'))?.lastNote ?? '';
      const r = await presenceTick({ broadcaster, previousNote, now: now.getTime() });
      return r.note;
    }
  },
  'receipt-audit-zips': {
    about: 'Credit card receipts: writes the ZIPs of a "Download receipts for audit" request (every request still waiting, a ZIP at a time)',
    // A backstop: a request is handed to the jobs function the moment it is made; this catches a lost hand-off.
    schedule: { rate: 'rate(15 minutes)' }, leaseMs: 14 * MIN,
    run: async ({ now }) => sweepAudits(now)
  },
  'sps-import-run': {
    about: 'Customers: works an SPS import run in time slices; the sweeper starts the next slice',
    schedule: null, leaseMs: 15 * MIN,
    run: async ({ server, payload }) => {
      const runId = String(payload.runId ?? '');
      if (!runId) throw new Error('No runId');
      const finished = await runItems(runId, { stopAfterMs: 12 * MIN });
      if (finished) server.io.emit('customer_update');
      return finished ? 'finished' : 'paused — the sweeper carries on';
    }
  },
  'sps-import-sweep': {
    about: 'Customers: any SPS import still running with no worker (a lost hand-off, a slice that ended) gets one',
    schedule: { rate: 'rate(2 minutes)' }, leaseMs: 90_000,
    run: async ({ invoke, now }) => {
      const started: string[] = [];
      for (const runId of await runningRunIds()) {
        const held = await leaseOf(`sps-import-run:${runId}`);
        if (held && held.leasedUntil.getTime() > now.getTime()) continue;
        await invoke('sps-import-run', { runId });
        started.push(runId);
      }
      return started.length ? `started ${started.length}` : 'none waiting';
    }
  },
  'customer-geocoding': {
    about: 'Customers: map pins for the ones a bulk import left pending, a time slice at a time (the work list is the database, so a slice that runs out of time is simply carried on by the next)',
    schedule: { rate: 'rate(2 minutes)' }, leaseMs: 90_000,
    run: async () => (await geocodePendingCustomers()).note
  },
  'checkin-alert': {
    about: 'Check-In: the office\'s "a visitor checked in" email, one run per check-in (payload runId + checkIn), started by the check-in routes so they answer without waiting for a mail server',
    schedule: null, leaseMs: 2 * MIN,
    run: async ({ payload }) => {
      const checkIn = payload.checkIn as Record<string, unknown> | undefined;
      if (!checkIn || typeof checkIn !== 'object') throw new Error('checkin-alert needs the check-in in its payload');
      await sendCheckInAlertEmail(checkIn);
      return `sent for ${String(checkIn.name ?? '').slice(0, 40)}`;
    }
  },
  'weekly-report-draft': {
    about: 'Weekly Report: the AI draft of one report (payload reportId + token, started by the page\'s Draft / Refresh; it writes only while it still holds the draft\'s token, and a draft nobody answers is settled by the page itself)',
    schedule: null, leaseMs: 2 * MIN,
    run: async ({ payload }) => {
      const reportId = String(payload.reportId ?? ''), token = String(payload.token ?? '');
      if (!reportId || !token) throw new Error('weekly-report-draft needs a reportId and a token');
      return runDraft({ reportId, token });
    }
  },
  'weekly-report-reminders': {
    about: 'Weekly Report: Saturday 9 AM push to whoever hasn\'t sent this week\'s report, Monday 9 AM summary email to each manager (branch clocks, claimed in the database). OFF unless WEEKLY_REPORT_REMINDERS=on, and its schedule stays paused until the owner says',
    schedule: { rate: 'rate(1 hour)' }, leaseMs: 5 * MIN,
    run: async ({ now }) => runWeeklyReportReminders(now)
  },
  'startup-seeds': {
    about: 'Database migrations (payload migrations=apply) and the start-up seeds Render runs at every start: standard roles, new permission grants, type lists, colours',
    schedule: null, leaseMs: 15 * MIN,
    run: async ({ payload }) => runStartupJob(payload)
  },
  'permits-tick': {
    about: `Permits: finds the sources due for a pull and starts one invocation for each, at most ${PERMIT_STARTS_PER_TICK} per tick (the rest wait for the next one)`,
    schedule: { rate: 'rate(10 minutes)' }, leaseMs: 5 * MIN,
    run: async ({ server, invoke, now }) => {
      if (server.permitsWritesPaused()) return 'paused (PERMITS_WRITES_PAUSED)';
      const stale = new Date(now.getTime() - STALE_RUN_MS);
      const started: string[] = [];
      let waiting = 0;
      for (const source of await server.permitSync.dueSources()) {
        if (await permitsDb.syncOpenRunExists(stale, source)) continue;
        // The 5 AM pull finds every source due at once; thirty invocations against the jobs function's cap of 6 were throttled
        // (about 150 a morning, all retried). A source left over is still due at the next tick, ten minutes on.
        if (started.length >= PERMIT_STARTS_PER_TICK) { waiting++; continue; }
        await invoke('permit-source', { source });
        started.push(source);
      }
      if (!started.length) return 'none due';
      return `started ${started.join(', ')}${waiting ? ` (${waiting} waiting for the next tick)` : ''}`;
    }
  },
  'permit-source': {
    about: 'Permits: one source\'s pull (the lease is per source, see runJob)',
    schedule: null, leaseMs: 15 * MIN,
    run: async ({ server, payload, now }) => {
      const source = String(payload.source ?? '');
      if (!server.permitSync.sourceIds().includes(source)) throw new Error(`Unknown permit source "${source}"`);
      if (server.permitsWritesPaused()) return 'paused';
      if (await permitsDb.syncOpenRunExists(new Date(now.getTime() - STALE_RUN_MS), source)) return 'another run is going';
      const out = await server.permitSync.runSource(source, { kind: payload.kind === 'manual' ? 'manual' : 'daily', by: String(payload.by ?? '').slice(0, 120) }) as { ok?: boolean; error?: string; added?: number; updated?: number } | undefined;
      if (out && out.ok === false) throw new Error(out.error || 'the pull failed');
      return `added ${out?.added ?? 0}, updated ${out?.updated ?? 0}`;
    }
  },
  'permit-checks': {
    about: 'Permits: the county report checks, month so far and contractor registry, after the morning pulls',
    schedule: { cron: 'cron(0 8 * * ? *)', timezone: 'America/Los_Angeles' }, leaseMs: 15 * MIN,
    run: async ({ server, now }) => {
      if (server.permitsWritesPaused()) return 'paused';
      if (await permitsDb.syncOpenRunExists(new Date(now.getTime() - STALE_RUN_MS))) return 'a pull is still going';
      await server.permitSync.runChecks(new Date(now.getTime() - 24 * 60 * MIN));
      return 'checked';
    }
  }
} satisfies Record<string, JobSpec>;

export type JobName = keyof typeof JOB_SPECS;
export const JOB_NAMES = Object.keys(JOB_SPECS) as JobName[];
export const isJobName = (v: unknown): v is JobName => typeof v === 'string' && Object.prototype.hasOwnProperty.call(JOB_SPECS, v);

/** Timers server.ts starts on Render, and what replaces each on Lambda — `registry.test.ts` reads server.ts against this. */
export const SERVER_TIMERS: Record<string, string> = {
  reconcileFreight: 'freight-catch-up',
  runHoldExpiry: 'hold-expiry',
  startAutoSubmitDailyReports: 'daily-report-auto-submit',
  startLocationRetention: 'location-retention',
  startFollowUpPush: 'follow-up-push',
  startMissingReceiptReminders: 'missing-receipt-reminders',
  startVisitDueReminders: 'visit-due-reminders',
  'permitSync.start': 'permits-tick',
  resumeRunningImports: 'sps-import-sweep',
  resumePendingGeocoding: 'customer-geocoding',
  startReceiptAuditSweep: 'receipt-audit-zips',
  startReferenceSync: '(not needed: Lambda has no MongoDB)',
  announcePresence: 'realtime-tick',
  keepAlive: '(not needed on Lambda)'
};
