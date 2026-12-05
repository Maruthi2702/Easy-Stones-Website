/**
 * The once-a-minute presence job (src/jobs/registry.ts, 'realtime-tick'): sweeps connections nobody closed and
 * tells the people who may see the online list when it changed by itself — someone went idle, or a tab vanished
 * without a disconnect. (A tab opening, closing or coming back from idle is announced by the handler at once.)
 * What was last announced is kept as the job's own note, `<n> online · <digest>`.
 */
import { createHash } from 'node:crypto';
import { signedInConnections, sweepExpired } from '../db/lambdaRuntime/index.ts';
import type { Db } from '../db/copy/plan.ts';
import { presenceSnapshot } from '../services/presence.ts';
import { PRESENCE_VIEWERS_ROOM } from './protocol.ts';
import type { Broadcaster } from './broadcaster.ts';

type Row = ReturnType<typeof presenceSnapshot>[number];

/** The parts of the list a viewer sees change (not the time of last use, which moves every minute). */
export const presenceDigest = (list: readonly Row[]): string =>
  createHash('sha1').update(JSON.stringify(list.map(({ userId, status, device, tabs }) => [userId, status, device, tabs]))).digest('hex').slice(0, 16);

export async function presenceTick({ broadcaster, previousNote, now = Date.now(), db }: { broadcaster: Pick<Broadcaster, 'emit'>; previousNote: string; now?: number; db?: Db }): Promise<{ note: string; announced: boolean; swept: number }> {
  const swept = await sweepExpired(db);
  const list = presenceSnapshot(await signedInConnections(db), now);
  const digest = presenceDigest(list);
  const before = previousNote.split(' · ')[1] ?? '';
  const announced = digest !== before;
  if (announced) await broadcaster.emit([PRESENCE_VIEWERS_ROOM], 'presence_update', [list]);
  return { note: `${list.length} online · ${digest}`, announced, swept };
}
