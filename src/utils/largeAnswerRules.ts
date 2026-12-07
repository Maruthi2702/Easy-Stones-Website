/** The two rules Render's forwarder and the Lambda share about an answer that was moved to S3 (src/services/largeAnswers.ts). No imports: the forwarder loads this. */

/** Set on the 303 that stands in for a big answer; its value is the real status. */
export const LARGE_ANSWER_HEADER = 'x-es-large-answer';

/** What the forwarder reads off a 303: the real status, or null for any other answer. */
export function largeAnswerStatus(statusCode: number, headers: Record<string, string | string[] | undefined>): number | null {
  if (statusCode !== 303) return null;
  const raw = headers[LARGE_ANSWER_HEADER];
  const status = Number(Array.isArray(raw) ? raw[0] : raw);
  const location = headers.location;
  return Number.isInteger(status) && status >= 200 && status < 300 && typeof location === 'string' && location ? status : null;
}

/** The forwarder follows only a link to our own bucket's S3 address, however the 303 got there. */
export function isS3Link(location: string): boolean {
  try {
    const u = new URL(location);
    return u.protocol === 'https:' && /(^|\.)s3([.-][a-z0-9-]+)?\.amazonaws\.com$/i.test(u.hostname);
  } catch { return false; }
}
