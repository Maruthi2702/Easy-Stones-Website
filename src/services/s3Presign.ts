/**
 * A time-limited address a browser can PUT a file to straight in S3 (SigV4 query signing), so a big file
 * never goes through a Lambda (6 MB request limit). Written over node:crypto: it is checked against the
 * example in AWS's own documentation (s3Presign.test.ts), and avoids one more package in the bundle.
 *
 * Only `host` is signed: the browser may send any Content-Type. The key and size limit are the server's
 * to decide (src/services/stagedUploads.ts), the address is good for `expiresIn` seconds and one key.
 */
import { createHash, createHmac } from 'node:crypto';

export type PresignCredentials = { accessKeyId: string; secretAccessKey: string; sessionToken?: string };

const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest();
const hex = (data: string) => createHash('sha256').update(data).digest('hex');
/** RFC 3986 escaping, as SigV4 wants it (`/` is kept only in the path). */
const esc = (v: string) => encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const escPath = (key: string) => key.split('/').map(esc).join('/');

export function presignS3Url({ method = 'PUT', bucket, region, key, expiresIn = 600, credentials, now = new Date(), host }: {
  method?: 'PUT' | 'GET'; bucket: string; region: string; key: string; expiresIn?: number; credentials: PresignCredentials; now?: Date; host?: string;
}): string {
  if (!bucket || !region || !key) throw new Error('presignS3Url needs a bucket, a region and a key');
  const hostName = host ?? (region === 'us-east-1' && !bucket.includes('.') ? `${bucket}.s3.amazonaws.com` : `${bucket}.s3.${region}.amazonaws.com`);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${region}/s3/aws4_request`;
  const query: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${credentials.accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresIn),
    'X-Amz-SignedHeaders': 'host',
    ...(credentials.sessionToken ? { 'X-Amz-Security-Token': credentials.sessionToken } : {})
  };
  const canonicalQuery = Object.keys(query).sort().map((k) => `${esc(k)}=${esc(query[k])}`).join('&');
  const path = `/${escPath(key)}`;
  const canonical = [method, path, canonicalQuery, `host:${hostName}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, hex(canonical)].join('\n');
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${credentials.secretAccessKey}`, day), region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(toSign).digest('hex');
  return `https://${hostName}${path}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/**
 * A browser form POST that puts one file at one key, refused by S3 itself when the file is bigger than
 * `maxBytes` (a presigned PUT cannot enforce a size). The browser sends `fields`, then the file as the
 * last field `file`, to `url` — so the bucket needs a CORS rule for the site's origin (aws-infra, files stack).
 */
export function presignS3Post({ bucket, region, key, maxBytes, expiresIn = 600, credentials, now = new Date() }: {
  bucket: string; region: string; key: string; maxBytes: number; expiresIn?: number; credentials: PresignCredentials; now?: Date;
}): { url: string; fields: Record<string, string> } {
  if (!bucket || !region || !key || !(maxBytes > 0)) throw new Error('presignS3Post needs a bucket, a region, a key and a size limit');
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const credential = `${credentials.accessKeyId}/${day}/${region}/s3/aws4_request`;
  const conditions: unknown[] = [
    { bucket }, { key },
    ['content-length-range', 1, Math.floor(maxBytes)],
    ['starts-with', '$Content-Type', ''],
    { 'x-amz-algorithm': 'AWS4-HMAC-SHA256' }, { 'x-amz-credential': credential }, { 'x-amz-date': amzDate },
    ...(credentials.sessionToken ? [{ 'x-amz-security-token': credentials.sessionToken }] : [])
  ];
  const policy = Buffer.from(JSON.stringify({ expiration: new Date(now.getTime() + expiresIn * 1000).toISOString(), conditions })).toString('base64');
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${credentials.secretAccessKey}`, day), region), 's3'), 'aws4_request');
  return {
    url: `https://${bucket}.s3.${region}.amazonaws.com/`,
    fields: {
      key, policy,
      'x-amz-algorithm': 'AWS4-HMAC-SHA256', 'x-amz-credential': credential, 'x-amz-date': amzDate,
      ...(credentials.sessionToken ? { 'x-amz-security-token': credentials.sessionToken } : {}),
      'x-amz-signature': createHmac('sha256', signingKey).update(policy).digest('hex')
    }
  };
}
