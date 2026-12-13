/**
 * Download receipts for audit — the server's side (rules: src/utils/receiptAudit.ts; data: src/db/cardReceipts/audits.ts).
 *
 *   1. The route plans the request (who may see what is decided there) and saves it: every file's S3 key and its place in
 *      the ZIPs, and the index's rows. Sizes come from one listing of `private/CardReceipts/` (`receiptFileSizes`).
 *   2. `buildAudit` writes the ZIPs one by one into `private/exports/receipt-audits/<id>/` (the bucket deletes that
 *      folder's files after a day), each streamed straight to S3, never held whole in memory, and each with the index.
 *      It runs in the background — the jobs function on Lambda, the server itself on Render — under the request's lease,
 *      and stops between ZIPs when its time is up; the sweeper (`sweepAudits`) carries on with anything left.
 *   3. When the last ZIP is written the person who asked gets an email and a push.
 *
 * A download is a fresh presigned link (`auditDownloadLink`), handed only to the person who asked.
 */
import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import * as XLSX from 'xlsx';
import * as audits from '../db/cardReceipts/audits.ts';
import type { AuditPartState } from '../db/cardReceipts/audits.ts';
import * as staffData from '../db/staff/index.ts';
import { getFileStore, type FileStore } from './fileStore.ts';
import { S3MultipartSink, type S3Sender } from './s3MultipartSink.ts';
import { ZipWriter } from './zipWriter.ts';
import { startBackground } from './backgroundJob.ts';
import { presignS3Url, type PresignCredentials } from './s3Presign.ts';
import { sendEmail as realSendEmail } from './emailService.ts';
import { sendPushToUsers } from './apns.ts';
import { siteBase } from './receiptReminders.ts';
import { SENDER_NAME } from '../utils/emailSender.ts';
import { RECEIPTS_PATH } from '../utils/receiptReminders.ts';
import {
  AUDIT_INDEX_NAME, AUDIT_KEEP_HOURS, AUDIT_ZIP_PREFIX, auditSummaryLines, auditZipName, rowsWithZipNames, sizeText, withBankTotals
} from '../utils/receiptAudit.ts';
import { PRIVATE_RECEIPT_KEY_PREFIX, usDate } from '../utils/cardReceipts.ts';

type Env = Record<string, string | undefined>;
const MIN = 60_000;
/** A run stops starting new ZIPs after this (the jobs function has 15 minutes; a 500 MB ZIP takes a minute or two). */
export const AUDIT_SLICE_MS = 10 * MIN;
/** The lease: longer than a run can take. */
export const AUDIT_LEASE_MS = 14 * MIN;
/** Tries before a request is given up as failed. */
export const AUDIT_MAX_ATTEMPTS = 4;

/** Needs S3 (the files bucket): on anything else the feature answers that it isn't available. */
export const auditsAvailable = (env: Env = process.env) => Boolean(env.FILES_BUCKET) && (env.FILE_STORE || '').toLowerCase() === 's3';

let s3Client: S3Client | null = null;
const s3 = (env: Env = process.env): S3Client => (s3Client ??= new S3Client({ region: env.AWS_REGION || 'us-east-2' }));

/** Every stored receipt file's size, by S3 key (one listing, 1,000 keys a call). */
export async function receiptFileSizes(env: Env = process.env, client: S3Sender = s3(env)): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  let token: string | undefined;
  do {
    const out = await client.send(new ListObjectsV2Command({ Bucket: env.FILES_BUCKET!, Prefix: PRIVATE_RECEIPT_KEY_PREFIX, ContinuationToken: token }));
    for (const o of out.Contents ?? []) if (o.Key) sizes.set(o.Key, Number(o.Size ?? 0));
    token = out.IsTruncated ? out.NextContinuationToken : undefined;
  } while (token);
  return sizes;
}

