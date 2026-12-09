/**
 * Copies receipts saved before 2026-11-20 from their public links into private storage (S3, `private/CardReceipts/`) and puts
 * the app's own address on the expense, the way every receipt has been saved since. Run by `scripts/card-receipts-private.ts`;
 * the database side (plan, swap, undo, which public files may go) is `src/db/cardReceipts/privateFiles.ts`.
 *
 * A file on this deployment's CDN is read straight from the bucket; a Cloudinary one over HTTPS. A file kept on the server's
 * disk, or a link this app didn't store, is never fetched: it is listed so a person can look at it. Each copy keeps who the
 * receipt belongs to (`uploader`, the cardholder) and its fingerprint (`sha256`) as the private upload does, and is a
 * photo or PDF the receipt route can serve (anything else is listed, not copied). The public file is not touched here.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { FileStore } from './fileStore.ts';
import { sniffContentType } from '../utils/fileStoreRules.ts';
import { PRIVATE_RECEIPT_KEY_PREFIX, privateReceiptUrlOfKey } from '../utils/cardReceipts.ts';
import { filesCdnBases } from '../utils/fileUrls.ts';
import { swapToPrivate, type MoveItem, type MovePlan, type PublicFile } from '../db/cardReceipts/privateFiles.ts';
import type { Db } from '../db/copy/plan.ts';

export type Fetched = { ok: boolean; status: number; body: Buffer };
export type CopyDeps = {
  store: FileStore;
  /** HTTPS GET of a Cloudinary file; the default is fetch with a 30 s limit. */
  fetchBytes?: (url: string) => Promise<Fetched>;
  bases?: string[];
  now?: () => number;
  /** Bigger than any receipt the app has ever taken (photos are shrunk, PDFs are capped at 20 MB). */
  maxBytes?: number;
};
export type CopyProblem = { expenseId: string; url: string; problem: string };
export type CopyResult = { moved: number; changed: number; copied: number; problems: CopyProblem[] };

const SERVABLE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']);
const MAX_BYTES = 30 * 1024 * 1024;

const defaultFetch = async (url: string): Promise<Fetched> => {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000), redirect: 'error' });
  return { ok: res.ok, status: res.status, body: Buffer.from(await res.arrayBuffer()) };
};

/** The S3 key behind a CDN link (no query, each part decoded), or '' when it isn't one of this deployment's. */
export function cdnKeyOf(url: string, bases: string[] = filesCdnBases()): string {
  const base = bases.find((b) => url.startsWith(`${b}/`));
  if (!base) return '';
  try { return url.slice(base.length + 1).split(/[?#]/)[0]!.split('/').map(decodeURIComponent).join('/'); } catch { return ''; }
}

/** The public file's bytes, or why it can't be read. */
export async function readPublicFile(file: PublicFile, deps: CopyDeps): Promise<{ body: Buffer } | { problem: string }> {
  if (file.kind === 'disk') return { problem: 'kept on the server’s disk, not in file storage' };
  if (file.kind === 'other') return { problem: 'not a file this app stored' };
  if (file.kind === 'cdn') {
    const key = cdnKeyOf(file.url, deps.bases);
    const got = key ? await deps.store.get(key) : null;
    return got ? { body: got.body } : { problem: 'not found in file storage' };
  }
  if (!/^https:\/\//.test(file.url)) return { problem: 'not an https link' };
  try {
    const res = await (deps.fetchBytes ?? defaultFetch)(file.url);
    return res.ok ? { body: res.body } : { problem: `Cloudinary answered ${res.status}` };
  } catch (error) {
    return { problem: `could not be fetched (${(error as Error).message})` };
  }
}

/** Saves one file privately for the expense's cardholder; answers its app address and key. */
export async function copyToPrivate(file: PublicFile, item: MoveItem, deps: CopyDeps): Promise<{ url: string; key: string } | { problem: string }> {
  const read = await readPublicFile(file, deps);
  if ('problem' in read) return read;
  const { body } = read;
  if (!body.length) return { problem: 'the file is empty' };
  if (body.length > (deps.maxBytes ?? MAX_BYTES)) return { problem: `too big (${Math.round(body.length / 1048576)} MB)` };
  const sniffed = sniffContentType(body);
  if (!SERVABLE.has(sniffed.contentType)) return { problem: `not a photo or PDF the receipt page can show (${sniffed.contentType || 'unknown type'})` };
  const pdf = sniffed.contentType === 'application/pdf';
  const key = `${PRIVATE_RECEIPT_KEY_PREFIX}${pdf ? 'pdf' : 'img'}_${(deps.now ?? Date.now)()}_${randomBytes(12).toString('hex')}${sniffed.ext}`;
  const url = privateReceiptUrlOfKey(key);
  if (!url) return { problem: 'could not name the private copy' };
  const sha256 = /^[0-9a-f]{64}$/.test(file.hash) ? file.hash : createHash('sha256').update(body).digest('hex');
  await deps.store.put(body, { key, kind: pdf ? 'raw' : 'image', metadata: { uploader: item.userId || 'unknown', sha256 } });
  return { url, key };
}

/**
 * Copies every public file in the plan and swaps each expense over, one expense at a time. A link two receipts share is copied
 * once. When an expense changed after the plan was read, its swap is skipped and the copies made only for it are removed.
 */
export async function runPrivateCopy(db: Db, plan: MovePlan, deps: CopyDeps, runId: string, onProgress?: (done: number, total: number) => void): Promise<CopyResult> {
  if (deps.store.backend !== 's3') throw new Error('Private receipts need the S3 file store (FILE_STORE=s3).');
  const made = new Map<string, string>(); // public link → private address, across the run
  const result: CopyResult = { moved: 0, changed: 0, copied: 0, problems: [] };
  let done = 0;
  for (const item of plan.items) {
    const copies: Record<string, string> = {};
    const fresh: string[] = [];
    for (const file of item.files) {
      const known = made.get(file.url);
      if (known) { copies[file.url] = known; continue; }
      try {
        const out = await copyToPrivate(file, item, deps);
        if ('problem' in out) { result.problems.push({ expenseId: item.expenseId, url: file.url, problem: out.problem }); continue; }
        copies[file.url] = out.url;
        made.set(file.url, out.url);
        fresh.push(out.key);
        result.copied += 1;
      } catch (error) {
        result.problems.push({ expenseId: item.expenseId, url: file.url, problem: `copy failed (${(error as Error).message})` });
      }
    }
    const swap = await swapToPrivate(db, item, copies, runId);
    if (swap === 'moved') result.moved += 1;
    if (swap === 'changed') {
      result.changed += 1;
      for (const key of fresh) await deps.store.remove(`s3:${key}`);
      for (const [from, to] of made) if (fresh.some((k) => privateReceiptUrlOfKey(k) === to)) made.delete(from);
      result.copied -= fresh.length;
    }
    done += 1;
    onProgress?.(done, plan.items.length);
  }
  return result;
}
