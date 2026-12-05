import express from 'express';
import { describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { isStagedKeyFor, stagedKeyFor, stagedOr, stagingEnabled } from './stagedUploads.ts';
import { presignS3Post } from './s3Presign.ts';
import createUploadsRouter from '../routes/uploads.ts';

const creds = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', sessionToken: 'tok' };

describe('staged keys', () => {
  it('sit under the person and keep only safe characters', () => {
    const key = stagedKeyFor('u_1', '../../Plan A (final).pdf', 'abc');
    expect(key).toBe('staged/u_1/abc-_._Plan_A_final_.pdf');
    expect(isStagedKeyFor(key, 'u_1')).toBe(true);
    expect(isStagedKeyFor(stagedKeyFor('u_1', 'a..b.pdf'), 'u_1')).toBe(true); // a name with two dots still works
  });
  it('are only usable by the person who staged them', () => {
    const key = stagedKeyFor('u1', 'a.pdf');
    expect(isStagedKeyFor(key, 'u1')).toBe(true);
    expect(isStagedKeyFor(key, 'u2')).toBe(false);
    expect(isStagedKeyFor('staged/u1/../u2/x.pdf', 'u1')).toBe(false);
    expect(isStagedKeyFor('Resources/res_1.pdf', 'u1')).toBe(false);
    expect(isStagedKeyFor(undefined, 'u1')).toBe(false);
  });
  it('is off unless asked for and S3 is the store', () => {
    expect(stagingEnabled({})).toBe(false);
    expect(stagingEnabled({ STAGED_UPLOADS: 'on', FILE_STORE: 's3' })).toBe(false);
    expect(stagingEnabled({ STAGED_UPLOADS: 'on', FILE_STORE: 's3', FILES_BUCKET: 'b' })).toBe(true);
    expect(stagingEnabled({ STAGED_UPLOADS: 'on', FILE_STORE: 'cloudinary', FILES_BUCKET: 'b' })).toBe(false);
  });
});

describe('the S3 form', () => {
  const at = new Date('2026-12-05T10:00:00Z');
  const form = presignS3Post({ bucket: 'es-files', region: 'us-east-2', key: 'staged/u1/a.pdf', maxBytes: 1000, credentials: creds, now: at });
  it('names the bucket address, the key and the signing fields', () => {
    expect(form.url).toBe('https://es-files.s3.us-east-2.amazonaws.com/');
    expect(form.fields).toMatchObject({ key: 'staged/u1/a.pdf', 'x-amz-algorithm': 'AWS4-HMAC-SHA256', 'x-amz-date': '20261205T100000Z', 'x-amz-credential': 'AKIAIOSFODNN7EXAMPLE/20261205/us-east-2/s3/aws4_request', 'x-amz-security-token': 'tok' });
  });
  it('holds S3 to this key, this size and ten minutes', () => {
    const policy = JSON.parse(Buffer.from(form.fields.policy, 'base64').toString());
    expect(policy.expiration).toBe('2026-12-05T10:10:00.000Z');
    expect(policy.conditions).toEqual(expect.arrayContaining([{ bucket: 'es-files' }, { key: 'staged/u1/a.pdf' }, ['content-length-range', 1, 1000], { 'x-amz-security-token': 'tok' }]));
  });
  it('signs the policy with the key derived for that day, region and service', () => {
    const h = (k: string | Buffer, d: string) => createHmac('sha256', k).update(d).digest();
    const signingKey = h(h(h(h('AWS4' + creds.secretAccessKey, '20261205'), 'us-east-2'), 's3'), 'aws4_request');
    expect(form.fields['x-amz-signature']).toBe(createHmac('sha256', signingKey).update(form.fields.policy).digest('hex'));
  });
  it('refuses a missing size limit', () => {
    expect(() => presignS3Post({ bucket: 'b', region: 'r', key: 'k', maxBytes: 0, credentials: creds })).toThrow('needs');
  });
});

const listen = async (app: express.Express) => {
  const server = createServer(app); await new Promise<void>((r) => server.listen(0, r));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
};
const asUser = (id: string): express.RequestHandler => (req, _res, next) => { (req as unknown as { userId: string }).userId = id; next(); };
const open: express.RequestHandler = (_req, _res, next) => next();

describe('POST /api/uploads/presign', () => {
  const app = (env: NodeJS.ProcessEnv, auth: express.RequestHandler = asUser('u1')) => {
    const a = express();
    a.use('/api/uploads', createUploadsRouter({ authenticate: auth, requireSalesPage: open, credentials: async () => creds, env, now: () => new Date('2026-12-05T10:00:00Z') }));
    return a;
  };
  const on = { STAGED_UPLOADS: 'on', FILE_STORE: 's3', FILES_BUCKET: 'es-files', AWS_REGION: 'us-east-2' };
  const post = (base: string, body: unknown) => fetch(`${base}/api/uploads/presign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('answers 404 while staging is off, so the app sends files the usual way', async () => {
    const s = await listen(app({})); expect((await post(s.base, { purpose: 'team-files', filename: 'a.pdf', size: 9e6 })).status).toBe(404); await s.close();
  });
  it('gives a form for the person’s own folder, with the limit for the purpose', async () => {
    const s = await listen(app(on));
    const res = await post(s.base, { purpose: 'team-files', filename: 'Plan.pdf', size: 50 * 1024 * 1024 });
    const body = await res.json() as { key: string; url: string; maxBytes: number; fields: Record<string, string> };
    expect(res.status).toBe(200); expect(body.key.startsWith('staged/u1/')).toBe(true); expect(body.maxBytes).toBe(200 * 1024 * 1024);
    expect(body.fields.key).toBe(body.key); await s.close();
  });
  it('refuses an unknown purpose, a missing name, an empty or oversize file', async () => {
    const s = await listen(app(on));
    expect((await post(s.base, { purpose: 'everything', filename: 'a', size: 1 })).status).toBe(400);
    expect((await post(s.base, { purpose: 'team-files', filename: ' ', size: 1 })).status).toBe(400);
    expect((await post(s.base, { purpose: 'team-files', filename: 'a', size: 0 })).status).toBe(400);
    expect((await post(s.base, { purpose: 'team-files', filename: 'a', size: 201 * 1024 * 1024 })).status).toBe(413);
    await s.close();
  });
  it('needs a signed-in person', async () => {
    const s = await listen(app(on, (_req, res) => void res.status(401).json({ message: 'no' })));
    expect((await post(s.base, { purpose: 'team-files', filename: 'a', size: 1 })).status).toBe(401); await s.close();
  });
});

describe('adopting a staged file', () => {
  const store = (found: { body: Buffer; contentType: string; metadata: Record<string, string> } | null) => {
    const remove = vi.fn(async (_id?: string) => true);
    return { remove, store: (): { get: (key: string) => Promise<typeof found>; remove: typeof remove } | null => ({ get: vi.fn(async () => found), remove }) };
  };
  const run = async (deps: ReturnType<typeof store>, body: unknown, multer = vi.fn((_req, _res, next) => next())) => {
    const seen: { file?: Record<string, unknown>; viaMulter: boolean } = { viaMulter: false };
    const a = express(); a.use(express.json());
    a.post('/x', asUser('u1'), stagedOr(multer as unknown as express.RequestHandler, { store: deps.store, userIdOf: (req) => (req as unknown as { userId: string }).userId }), (req, res) => { seen.file = (req as unknown as { file?: Record<string, unknown> }).file; res.json({ ok: true }); });
    const s = await listen(a);
    const res = await fetch(`${s.base}/x`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    await s.close();
    return { res, seen, multer };
  };
  const file = { body: Buffer.from('hello'), contentType: 'application/pdf', metadata: {} };

  it('presents the staged object as the uploaded file and removes it', async () => {
    const d = store(file);
    const { res, seen } = await run(d, { stagedKey: stagedKeyFor('u1', 'a.pdf', 'r'), filename: 'Plan.pdf' });
    expect(res.status).toBe(200);
    expect(seen.file).toMatchObject({ originalname: 'Plan.pdf', mimetype: 'application/pdf', size: 5 });
    expect((seen.file!.buffer as Buffer).toString()).toBe('hello');
    expect(d.remove).toHaveBeenCalledWith('s3:staged/u1/r-a.pdf');
  });
  it('sends anything without a stagedKey to multer, untouched', async () => {
    const d = store(file);
    const { multer, seen } = await run(d, { name: 'a link' });
    expect(multer).toHaveBeenCalledOnce(); expect(seen.file).toBeUndefined();
  });
  it('refuses somebody else’s key, a missing object and a missing store', async () => {
    expect((await run(store(file), { stagedKey: stagedKeyFor('u2', 'a.pdf') })).res.status).toBe(400);
    expect((await run(store(null), { stagedKey: stagedKeyFor('u1', 'a.pdf') })).res.status).toBe(400);
    expect((await run({ remove: vi.fn(async () => true), store: () => null }, { stagedKey: stagedKeyFor('u1', 'a.pdf') })).res.status).toBe(400);
  });
});