/** The index as an Excel file. */
export function indexWorkbook(rows: readonly Record<string, string | number>[]): Buffer {
  const sheet = XLSX.utils.json_to_sheet(rows.length ? [...rows] : [{ Note: 'No charges in this period.' }]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Receipts');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export type BuildDeps = {
  env?: Env;
  store?: Pick<FileStore, 'get'> | null;
  s3?: S3Sender;
  now?: () => Date;
  notify?: (record: audits.AuditRecord) => Promise<void>;
  log?: Pick<Console, 'log' | 'error'>;
};

/** This run's lease was taken over (or the request finished) while it worked. */
class LeaseLost extends Error {
  constructor() { super('lease lost'); this.name = 'LeaseLost'; }
}

export type BuildResult = { id: string; state: 'ready' | 'paused' | 'busy' | 'failed' | 'gone'; note: string };

/**
 * Writes the request's ZIPs that aren't written yet. Safe to call at any moment, from anywhere: it does nothing unless it
 * gets the lease, and a ZIP is only marked done once S3 has all of it.
 */
export async function buildAudit(id: string, { stopAfterMs = AUDIT_SLICE_MS }: { stopAfterMs?: number } = {}, deps: BuildDeps = {}): Promise<BuildResult> {
  const env = deps.env ?? process.env;
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? console;
  const started = now().getTime();
  const lease = await audits.claimAuditLease(id, now(), AUDIT_LEASE_MS);
  if (lease === null) return { id, state: 'busy', note: 'taken or finished' };
  const record = await audits.getAudit(id);
  const plan = await audits.auditPlan(id);
  if (!record || !plan) return { id, state: 'gone', note: 'not found' };
  const store = deps.store === undefined ? getFileStore() : deps.store;
  if (!store || !env.FILES_BUCKET) {
    await audits.failAudit(id, now(), 'File storage is not S3 on this server.', lease);
    return { id, state: 'failed', note: 'no S3' };
  }
  const client = deps.s3 ?? s3(env);
  const parts: AuditPartState[] = record.parts.map((p) => ({ ...p }));
  const choice = { from: record.from, to: record.to, bank: record.bank };
  const index = indexWorkbook(withBankTotals(rowsWithZipNames(plan.rows, choice, parts.length)));
  // The lease is pushed on while a ZIP is being written (a big one outlasts the lease), and a run that finds it was taken over stops
  // without touching anything (review 2026-12-12, R3).
  // The cadence is wall-clock time (the injected clock only stamps the rows).
  let renewedAt = Date.now();
  const stillMine = async (force = false) => {
    if (!force && Date.now() - renewedAt < AUDIT_LEASE_MS / 3) return;
    if (!(await audits.renewAudit(id, lease, now(), AUDIT_LEASE_MS))) throw new LeaseLost();
    renewedAt = Date.now();
  };
  try {
    for (const part of parts) {
      if (part.doneAt) continue;
      if (now().getTime() - started > stopAfterMs) {
        await audits.releaseAudit(id, now(), '', lease);
        return { id, state: 'paused', note: `stopped for time at ZIP ${part.n} of ${parts.length}` };
      }
      // Each run writes under its own key: a run that was slow and lost its lease can never overwrite the file the new holder
      // records. Only the run whose `partDone` is accepted makes its key the part's.
      const writeKey = part.key.endsWith('.zip') ? `${part.key.slice(0, -4)}.g${lease}.zip` : `${part.key}.g${lease}`;
      const sink = new S3MultipartSink(client, {
        bucket: env.FILES_BUCKET, key: writeKey, contentType: 'application/zip',
        contentDisposition: `attachment; filename="${part.name}"`
      });
      try {
        const zip = new ZipWriter((chunk) => sink.write(chunk), now);
        await zip.add(AUDIT_INDEX_NAME, index);
        const unread: string[] = [];
        for (const entry of plan.entries) {
          if (entry.part !== part.n) continue;
          await stillMine();
          const file = await store.get(entry.key);
          if (!file) { unread.push(entry.path); continue; }
          await zip.add(entry.path, file.body);
        }
        if (unread.length) {
          await zip.add('Files that could not be read.txt', Buffer.from(`These files are listed in the Excel but could not be read from storage when this ZIP was made:\r\n\r\n${unread.join('\r\n')}\r\n`, 'utf8'));
          log.error(`[receipt-audit] ${id}: ${unread.length} file(s) could not be read`);
        }
        const out = await zip.finish();
        await stillMine(true);
        await sink.finish();
        part.zipBytes = out.bytes;
        part.key = writeKey;
        part.doneAt = now().toISOString();
      } catch (err) {
        await sink.abort();
        throw err;
      }
      if (!(await audits.partDone(id, parts, now(), AUDIT_KEEP_HOURS * 3600_000, lease))) throw new LeaseLost();
    }
  } catch (err) {
    if (err instanceof LeaseLost) return { id, state: 'busy', note: 'the lease was taken over: this run stopped' };
    const message = String((err as Error)?.message || err).slice(0, 300);
    log.error(`[receipt-audit] ${id} failed:`, message);
    // The generation is this run's try number (claiming adds one).
    if (lease >= AUDIT_MAX_ATTEMPTS) {
      await audits.failAudit(id, now(), message, lease);
      return { id, state: 'failed', note: message };
    }
    await audits.releaseAudit(id, now(), message, lease);
    return { id, state: 'paused', note: `error, will try again: ${message}` };
  }
  const finished = await audits.getAudit(id);
  if (finished?.status === 'ready') {
    try { await (deps.notify ?? notifyReady)(finished); } catch (err) { log.error('[receipt-audit] notice failed:', (err as Error)?.message || err); }
  }
  return { id, state: 'ready', note: `${parts.length} ZIP${parts.length === 1 ? '' : 's'} written` };
}

/** Carries on with every request still waiting (the scheduled job, and Render's timer). */
export async function sweepAudits(now: Date = new Date(), deps: BuildDeps = {}): Promise<string> {
  if (!auditsAvailable(deps.env)) return 'off (needs FILE_STORE=s3)';
  const ids = await audits.auditsWaiting(now);
  const notes: string[] = [];
  for (const id of ids) notes.push(`${id.slice(-6)}: ${(await buildAudit(id, {}, deps)).note}`);
  return notes.length ? notes.join('; ') : 'none waiting';
}

let sweeping = false;
/** Render: carries on with any request left waiting (a lost hand-off, a restart), every two minutes. */
export function startReceiptAuditSweep() {
  if (!auditsAvailable()) return;
  const tick = async () => {
    if (sweeping) return;
    sweeping = true;
    try {
      const note = await sweepAudits();
      if (note !== 'none waiting') console.log(`[receipt-audit] ${note}`);
    } catch (err) {
      console.error('[receipt-audit] sweep failed:', (err as Error)?.message || err);
    } finally { sweeping = false; }
  };
  setTimeout(() => { void tick(); }, 30_000).unref();
  setInterval(() => { void tick(); }, 2 * MIN).unref();
}

/** Starts writing a request's ZIPs without waiting: the jobs function on Lambda, this server on Render. */
export function startAudit(id: string): void {
  void startBackground('receipt-audit-zips', { id }, () => buildAudit(id));
}

/** The ZIP's key for a request and part. */
export const auditPartKey = (id: string, name: string) => `${AUDIT_ZIP_PREFIX}${id}/${name}`;

/** The parts as they are saved before anything is written. */
export function partsFor(id: string, choice: { from: string; to: string; bank: '' | 'amex' | 'encore' }, parts: readonly { n: number; files: number; bytes: number }[]): AuditPartState[] {
  return parts.map((p) => {
    const name = auditZipName(choice, p.n, parts.length);
    return { n: p.n, files: p.files, bytes: p.bytes, name, key: auditPartKey(id, name), zipBytes: 0, doneAt: null };
  });
}

/** A short link to download one finished ZIP. */
export async function auditDownloadLink(key: string, { env = process.env, credentials, now = new Date() }: { env?: Env; credentials?: () => Promise<PresignCredentials>; now?: Date } = {}): Promise<string> {
  const creds = await (credentials ?? defaultCredentials)();
  return presignS3Url({ method: 'GET', bucket: env.FILES_BUCKET!, region: env.AWS_REGION || 'us-east-2', key, expiresIn: 300, credentials: creds, now });
}
async function defaultCredentials(): Promise<PresignCredentials> {
  return (await import('@aws-sdk/credential-provider-node')).defaultProvider()() as Promise<PresignCredentials>;
}

// ── Telling the person it's ready ───────────────────────────────────────────

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function readyWords(r: Pick<audits.AuditRecord, 'from' | 'to' | 'bank' | 'parts' | 'totalFiles' | 'totalBytes'>) {
  const bank = r.bank === 'amex' ? 'Amex' : r.bank === 'encore' ? 'Encore' : 'Amex and Encore';
  const period = `${usDate(r.from)} to ${usDate(r.to)}`;
  const zips = r.parts.length === 1 ? 'one ZIP' : `${r.parts.length} ZIPs`;
  const lines = auditSummaryLines({ receipts: 0, files: r.totalFiles, bytes: r.totalBytes, noFile: 0, parts: r.parts.length });
  return {
    push: { title: 'Receipts for audit are ready', body: `${bank}, ${period}: ${zips}. Download within ${AUDIT_KEEP_HOURS} hours.` },
    subject: `Receipts for audit are ready (${bank}, ${period})`,
    lines: [`${bank}, ${period}.`, `${r.totalFiles.toLocaleString('en-US')} files, about ${sizeText(r.totalBytes)}, in ${zips}.`, `Download them from Credit Card Receipts → ⋯ → Download receipts for audit within ${AUDIT_KEEP_HOURS} hours.`],
    sizeLine: lines.size
  };
}

async function notifyReady(r: audits.AuditRecord): Promise<void> {
  const words = readyWords(r);
  const person = (await staffData.findUsers({ _id: { $in: [r.requestedBy] } }, { select: '_id email' }))[0] as { email?: string } | undefined;
  const to = String(person?.email ?? '').trim();
  const link = siteBase() ? `${siteBase()}${RECEIPTS_PATH}` : '';
  if (to) {
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#1f1d1a">
${words.lines.map((l) => `<p style="margin:0 0 12px 0">${esc(l)}</p>`).join('\n')}
${link ? `<p style="margin:16px 0 0 0"><a href="${esc(link)}" style="color:#1f1d1a;font-weight:bold">Open Credit Card Receipts</a></p>` : ''}
</div>`;
    const res = await realSendEmail({ to, subject: words.subject, html, defaultSenderName: SENDER_NAME });
    if (res?.success === false) console.error(`[receipt-audit] email to ${to} failed: ${res.error ?? ''}`);
  }
  await sendPushToUsers([r.requestedBy], { ...words.push, path: RECEIPTS_PATH });
}
