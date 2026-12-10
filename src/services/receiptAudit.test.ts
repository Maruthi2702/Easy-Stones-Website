/**
 * Download receipts for audit, end to end on an in-memory Postgres: a request is saved with its plan, the job writes each
 * ZIP to a fake S3 (multipart, as the real one), carries on after stopping for time, never writes one twice, and says
 * it's ready.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { read, utils } from 'xlsx';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import { useAppDbForTests } from '../db/appDb.ts';
import type { Db } from '../db/copy/plan.ts';
import * as audits from '../db/cardReceipts/audits.ts';
import { buildAudit, partsFor, sweepAudits } from './receiptAudit.ts';
import { planAudit, type AuditExpense } from '../utils/receiptAudit.ts';
import { readZip } from './zipReader.testutil.ts';
import type { S3Sender } from './s3MultipartSink.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const fileUrl = (n: number) => `/api/card-receipts/files/img_1732000000000_${hex(n)}.jpg`;
const key = (n: number) => `private/CardReceipts/img_1732000000000_${hex(n)}.jpg`;
const ENV = { FILES_BUCKET: 'bucket', FILE_STORE: 's3', AWS_REGION: 'us-east-2' };
const BY = hex(900);

let client: PGlite;
let db: Db;

/** A fake S3 that keeps multipart uploads like the real one: pieces by number, the object only once completed. */
function fakeS3() {
  const objects = new Map<string, { body: Buffer; disposition: string }>();
  const open = new Map<string, { key: string; pieces: Map<number, Buffer>; disposition: string }>();
  let n = 0;
  const calls: string[] = [];
  const s3: S3Sender = {
    async send(cmd: { constructor: { name: string }; input: Record<string, unknown> }) {
      const name = cmd.constructor.name;
      calls.push(name);
      const i = cmd.input;
      if (name === 'CreateMultipartUploadCommand') {
        const id = `u${++n}`;
        open.set(id, { key: String(i.Key), pieces: new Map(), disposition: String(i.ContentDisposition ?? '') });
        return { UploadId: id };
      }
      if (name === 'UploadPartCommand') {
        open.get(String(i.UploadId))!.pieces.set(Number(i.PartNumber), Buffer.from(i.Body as Buffer));
        return { ETag: `"${i.PartNumber}"` };
      }
      if (name === 'CompleteMultipartUploadCommand') {
        const up = open.get(String(i.UploadId))!;
        const parts = (i.MultipartUpload as { Parts: { PartNumber: number }[] }).Parts;
        objects.set(up.key, { body: Buffer.concat(parts.map((p) => up.pieces.get(p.PartNumber)!)), disposition: up.disposition });
        open.delete(String(i.UploadId));
        return {};
      }
      if (name === 'AbortMultipartUploadCommand') { open.delete(String(i.UploadId)); return {}; }
      throw new Error(`unexpected ${name}`);
    }
  } as unknown as S3Sender;
  return { s3, objects, open, calls };
}

const files: Record<string, Buffer> = {};
const store = { get: async (k: string) => (files[k] ? { body: files[k]!, contentType: 'image/jpeg', metadata: {} } : null) };

const expense = (n: number, over: Partial<AuditExpense> = {}): AuditExpense => ({
  id: hex(n), date: `2026-11-${String(n).padStart(2, '0')}`, location: 'Seattle', holderName: 'Maruthi', cardLabel: 'MARU92069', issuer: 'amex',
  merchant: `Shop ${n}`, cents: 1000 * n, category: 'meals', status: 'approved', receiptUrl: fileUrl(n), ...over
});

async function request(id: string, list: AuditExpense[], partBytes: number) {
  const sizes = new Map(Object.entries(files).map(([k, b]) => [k, b.length]));
  const plan = planAudit(list, sizes, { partBytes });
  const choice = { from: '2026-01-01', to: '2026-12-31', bank: '' as const };
  await audits.createAudit({
    id, requestedBy: BY, requestedByName: 'Accounting', ...choice, includeVoided: false,
    plan: { entries: plan.entries, rows: plan.rows, receipts: plan.receipts, noFile: plan.noFile },
    parts: partsFor(id, choice, plan.parts), totalFiles: plan.files, totalBytes: plan.bytes
  });
  return plan;
}

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  useAppDbForTests(db);
  for (const k of Object.keys(files)) delete files[k];
  for (let n = 1; n <= 4; n++) files[key(n)] = Buffer.alloc(100 + n, n);
});
afterEach(async () => {
  useAppDbForTests(null);
  await client.close();
});

