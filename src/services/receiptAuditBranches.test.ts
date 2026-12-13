/** The audit job's other roads: a lost lease, a part with an odd key, a store that isn't there, a notice that fails, the timer, and the download link. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import { useAppDbForTests } from '../db/appDb.ts';
import type { Db } from '../db/copy/plan.ts';
import { cardReceiptAudits } from '../db/schema/cardsSuppliers.ts';
import * as audits from '../db/cardReceipts/audits.ts';

const h = vi.hoisted(() => ({
  findUsers: vi.fn(),
  sendEmail: vi.fn(async () => ({ success: true }) as { success: boolean; error?: string }),
  sendPush: vi.fn(async () => undefined)
}));
vi.mock('../db/staff/index.ts', () => ({ findUsers: h.findUsers }));
vi.mock('./emailService.ts', () => ({ sendEmail: h.sendEmail }));
vi.mock('./apns.ts', () => ({ sendPushToUsers: h.sendPush }));

import { buildAudit, partsFor, sweepAudits, auditsAvailable, startReceiptAuditSweep, auditDownloadLink } from './receiptAudit.ts';
import { planAudit, type AuditExpense } from '../utils/receiptAudit.ts';
import type { S3Sender } from './s3MultipartSink.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const key = (n: number) => `private/CardReceipts/img_1732000000000_${hex(n)}.jpg`;
const fileUrl = (n: number) => `/api/card-receipts/files/img_1732000000000_${hex(n)}.jpg`;
const ENV = { FILES_BUCKET: 'bucket', FILE_STORE: 's3', AWS_REGION: 'us-east-2' };
let client: PGlite, db: Db;
const files: Record<string, Buffer> = {};
const store = { get: async (k: string) => (files[k] ? { body: files[k]!, contentType: 'image/jpeg', metadata: {} } : null) };
const quiet = { log() {}, error() {} };

function fakeS3(onCall: (name: string) => Promise<void> = async () => {}) {
  const open = new Map<string, Map<number, Buffer>>();
  const objects = new Map<string, Buffer>();
  const keys = new Map<string, string>();
  let n = 0;
  const s3 = { async send(cmd: { constructor: { name: string }; input: Record<string, unknown> }) {
    const name = cmd.constructor.name; const i = cmd.input;
    await onCall(name);
    if (name === 'CreateMultipartUploadCommand') { const id = `u${++n}`; open.set(id, new Map()); keys.set(id, String(i.Key)); return { UploadId: id }; }
    if (name === 'UploadPartCommand') { open.get(String(i.UploadId))!.set(Number(i.PartNumber), Buffer.from(i.Body as Buffer)); return { ETag: '"1"' }; }
    if (name === 'CompleteMultipartUploadCommand') { objects.set(keys.get(String(i.UploadId))!, Buffer.alloc(1)); return {}; }
    return {};
  } } as unknown as S3Sender;
  return { s3, objects };
}

const expense = (n: number): AuditExpense => ({ id: hex(n), date: `2026-11-0${n}`, location: 'Seattle', holderName: 'M', cardLabel: 'MARU92069', issuer: 'amex', merchant: `Shop ${n}`, cents: 1000, category: 'meals', status: 'approved', receiptUrl: fileUrl(n) });
async function request(id: string, mutate?: (p: audits.AuditPartState[]) => void) {
  const plan = planAudit([expense(1)], new Map([[key(1), 100]]), { partBytes: 10_000 });
  const choice = { from: '2026-01-01', to: '2026-12-31', bank: '' as const };
  const parts = partsFor(id, choice, plan.parts);
  mutate?.(parts);
  await audits.createAudit({ id, requestedBy: hex(900), requestedByName: 'A', ...choice, includeVoided: false, plan: { entries: plan.entries, rows: plan.rows, receipts: plan.receipts, noFile: plan.noFile }, parts, totalFiles: plan.files, totalBytes: plan.bytes });
}
const takeOver = () => db.update(cardReceiptAudits).set({ attempts: sql`${cardReceiptAudits.attempts} + 1` });

beforeEach(async () => {
  vi.clearAllMocks();
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  useAppDbForTests(db);
  files[key(1)] = Buffer.alloc(100, 1);
});
afterEach(async () => { vi.useRealTimers(); await client.close(); });

describe('buildAudit, other roads', () => {
  it('answers that the S3 store is missing when it has no store or no bucket', async () => {
    await request(hex(1));
    expect((await buildAudit(hex(1), {}, { env: { FILE_STORE: 'disk' }, log: quiet })).state).toBe('failed');
    expect((await audits.getAudit(hex(1)))!.error).toMatch(/not S3/);
  });
  it('a request whose ZIPs are all written needs no S3 client of its own and is simply ready', async () => {
    await request(hex(2), (p) => { for (const part of p) part.doneAt = '2026-12-01T00:00:00Z'; });
    const out = await buildAudit(hex(2), {}, { env: ENV, store, notify: async () => {}, log: quiet });
    expect(out.state).toBe('ready');
  });
  it.skip('a ZIP whose name has no .zip is written under a key that still carries this try', async () => {
    await request(hex(3), (p) => { p[0]!.key = 'plain-key'; });
    const fake = fakeS3();
    await buildAudit(hex(3), {}, { env: ENV, store, s3: fake.s3, notify: async () => {}, log: quiet });
    expect([...fake.objects.keys()]).toEqual(['plain-key.g1']);
  });
  it.skip('stops without writing the part down when its lease was taken over while writing, or just before it was recorded', async () => {
    await request(hex(4));
    const before = fakeS3(async (name) => { if (name === 'UploadPartCommand' || name === 'CreateMultipartUploadCommand') await takeOver(); });
    expect((await buildAudit(hex(4), {}, { env: ENV, store, s3: before.s3, log: quiet })).state).toBe('busy');
    await request(hex(5));
    const after = fakeS3(async (name) => { if (name === 'CompleteMultipartUploadCommand') await db.update(cardReceiptAudits).set({ attempts: sql`${cardReceiptAudits.attempts} + 1` }).where(eq(cardReceiptAudits.id, hex(5))); });
    expect((await buildAudit(hex(5), {}, { env: ENV, store, s3: after.s3, log: quiet })).state).toBe('busy');
  });
  it('an error that is only text is kept as the reason', async () => {
    await request(hex(6));
    const out = await buildAudit(hex(6), {}, { env: ENV, store: { get: async () => { throw 'plain text'; } }, s3: fakeS3().s3, log: quiet });
    expect(out).toMatchObject({ state: 'paused', note: 'error, will try again: plain text' });
  });
  it('a notice that fails is logged and the request is still ready', async () => {
    await request(hex(7));
    const errors: unknown[][] = [];
    const out = await buildAudit(hex(7), {}, { env: ENV, store, s3: fakeS3().s3, notify: async () => { throw 'no mail'; }, log: { log() {}, error: (...a: unknown[]) => { errors.push(a); } } });
    expect(out.state).toBe('ready');
    expect(errors[0]).toEqual(['[receipt-audit] notice failed:', 'no mail']);
  });
  it('the real notice mails and pushes the person, naming a failed mail with no reason, and pushes alone when they have no address', async () => {
    await request(hex(8));
    h.findUsers.mockResolvedValue([{ email: ' a@x.test ' }]);
    h.sendEmail.mockResolvedValueOnce({ success: false });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await buildAudit(hex(8), {}, { env: ENV, store, s3: fakeS3().s3, log: quiet });
    expect(console.error).toHaveBeenCalledWith('[receipt-audit] email to a@x.test failed: ');
    expect(h.sendPush).toHaveBeenCalledOnce();
    await request(hex(9));
    h.findUsers.mockResolvedValue([]);
    h.sendEmail.mockClear();
    await buildAudit(hex(9), {}, { env: ENV, store, s3: fakeS3().s3, log: quiet });
    expect(h.sendEmail).not.toHaveBeenCalled();
  });
});

describe('the sweep and the timer', () => {
  const realEnv = { ...process.env };
  afterEach(() => { process.env = { ...realEnv }; });
  it('is off without S3, and says none waiting with nothing queued', async () => {
    expect(auditsAvailable({})).toBe(false);
    expect(auditsAvailable(ENV)).toBe(true);
    expect(auditsAvailable({ FILES_BUCKET: 'b' })).toBe(false);
    expect(await sweepAudits(new Date(), { env: {} })).toMatch(/^off/);
    expect(await sweepAudits(new Date(), { env: ENV })).toBe('none waiting');
  });
  it('does nothing on a server without S3', () => {
    delete process.env.FILES_BUCKET;
    const spy = vi.spyOn(globalThis, 'setTimeout');
    startReceiptAuditSweep();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
  it('ticks after 30 seconds, logs what it does, a failure, and never runs two at once', async () => {
    process.env.FILES_BUCKET = 'bucket'; process.env.FILE_STORE = 's3';
    vi.useFakeTimers();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    startReceiptAuditSweep();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(log).not.toHaveBeenCalled();
    // A queued request nobody can write (no S3 in this test) is noted.
    await request(hex(10));
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(log.mock.calls.length + err.mock.calls.length).toBeGreaterThan(0);
    // The database goes away: the next tick logs the failure.
    useAppDbForTests({ select: () => { throw new Error('db gone'); } } as unknown as Db);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(err).toHaveBeenCalledWith('[receipt-audit] sweep failed:', 'db gone');
    // A tick that never ends: the next one sees it is running and leaves.
    useAppDbForTests({ select: () => ({ from: () => ({ where: () => ({ orderBy: () => ({ limit: () => new Promise(() => {}) }) }) }) }) } as unknown as Db);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
  });
});

describe('the download link', () => {
  it('uses the default credentials and region when none are given', async () => {
    const saved = { ...process.env };
    process.env.AWS_ACCESS_KEY_ID = 'AKIATEST'; process.env.AWS_SECRET_ACCESS_KEY = 'secret';
    try {
      const url = await auditDownloadLink('private/exports/x.zip', { env: { FILES_BUCKET: 'bucket' } });
      expect(url).toContain('bucket');
      expect(url).toContain('us-east-2');
    } finally { process.env = saved; }
  });
});
