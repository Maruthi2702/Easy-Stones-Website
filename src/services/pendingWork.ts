/**
 * Work a route starts and does not wait for (an email, a push, a map pin, an access-log line).
 *
 * On Render the server stays up and it simply finishes. A Lambda is frozen the moment its answer is
 * sent, so that work would stop half-done, or run at the next, unrelated request. `track(promise)`
 * notes it; the handlers (src/lambda/handler.ts, jobs.ts) `settlePending()` before they return — up to a
 * limit, so a stuck mail server cannot hold an answer, and the limit is logged when it is hit.
 * `track` returns the same promise, so wrapping a call that is also awaited changes nothing.
 */
const pending = new Set<Promise<unknown>>();

export function track<T>(work: Promise<T>): Promise<T> {
  pending.add(work);
  const done = () => { pending.delete(work); };
  work.then(done, done);
  return work;
}

export const pendingCount = () => pending.size;

/** Waits for what is tracked (including what that work starts), at most `timeoutMs`. Never rejects. */
export async function settlePending(timeoutMs = 10_000, log: Pick<Console, 'warn'> = console): Promise<{ waited: number; timedOut: boolean }> {
  if (!pending.size) return { waited: 0, timedOut: false };
  let waited = 0; let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), timeoutMs); });
  try {
    while (pending.size) {
      waited += pending.size;
      const outcome = await Promise.race([Promise.allSettled([...pending]).then(() => 'done' as const), limit]);
      if (outcome === 'late') { log.warn(`[pending] ${pending.size} piece(s) of background work still running after ${timeoutMs} ms`); return { waited, timedOut: true }; }
    }
    return { waited, timedOut: false };
  } finally { clearTimeout(timer); }
}
