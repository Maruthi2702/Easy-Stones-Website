/**
 * Add receipt's photo upload on a weak signal (audit R-03 / R-04, 2026-12-23): how long it may take, when to say it is
 * slow, and the words for a failure. Pure so it is tested without a browser. `fetch` reports no upload progress, so the
 * screen says "slow" after SLOW_AFTER_MS instead of showing a bar it can't fill honestly.
 */
export const SLOW_AFTER_MS = 12_000;
export const UPLOAD_TIMEOUT_MS = 45_000;

/** What to tell the person when an upload did not finish. `timedOut`: we stopped it; otherwise the server's own words, or a plain line. */
export function uploadFailLine(err: unknown, timedOut: boolean): string {
  if (timedOut) return 'The upload took too long and was stopped. Your photo is kept: try again when the signal is better.';
  const message = (err as { message?: string } | null)?.message?.trim();
  return message || 'The upload didn’t finish. Your photo is kept: try again.';
}
