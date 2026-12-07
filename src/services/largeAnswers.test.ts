import { describe, expect, it, vi } from 'vitest';
import { LARGE_ANSWER_HEADER, largeAnswersEnabled, nameFor, offloadLargeAnswer } from './largeAnswers.ts';
import { isS3Link, largeAnswerStatus } from '../utils/largeAnswerRules.ts';
import type { HttpApiResult } from '../lambda/httpApi.ts';

const creds = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };
const env = { FILES_BUCKET: 'es-files', AWS_REGION: 'us-east-2' };
const csv: HttpApiResult = { statusCode: 200, headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="daily_report_2026-11_all.csv"', 'content-length': '999' }, cookies: ['a=1'], body: 'a,b\n1,2\n', isBase64Encoded: false };
const deps = (put = vi.fn(async () => {})) => ({ env, put, credentials: async () => creds, now: () => new Date('2026-12-05T10:00:00Z'), random: () => 'rnd' });

describe('moving an answer over 6 MB to S3', () => {
  it('stores the bytes under private/exports with the answer’s own type and name, and answers a 303 with a link', async () => {
    const put = vi.fn(async (_i: unknown) => {});
    const out = await offloadLargeAnswer(csv, deps(put as never))!;
    expect(put).toHaveBeenCalledOnce();
    expect(put.mock.calls[0][0]).toMatchObject({ bucket: 'es-files', key: 'private/exports/rnd/daily_report_2026-11_all.csv', contentType: 'text/csv; charset=utf-8', contentDisposition: 'attachment; filename="daily_report_2026-11_all.csv"', cacheControl: 'private, no-store' });
    expect((put.mock.calls[0][0] as { body: Buffer }).body.toString()).toBe('a,b\n1,2\n');
    expect(out!.statusCode).toBe(303);
    expect(out!.headers[LARGE_ANSWER_HEADER]).toBe('200');
    expect(out!.headers['content-length']).toBeUndefined();
    expect(out!.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(out!.cookies).toEqual(['a=1']);
    expect(out!.body).toBe('');
    const link = new URL(out!.headers.location);
    expect(link.hostname).toBe('es-files.s3.us-east-2.amazonaws.com');
    expect(link.pathname).toBe('/private/exports/rnd/daily_report_2026-11_all.csv');
    expect(link.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(isS3Link(out!.headers.location)).toBe(true);
    expect(largeAnswerStatus(out!.statusCode, out!.headers)).toBe(200);
  });
  it('reads a base64 body back to bytes', async () => {
    const put = vi.fn(async (_i: unknown) => {});
    await offloadLargeAnswer({ ...csv, headers: { 'content-type': 'application/pdf' }, body: Buffer.from('%PDF-1.4').toString('base64'), isBase64Encoded: true }, deps(put as never));
    expect((put.mock.calls[0][0] as { body: Buffer; key: string }).body.toString()).toBe('%PDF-1.4');
    expect((put.mock.calls[0][0] as { key: string }).key).toBe('private/exports/rnd/answer.pdf');
  });
  it('leaves an error, an empty answer, and a switched-off or bucketless setup alone', async () => {
    const put = vi.fn(async () => {});
    expect(await offloadLargeAnswer({ ...csv, statusCode: 500 }, deps(put))).toBeNull();
    expect(await offloadLargeAnswer({ ...csv, statusCode: 204, body: '' }, deps(put))).toBeNull();
    expect(await offloadLargeAnswer(csv, { ...deps(put), env: {} })).toBeNull();
    expect(await offloadLargeAnswer(csv, { ...deps(put), env: { ...env, LARGE_ANSWERS: 'off' } })).toBeNull();
    expect(put).not.toHaveBeenCalled();
  });
  it('gives up (so the caller says "too big") when S3 refuses, and logs it', async () => {
    const log = { error: vi.fn() };
    expect(await offloadLargeAnswer(csv, deps(vi.fn(async () => { throw new Error('AccessDenied'); })), log)).toBeNull();
    expect(log.error).toHaveBeenCalled();
  });
  it('is on with a bucket unless switched off', () => {
    expect(largeAnswersEnabled({})).toBe(false);
    expect(largeAnswersEnabled(env)).toBe(true);
    expect(largeAnswersEnabled({ ...env, LARGE_ANSWERS: 'OFF' })).toBe(false);
  });
});

describe('naming the object', () => {
  it('uses the download’s file name, made safe, else the type’s extension', () => {
    expect(nameFor({ 'content-disposition': `attachment; filename="a b/c.pdf"; filename*=UTF-8''a%20b%2Fc.pdf` })).toBe('a_b_c.pdf');
    expect(nameFor({ 'content-disposition': 'attachment; filename="../../x.csv"' })).toBe('x.csv');
    expect(nameFor({ 'content-type': 'application/json; charset=utf-8' })).toBe('answer.json');
    expect(nameFor({})).toBe('answer.bin');
  });
});

describe('what the forwarder will follow', () => {
  it('is a 303 that names a real status and a link, nothing else', () => {
    expect(largeAnswerStatus(303, { [LARGE_ANSWER_HEADER]: '200', location: 'https://x' })).toBe(200);
    expect(largeAnswerStatus(303, { location: 'https://x' })).toBeNull();
    expect(largeAnswerStatus(302, { [LARGE_ANSWER_HEADER]: '200', location: 'https://x' })).toBeNull();
    expect(largeAnswerStatus(303, { [LARGE_ANSWER_HEADER]: '500', location: 'https://x' })).toBeNull();
    expect(largeAnswerStatus(303, { [LARGE_ANSWER_HEADER]: '200' })).toBeNull();
  });
  it('goes only to an https S3 address', () => {
    expect(isS3Link('https://es-files.s3.us-east-2.amazonaws.com/private/exports/a/b.csv?X=1')).toBe(true);
    expect(isS3Link('https://es-files.s3.amazonaws.com/a')).toBe(true);
    expect(isS3Link('http://es-files.s3.us-east-2.amazonaws.com/a')).toBe(false);
    expect(isS3Link('https://evil.example.com/s3.amazonaws.com')).toBe(false);
    expect(isS3Link('https://s3.amazonaws.com.evil.com/a')).toBe(false);
    expect(isS3Link('not a url')).toBe(false);
  });
});
