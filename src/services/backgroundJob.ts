/**
 * Long work a request starts and the person does not wait for (an SPS import writing thousands of customers).
 *
 * On Render it simply carries on in the background of the server, as it always did. A Lambda is frozen once
 * its answer is sent, so with `BACKGROUND_JOBS_FUNCTION` set (the `jobs` function's name) the work is handed
 * to that function instead: an asynchronous invoke — AWS keeps it and retries it — which runs the named job
 * from src/jobs/registry.ts under its lease. Whatever was meant to be done is also saved in the database
 * before this is called (an import run is `running`), so a sweeper job picks it up if the hand-off is lost.
 */
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';

export type LambdaSender = Pick<LambdaClient, 'send'>;

// One client per instance, kept: a new one for every call opened a new secure connection each time.
let shared: LambdaClient | undefined;
const sharedClient = () => (shared ??= new LambdaClient({}));

/** Starts `job` in its own invocation of the jobs function and returns at once. */
export async function invokeJob(functionName: string, job: string, payload: Record<string, unknown> = {}, client: LambdaSender = sharedClient()): Promise<void> {
  await client.send(new InvokeCommand({ FunctionName: functionName, InvocationType: 'Event', Payload: Buffer.from(JSON.stringify({ job, payload })) }));
}

export async function startBackground(
  job: string, payload: Record<string, unknown>, inline: () => Promise<unknown>,
  { functionName = process.env.BACKGROUND_JOBS_FUNCTION, send = invokeJob, log = console }: { functionName?: string; send?: typeof invokeJob; log?: Pick<Console, 'error'> } = {}
): Promise<'handed-off' | 'inline'> {
  if (!functionName) {
    void inline().catch((err) => log.error(`[background] ${job} failed:`, (err as Error)?.message || err));
    return 'inline';
  }
  try { await send(functionName, job, payload); } catch (err) {
    log.error(`[background] could not hand ${job} to ${functionName} (the sweeper will find it):`, (err as Error)?.message || err);
  }
  return 'handed-off';
}
