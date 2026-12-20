/**
 * What the Permits routes get as `sync` on Lambda (src/lambda/README.md).
 *
 * A Lambda instance never pulls itself (it is frozen once it has answered and
 * has 29 seconds). /meta's `running` is read from the database: a source pull
 * still open (no finishedAt) and younger than a stale run.
 *
 * **Refresh (POST /refresh)** hands every source to the jobs function, one
 * `permit-source` invocation each (the same job the 5 AM timer starts), and
 * answers at once; each pull takes its own lease and skips a source that
 * already has an open run. With no jobs function configured (`handOff` absent:
 * Render, or a Lambda without BACKGROUND_JOBS_FUNCTION) there is no `run` and
 * /refresh answers 503. The county report checks and the contractor registry
 * are not part of a manual Refresh here: they stay with the 8 AM `permit-checks`
 * job (Render's own Refresh ran them after the pulls).
 */
import * as permitsDb from '../db/permits/index.ts';
import { STALE_RUN_MS } from './staleRun.ts';

/** Starts `permit-source` for one source in the jobs function and returns at once. */
export type PermitHandOff = (source: string, by: string) => Promise<void>;

export function permitSyncOnLambda(
  sync: { sourceIds: () => string[] },
  now: () => Date = () => new Date(),
  handOff?: PermitHandOff
) {
  return {
    sourceIds: () => sync.sourceIds(),
    isRunning: async () => await permitsDb.syncOpenRunExists(new Date(now().getTime() - STALE_RUN_MS)),
    ...(handOff && {
      /** Every source, handed over; resolves once all are on their way, rejects if any hand-off failed. */
      run: async ({ by = '' }: { kind?: string; by?: string } = {}) => {
        const results = await Promise.allSettled(sync.sourceIds().map((source) => handOff(source, by)));
        const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (failed.length) throw new Error(`${failed.length} of ${results.length} permit pulls could not be started: ${String(failed[0].reason?.message || failed[0].reason)}`);
        return { started: results.length };
      }
    })
  };
}
