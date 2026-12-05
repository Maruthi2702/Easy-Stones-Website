/**
 * The `jobs` Lambda: EventBridge Scheduler calls it with `{ "job": "<name>" }` (src/jobs/registry.ts),
 * and the permits tick calls it again, asynchronously, with `{ "job": "permit-source", "source": "<id>" }`.
 * Same bundle and cold start as the API functions (secrets, then server.ts in Lambda mode); no HTTP.
 */
import type { LambdaSender } from '../services/backgroundJob.ts';
import { invokeJob } from '../services/backgroundJob.ts';
import { flushRelay } from './relay.ts';
import { settlePending } from '../services/pendingWork.ts';
import { loadServer } from './handler.ts';
import { loadAppSecret } from './secrets.ts';
import { runJob } from '../jobs/runJob.ts';
import type { JobContext, ServerJobs } from '../jobs/registry.ts';
import type { Db } from '../db/copy/plan.ts';

type Context = { awsRequestId?: string; invokedFunctionArn?: string; callbackWaitsForEmptyEventLoop?: boolean };
type Log = Pick<Console, 'log' | 'warn' | 'error'>;
export type JobEvent = { job?: unknown; payload?: Record<string, unknown>; source?: unknown };

/** Starts a job in its own invocation of this same function and returns at once (an "Event" invoke). */
export function invokeSelf(arn: string, client?: LambdaSender): JobContext['invoke'] {
  return (job, payload = {}) => invokeJob(arn, job, payload, client);
}

type Parts = {
  loadSecrets?: () => Promise<void>;
  loadServerJobs?: () => Promise<ServerJobs>;
  flush?: () => Promise<void>;
  invoker?: (arn: string) => JobContext['invoke'];
  db?: Db;
  log?: Log;
};

export function createJobsHandler({
  loadSecrets = () => loadAppSecret(),
  loadServerJobs = async () => {
    const { app: _app, ready } = await loadServer();
    await ready();
    return (await import('../../server.ts')).serverJobs as unknown as ServerJobs;
  },
  flush = flushRelay, invoker = (arn) => invokeSelf(arn), db, log = console
}: Parts = {}) {
  let secrets: Promise<void> | null = null;
  let server: Promise<ServerJobs> | null = null;

  return async function handler(event: JobEvent, context: Context = {}) {
    context.callbackWaitsForEmptyEventLoop = false;
    await (secrets ??= loadSecrets().catch((err) => { secrets = null; throw err; }));
    const jobs = await (server ??= loadServerJobs().catch((err) => { server = null; throw err; }));
    const payload = { ...(event.payload ?? {}), ...(typeof event.source === 'string' ? { source: event.source } : {}) };
    try {
      return await runJob(event.job, payload, {
        holder: context.awsRequestId ?? `local-${Date.now()}`,
        server: jobs, invoke: invoker(context.invokedFunctionArn ?? process.env.AWS_LAMBDA_FUNCTION_NAME ?? ''), db, log
      });
    } finally {
      await settlePending(30_000, log); // emails and pushes a job started
      await flush(); // hold expiry emits live updates: they go out before the function freezes
    }
  };
}

export const handler = createJobsHandler();
