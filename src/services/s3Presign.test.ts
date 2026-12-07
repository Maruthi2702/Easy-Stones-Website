import { describe, expect, it } from 'vitest';
import { presignS3Url } from './s3Presign.ts';

const docs = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };

describe('presigned S3 addresses', () => {
  it('reproduces the example in AWS’s documentation exactly', () => {
    // "Authenticating Requests: Using Query Parameters (AWS Signature Version 4)" — GET /test.txt, 24 hours.
    const url = presignS3Url({ method: 'GET', bucket: 'examplebucket', region: 'us-east-1', key: 'test.txt', expiresIn: 86400, credentials: docs, now: new Date('2013-05-24T00:00:00Z') });
    expect(url).toBe('https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
  });
  it('signs the method, the key and the session token', () => {
    const base = { bucket: 'b', region: 'us-east-2', key: 'staged/u1/a b.pdf', credentials: { ...docs, sessionToken: 'tok/+=' }, now: new Date('2026-12-05T10:00:00Z') };
    const put = presignS3Url(base); const get = presignS3Url({ ...base, method: 'GET' });
    expect(put).toContain('https://b.s3.us-east-2.amazonaws.com/staged/u1/a%20b.pdf?');
    expect(put).toContain('X-Amz-Security-Token=tok%2F%2B%3D');
    expect(put.split('X-Amz-Signature=')[1]).toMatch(/^[0-9a-f]{64}$/);
    expect(put.split('X-Amz-Signature=')[1]).not.toBe(get.split('X-Amz-Signature=')[1]);
    expect(presignS3Url({ ...base, key: 'staged/u1/other.pdf' }).split('X-Amz-Signature=')[1]).not.toBe(put.split('X-Amz-Signature=')[1]);
  });
  it('refuses without a bucket, region or key', () => {
    expect(() => presignS3Url({ bucket: '', region: 'r', key: 'k', credentials: docs })).toThrow('needs a bucket');
  });
});