describe('buildAudit', () => {
  it('writes every ZIP with the index and the files, then marks the request ready and tells the person once', async () => {
    const id = hex(1);
    await request(id, [expense(1), expense(2), expense(3), expense(4), expense(5, { receiptUrl: '', lostReason: 'lost' })], 250);
    const fake = fakeS3();
    const told: string[] = [];
    const out = await buildAudit(id, {}, { env: ENV, store, s3: fake.s3, notify: async (r) => { told.push(r.id); } });
    expect(out.state).toBe('ready');
    expect(told).toEqual([id]);

    const record = (await audits.getAudit(id))!;
    expect(record.status).toBe('ready');
    expect(record.parts.map((p) => p.name)).toEqual(['receipts-2026-amex-encore-part-1-of-2.zip', 'receipts-2026-amex-encore-part-2-of-2.zip']);
    expect(record.doneFiles).toBe(4);
    expect(record.expiresAt!.getTime() - record.readyAt!.getTime()).toBe(24 * 3600_000);

    const first = fake.objects.get(record.parts[0]!.key)!;
    expect(first.disposition).toBe('attachment; filename="receipts-2026-amex-encore-part-1-of-2.zip"');
    const entries = readZip(first.body);
    expect(entries.map((e) => e.name)).toEqual([
      'Receipts index.xlsx',
      'Amex/2026-11/2026-11-01 MARU92069 Shop 1 10.00.jpg',
      'Amex/2026-11/2026-11-02 MARU92069 Shop 2 20.00.jpg'
    ]);
    expect(entries[1]!.data).toEqual(files[key(1)]);
    const sheet = read(entries[0]!.data).Sheets.Receipts!;
    const rows = utils.sheet_to_json<Record<string, string>>(sheet);
    expect(rows).toHaveLength(6);
    expect(rows.at(-1)).toMatchObject({ 'Transaction Date': 'Amex total', 'Spent Amount': 150, Bank: 'Amex', File: '5 charges' });
    expect(rows.find((r) => r.Description === 'SHOP 5')!.File).toBe('No file · Lost receipt: lost');
    expect(rows.find((r) => r.Description === 'SHOP 4')!.ZIP).toBe('receipts-2026-amex-encore-part-2-of-2.zip');
    expect(readZip(fake.objects.get(record.parts[1]!.key)!.body).map((e) => e.name)).toEqual([
      'Receipts index.xlsx', 'Amex/2026-11/2026-11-03 MARU92069 Shop 3 30.00.jpg', 'Amex/2026-11/2026-11-04 MARU92069 Shop 4 40.00.jpg'
    ]);

    // Done is done: another run finds nothing to do.
    expect((await buildAudit(id, {}, { env: ENV, store, s3: fake.s3 })).state).toBe('busy');
  });

  it('stops between ZIPs when its time is up, and the next run carries on from the next one', async () => {
    const id = hex(2);
    await request(id, [expense(1), expense(2), expense(3), expense(4)], 150);
    const fake = fakeS3();
    let clock = Date.parse('2026-12-09T10:00:00Z');
    const now = () => { clock += 1000; return new Date(clock); };
    const first = await buildAudit(id, { stopAfterMs: 2500 }, { env: ENV, store, s3: fake.s3, now, notify: async () => {} });
    expect(first.state).toBe('paused');
    const halfway = (await audits.getAudit(id))!;
    expect(halfway.status).toBe('working');
    const written = halfway.parts.filter((p) => p.doneAt).length;
    expect(written).toBeGreaterThan(0);
    expect(written).toBeLessThan(4);

    const second = await sweepAudits(new Date(clock + 1000), { env: ENV, store, s3: fake.s3, notify: async () => {} });
    expect(second).toMatch(/ZIPs written/);
    expect((await audits.getAudit(id))!.status).toBe('ready');
    expect(fake.calls.filter((c) => c === 'CompleteMultipartUploadCommand')).toHaveLength(4);
  });

  it('lists a file it could not read inside the ZIP instead of failing', async () => {
    const id = hex(3);
    await request(id, [expense(1), expense(2)], 10_000);
    delete files[key(2)];
    const fake = fakeS3();
    const out = await buildAudit(id, {}, { env: ENV, store, s3: fake.s3, notify: async () => {}, log: { log() {}, error() {} } });
    expect(out.state).toBe('ready');
    const names = readZip(fake.objects.get((await audits.getAudit(id))!.parts[0]!.key)!.body).map((e) => e.name);
    expect(names).toContain('Files that could not be read.txt');
  });

  it('throws away a half-written ZIP on an error and tries again later, then gives up', async () => {
    const id = hex(4);
    await request(id, [expense(1)], 10_000);
    const fake = fakeS3();
    const broken = { get: async () => { throw new Error('S3 is down'); } };
    const quiet = { log() {}, error() {} };
    for (let i = 1; i < 4; i++) {
      const out = await buildAudit(id, {}, { env: ENV, store: broken, s3: fake.s3, log: quiet });
      expect(out.state).toBe('paused');
      expect(fake.open.size).toBe(0);
    }
    const last = await buildAudit(id, {}, { env: ENV, store: broken, s3: fake.s3, log: quiet });
    expect(last.state).toBe('failed');
    expect((await audits.getAudit(id))!).toMatchObject({ status: 'failed', error: 'S3 is down' });
  });

  it('never lets two runners write the same request', async () => {
    const id = hex(5);
    await request(id, [expense(1)], 10_000);
    expect(await audits.claimAudit(id, new Date(), 60_000)).toBe(true);
    expect((await buildAudit(id, {}, { env: ENV, store, s3: fakeS3().s3 })).state).toBe('busy');
  });
});
