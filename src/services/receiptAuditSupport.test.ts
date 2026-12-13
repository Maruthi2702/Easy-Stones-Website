/**
 * The audit download's supporting parts: whether it is on at all, the one S3 listing the plan's sizes come from, the empty index,
 * the ready notice (an email and a push to the person who asked, only), the Render sweep timer and the 5-minute download link —
 * and the two ways a run ends before it writes anything (no S3, a request that was deleted).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { read, utils } from 'xlsx';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import { useAppDbForTests } from '../db/appDb.ts';
import type { Db } from '../db/copy/plan.ts';
import * as audits from '../db/cardReceipts/audits.ts';

const mocks = vi.hoisted(() => ({
  findUsers: vi.fn(), sendEmail: vi.fn(), sendPush: vi.fn(), startBackground: vi.fn(async (_n: string, _p: unknown, run: () => Promise<unknown>) => { await run(); return 'inline'; })
}));
vi.mock('../db/staff/index.ts', () => ({ findUsers: mocks.findUsers }));
vi.mock('./emailService.ts', () => ({ sendEmail: mocks.sendEmail }));
vi.mock('./apns.ts', () => ({ sendPushToUsers: mocks.sendPush }));
vi.mock('./backgroundJob.ts', () => ({ startBackground: mocks.startBackground }));

const svc = await import('./receiptAudit.ts');
const { planAudit } = await import('../utils/receiptAudit.ts');

const hex = (n: number) => n.toString(16).padStart(24, '0');
const ENV = { FILES_BUCKET: 'bucket', FILE_STORE: 's3', AWS_REGION: 'us-east-2' };
let client: PGlite;
let db: Db;

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  useAppDbForTests(db);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(async () => {
  useAppDbForTests(null);
  await client.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const record = (over: Partial<audits.AuditRecord> = {}) => ({
  id: hex(1), requestedBy: hex(9), from: '2026-01-01', to: '2026-12-31', bank: '' as const, totalFiles: 2140, totalBytes: 1.1 * 1024 ** 3,
  parts: [{ n: 1 }, { n: 2 }, { n: 3 }], ...over
}) as unknown as audits.AuditRecord;

describe('auditsAvailable', () => {
  it('needs the files bucket and S3 as the store', () => {
    expect(svc.auditsAvailable(ENV)).toBe(true);
    expect(svc.auditsAvailable({ ...ENV, FILE_STORE: 'S3' })).toBe(true);
    expect(svc.auditsAvailable({ FILES_BUCKET: 'b', FILE_STORE: 'cloudinary' })).toBe(false);
    expect(svc.auditsAvailable({ FILE_STORE: 's3' })).toBe(false);
    expect(svc.auditsAvailable({})).toBe(false);
  });
});

describe('receiptFileSizes', () => {
  it('lists every page of the private folder into key → size', async () => {
    const send = vi.fn()
      .mockResolvedValueOnce({ Contents: [{ Key: 'private/CardReceipts/a.jpg', Size: 10 }, { Size: 5 }], IsTruncated: true, NextContinuationToken: 't2' })
      .mockResolvedValueOnce({ Contents: [{ Key: 'private/CardReceipts/b.pdf' }], IsTruncated: false });
    const sizes = await svc.receiptFileSizes(ENV, { send } as never);
    expect([...sizes]).toEqual([['private/CardReceipts/a.jpg', 10], ['private/CardReceipts/b.pdf', 0]]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]![0].input).toMatchObject({ Bucket: 'bucket', Prefix: 'private/CardReceipts/', ContinuationToken: 't2' });
  });
  it('an empty bucket is an empty map', async () => {
    expect((await svc.receiptFileSizes(ENV, { send: vi.fn().mockResolvedValue({}) } as never)).size).toBe(0);
  });
});

describe('indexWorkbook, partsFor and the part key', () => {
  it('an index with no charges says so rather than being an empty file', () => {
    const sheet = read(svc.indexWorkbook([])).Sheets.Receipts!;
    expect(utils.sheet_to_json(sheet)).toEqual([{ Note: 'No charges in this period.' }]);
  });
  it('names every ZIP and keeps it under the request’s own folder', () => {
    const parts = svc.partsFor('abc', { from: '2026-01-01', to: '2026-12-31', bank: 'amex' }, [{ n: 1, files: 3, bytes: 30 }, { n: 2, files: 1, bytes: 10 }]);
    expect(parts.map((p) => p.name)).toEqual(['receipts-2026-amex-part-1-of-2.zip', 'receipts-2026-amex-part-2-of-2.zip']);
    expect(parts[0]).toMatchObject({ key: svc.auditPartKey('abc', parts[0]!.name), zipBytes: 0, doneAt: null, files: 3, bytes: 30 });
    expect(svc.auditPartKey('abc', 'x.zip')).toMatch(/abc\/x\.zip$/);
  });
});

describe('readyWords', () => {
  it('says the bank, the period, how many ZIPs and how long they stay', () => {
    const w = svc.readyWords(record());
    expect(w.push.title).toBe('Receipts for audit are ready');
    expect(w.push.body).toBe('Amex and Encore, 01-01-2026 to 12-31-2026: 3 ZIPs. Download within 24 hours.');
    expect(w.subject).toBe('Receipts for audit are ready (Amex and Encore, 01-01-2026 to 12-31-2026)');
    expect(w.lines[1]).toMatch(/2,140 files, about .* in 3 ZIPs\./);
  });
  it('names one bank and one ZIP', () => {
    expect(svc.readyWords(record({ bank: 'encore', parts: [{ n: 1 }] as never })).push.body).toContain('Encore, 01-01-2026 to 12-31-2026: one ZIP.');
    expect(svc.readyWords(record({ bank: 'amex' })).subject).toContain('(Amex,');
  });
});

describe('the download link', () => {
  it('is a signed link to the key, good for five minutes', async () => {
    const url = await svc.auditDownloadLink('private/exports/receipt-audits/x/a.zip', {
      env: ENV, credentials: async () => ({ accessKeyId: 'AK', secretAccessKey: 'SK' }), now: new Date('2026-12-12T10:00:00Z')
    });
    expect(url).toContain('bucket');
    expect(url).toContain('receipt-audits/x/a.zip');
    expect(url).toMatch(/X-Amz-Expires=300/);
    expect(url).toContain('X-Amz-Credential=AK');
  });
});

describe('a run that cannot start', () => {
  const plan = () => planAudit([], new Map(), {});
  const make = async (id: string) => {
    const choice = { from: '2026-01-01', to: '2026-12-31', bank: '' as const };
    await audits.createAudit({
      id, requestedBy: hex(900), requestedByName: 'Accounting', ...choice, includeVoided: false,
      plan: { entries: [], rows: [], receipts: 0, noFile: 0 }, parts: svc.partsFor(id, choice, [{ n: 1, files: 0, bytes: 0 }]), totalFiles: plan().files, totalBytes: 0
    });
  };

  it('fails the request, saying why, when the store is not S3', async () => {
    const id = hex(11);
    await make(id);
    const out = await svc.buildAudit(id, {}, { env: ENV, store: null, log: { log() {}, error() {} } });
    expect(out).toMatchObject({ state: 'failed', note: 'no S3' });
    expect(await audits.getAudit(id)).toMatchObject({ status: 'failed', error: 'File storage is not S3 on this server.' });
  });
  it('fails the same way without a bucket', async () => {
    const id = hex(12);
    await make(id);
    expect((await svc.buildAudit(id, {}, { env: {}, store: { get: async () => null } })).state).toBe('failed');
  });
});

describe('sweepAudits', () => {
  it('is off without S3', async () => { expect(await svc.sweepAudits(new Date(), { env: {} })).toBe('off (needs FILE_STORE=s3)'); });
  it('says when nothing is waiting', async () => { expect(await svc.sweepAudits(new Date(), { env: ENV })).toBe('none waiting'); });
  it('carries on with each request left waiting and reports each', async () => {
    const id = hex(21);
    const choice = { from: '2026-01-01', to: '2026-12-31', bank: '' as const };
    await audits.createAudit({
      id, requestedBy: hex(900), requestedByName: 'Accounting', ...choice, includeVoided: false,
      plan: { entries: [], rows: [], receipts: 0, noFile: 0 }, parts: svc.partsFor(id, choice, [{ n: 1, files: 0, bytes: 0 }]), totalFiles: 0, totalBytes: 0
    });
    const note = await svc.sweepAudits(new Date(), { env: ENV, store: null, log: { log() {}, error() {} } });
    expect(note).toBe(`${id.slice(-6)}: no S3`);
  });
});

describe('startAudit and the Render timer', () => {
  it('startAudit hands the request to the background job', async () => {
    svc.startAudit(hex(31));
    expect(mocks.startBackground).toHaveBeenCalledWith('receipt-audit-zips', { id: hex(31) }, expect.any(Function));
  });

  it('the sweep timer does nothing off S3', () => {
    vi.useFakeTimers();
    const before = vi.getTimerCount();
    const saved = { ...process.env };
    delete process.env.FILES_BUCKET;
    svc.startReceiptAuditSweep();
    expect(vi.getTimerCount()).toBe(before);
    Object.assign(process.env, saved);
  });

  it('with S3 it checks 30 seconds after start and then every two minutes, quietly when nothing waits', async () => {
    vi.useFakeTimers();
    process.env.FILES_BUCKET = 'bucket';
    process.env.FILE_STORE = 's3';
    try {
      svc.startReceiptAuditSweep();
      await vi.advanceTimersByTimeAsync(30_000);
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect(console.error).not.toHaveBeenCalled();
      expect(console.log).not.toHaveBeenCalled();
    } finally { delete process.env.FILES_BUCKET; delete process.env.FILE_STORE; }
  });
});

describe('telling the person it is ready', () => {
  const ready = async (id: string) => {
    const choice = { from: '2026-01-01', to: '2026-12-31', bank: '' as const };
    await audits.createAudit({
      id, requestedBy: hex(900), requestedByName: 'Accounting', ...choice, includeVoided: false,
      plan: { entries: [], rows: [], receipts: 0, noFile: 0 }, parts: svc.partsFor(id, choice, [{ n: 1, files: 0, bytes: 0 }]), totalFiles: 0, totalBytes: 0
    });
    return svc.buildAudit(id, {}, { env: ENV, store: { get: async () => null }, s3: { send: async (c: { constructor: { name: string } }) => (c.constructor.name === 'CreateMultipartUploadCommand' ? { UploadId: 'u' } : { ETag: '"1"' }) } as never, log: { log() {}, error() {} } });
  };

  it('sends an email with a link to Credit Card Receipts and a push, to the person who asked only', async () => {
    process.env.FRONTEND_URL = 'https://app.test/';
    mocks.findUsers.mockResolvedValue([{ email: ' acct@example.com ' }]);
    mocks.sendEmail.mockResolvedValue({ success: true });
    try {
      expect((await ready(hex(41))).state).toBe('ready');
    } finally { delete process.env.FRONTEND_URL; }
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    const mail = mocks.sendEmail.mock.calls[0]![0];
    expect(mail.to).toBe('acct@example.com');
    expect(mail.subject).toMatch(/^Receipts for audit are ready/);
    expect(mail.html).toContain('https://app.test');
    expect(mocks.sendPush).toHaveBeenCalledWith([hex(900)], expect.objectContaining({ title: 'Receipts for audit are ready' }));
  });

  it('sends only the push when the person has no email, and logs a refused email', async () => {
    mocks.findUsers.mockResolvedValue([{}]);
    await ready(hex(42));
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.sendPush).toHaveBeenCalled();
    mocks.findUsers.mockResolvedValue([{ email: 'a@b.c' }]);
    mocks.sendEmail.mockResolvedValue({ success: false, error: 'bounced' });
    await ready(hex(43));
    expect((console.error as ReturnType<typeof vi.fn>).mock.calls.some((c) => String(c[0]).includes('bounced'))).toBe(true);
  });

  it('a notice that fails never fails the run', async () => {
    mocks.findUsers.mockRejectedValue(new Error('staff down'));
    expect((await ready(hex(44))).state).toBe('ready');
  });
});
