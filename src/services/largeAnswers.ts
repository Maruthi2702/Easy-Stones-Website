/**
 * An answer over Lambda's 6 MB limit (a big PDF, CSV or JSON list) is put in S3 and the function answers
 * `303 See Other` with a short-lived link to it instead of failing.
 *
 *   Lambda   → 303, Location: <presigned S3 link>, x-es-large-answer: <the real status>, the answer's own headers
 *   Render's forwarder (src/server/lambdaForward.ts) sees that, fetches the link itself and sends the browser the real
 *            answer — status, headers and body — so no screen knows it happened.
 *   Browser  (once Render is out of the path) follows the 303 on its own: the object carries the answer's
 *            Content-Type / Content-Disposition, so a download still downloads. A script's fetch() needs the files
 *            bucket's CORS to allow GET for the site (aws-infra, files stack).
 *
 * Objects sit under `private/exports/` — the CDN refuses `private/` and the link is the only way in — and the bucket
 * expires them after a day (aws-infra). Nothing here decides who may see the answer: the route already did, before it
 * produced the bytes; the link is a one-person-minutes capability, never listed anywhere.
 */
import { randomBytes } from 'node:crypto';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { presignS3Url } from './s3Presign.ts';
import type { PresignCredentials } from './s3Presign.ts';
import type { HttpApiResult } from '../lambda/httpApi.ts';
import { LARGE_ANSWER_HEADER } from '../utils/largeAnswerRules.ts';

export { LARGE_ANSWER_HEADER };

export const LARGE_ANSWER_PREFIX = 'private/exports/';
/** How long the link is good for: the forwarder (or the browser) fetches it at once. */
export const LARGE_ANSWER_LINK_SECONDS = 300;
/** The most a single answer may be (Lambda's own memory is the real limit; this is a stop for a runaway query). */
export const MAX_LARGE_ANSWER_BYTES = 150 * 1024 * 1024;

type Env = Record<string, string | undefined>;

export type LargeAnswerDeps = {
  env?: Env;
  put?: (input: { bucket: string; region: string; key: string; body: Buffer; contentType?: string; contentDisposition?: string; contentEncoding?: string; cacheControl: string }) => Promise<void>;
  credentials?: () => Promise<PresignCredentials>;
  now?: () => Date;
  random?: () => string;
};

/** On when the files bucket is there and nobody switched it off (`LARGE_ANSWERS=off`). */
export const largeAnswersEnabled = (env: Env = process.env) => Boolean(env.FILES_BUCKET) && (env.LARGE_ANSWERS || '').toLowerCase() !== 'off';

const SAFE = /[^A-Za-z0-9._-]+/g;
/** A file name for the key out of the answer's Content-Disposition (`filename="x.csv"`), else the type's usual extension. */
export function nameFor(headers: Record<string, string>): string {
  const disposition = headers['content-disposition'] || '';
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition);
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition);
  let raw = '';
  try { raw = star ? decodeURIComponent(star[1]) : plain ? plain[1] : ''; } catch { raw = plain ? plain[1] : ''; }
  const base = raw.replace(SAFE, '_').replace(/^[._]+/, '').slice(0, 80);
  if (base) return base;
  const type = (headers['content-type'] || '').toLowerCase();
  const ext = type.includes('pdf') ? 'pdf' : type.includes('json') ? 'json' : type.includes('csv') ? 'csv' : type.includes('spreadsheet') ? 'xlsx' : type.includes('zip') ? 'zip' : 'bin';
  return `answer.${ext}`;
}

/** Only answers that carry a body can be moved; an error is never turned into a download. */
const movable = (r: HttpApiResult) => r.statusCode >= 200 && r.statusCode < 300 && r.statusCode !== 204 && r.body.length > 0;

/**
 * The 303 that stands in for `result`, with the answer stored in S3 — or null when it can't be (staging is off, the answer
 * isn't a success, it is absurdly big, or S3 refused), so the caller keeps its usual "too big" answer.
 */
export async function offloadLargeAnswer(result: HttpApiResult, deps: LargeAnswerDeps = {}, log: Pick<Console, 'error'> = console): Promise<HttpApiResult | null> {
  const env = deps.env ?? process.env;
  if (!largeAnswersEnabled(env) || !movable(result)) return null;
  const body = Buffer.from(result.body, result.isBase64Encoded ? 'base64' : 'utf8');
  if (body.length > MAX_LARGE_ANSWER_BYTES) return null;
  const region = env.AWS_REGION || 'us-east-2';
  const bucket = env.FILES_BUCKET!;
  const key = `${LARGE_ANSWER_PREFIX}${(deps.random ?? (() => randomBytes(16).toString('hex')))()}/${nameFor(result.headers)}`;
  try {
    const put = deps.put ?? defaultPut;
    await put({
      bucket, region, key, body,
      contentType: result.headers['content-type'],
      contentDisposition: result.headers['content-disposition'],
      contentEncoding: result.headers['content-encoding'],
      cacheControl: 'private, no-store'
    });
    const credentials = await (deps.credentials ?? defaultCredentials)();
    const link = presignS3Url({ method: 'GET', bucket, region, key, expiresIn: LARGE_ANSWER_LINK_SECONDS, credentials, now: (deps.now ?? (() => new Date()))() });
    const { 'content-length': _length, ...kept } = result.headers;
    return {
      statusCode: 303,
      headers: { ...kept, location: link, [LARGE_ANSWER_HEADER]: String(result.statusCode), 'cache-control': 'no-store' },
      ...(result.cookies && { cookies: result.cookies }),
      body: '',
      isBase64Encoded: false
    };
  } catch (err) {
    log.error('[lambda] could not move a big answer to S3:', (err as Error)?.message || err);
    return null;
  }
}

let client: S3Client | null = null;
async function defaultPut(i: Parameters<NonNullable<LargeAnswerDeps['put']>>[0]) {
  client ??= new S3Client({ region: i.region });
  await client.send(new PutObjectCommand({
    Bucket: i.bucket, Key: i.key, Body: i.body,
    ...(i.contentType && { ContentType: i.contentType }),
    ...(i.contentDisposition && { ContentDisposition: i.contentDisposition }),
    ...(i.contentEncoding && { ContentEncoding: i.contentEncoding }),
    CacheControl: i.cacheControl
  }));
}
async function defaultCredentials(): Promise<PresignCredentials> {
  return (await import('@aws-sdk/credential-provider-node')).defaultProvider()() as Promise<PresignCredentials>;
}
