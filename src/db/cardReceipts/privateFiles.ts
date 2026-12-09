/**
 * Moving receipts saved before 2026-11-20 from public links to private storage (the receipts saved since are private already:
 * S3 under `private/CardReceipts/`, opened only through GET /api/card-receipts/files/:name, to people who may see the receipt).
 *
 * This file is the database side, Postgres only: which receipts still hold a public link (`planPrivateMove`), swapping an
 * expense's links for its private copies (`swapToPrivate`), putting them back (`undoPrivateMove`) and which public files are
 * then safe to delete (`publicFilesToDelete`). Copying the bytes is `src/services/receiptPrivateCopy.ts`; the script is
 * `scripts/card-receipts-private.ts`.
 *
 * Each swapped expense keeps its old and new links in `cloudinary_to_s3_backups` (collection `card_expenses`, one run id per
 * copy run), the table the 2026-11-08 file move used for the same job, so an undo writes them back exactly. A swap never moves
 * `updatedAt`, writes no history line (the receipt itself doesn't change, only where its file is kept) and is skipped when the
 * expense's links changed since the plan was read.
 */
import { randomBytes } from 'node:crypto';
import { and, eq, or, sql } from 'drizzle-orm';
import { cardExpenses } from '../schema/cardsSuppliers.ts';
import { cloudinaryToS3Backups as backups } from '../schema/misc.ts';
import { privateReceiptNameOf } from '../../utils/cardReceipts.ts';
import { isCloudinaryUrl, isFilesCdnUrl } from '../../utils/fileUrls.ts';
import type { Db } from '../copy/plan.ts';

export const PRIVATE_MOVE_COLLECTION = 'card_expenses';

/** Where a public receipt file lives: this deployment's CDN (S3), Cloudinary, the server's disk, or a link we didn't store. */
export type PublicKind = 'cdn' | 'cloudinary' | 'disk' | 'other';
export type MoreFile = { url: string; hash?: string };
export type Links = { receiptUrl: string; moreReceipts: MoreFile[] };
/** One public file on an expense: its first file (`slot: 'receipt'`) or one of the extras (`slot` = its place in the list). */
export type PublicFile = { url: string; slot: 'receipt' | number; kind: PublicKind; hash: string };
export type MoveItem = {
  expenseId: string; userId: string; holderName: string; merchant: string; cents: number; day: string; voided: boolean;
  /** The links as read, so a swap can tell the expense changed meanwhile. */
  links: Links;
  files: PublicFile[];
};
export type MovePlan = { items: MoveItem[]; withFiles: number; privateOnly: number; counts: Record<PublicKind, number> };

/** Which kind of public file a link is; null when it is already private (or empty). */
export function publicKindOf(url: string, bases?: string[]): PublicKind | null {
  if (!url || privateReceiptNameOf(url)) return null;
  if (url.startsWith('/uploads/')) return 'disk';
  if (isCloudinaryUrl(url)) return 'cloudinary';
  if (isFilesCdnUrl(url, bases)) return 'cdn';
  return 'other';
}

const moreOf = (value: unknown): MoreFile[] =>
  Array.isArray(value) ? value.filter((f): f is MoreFile => Boolean(f) && typeof (f as MoreFile).url === 'string') : [];

/** Every expense with a file, and the public ones among them. Reads only. */
export async function planPrivateMove(db: Db, bases?: string[]): Promise<MovePlan> {
  const rows = await db.select({
    id: cardExpenses.id, userId: cardExpenses.userId, holderName: cardExpenses.holderName, merchant: cardExpenses.merchant, cents: cardExpenses.cents,
    day: cardExpenses.day, voidedAt: cardExpenses.voidedAt, receiptUrl: cardExpenses.receiptUrl, receiptHash: cardExpenses.receiptHash, moreReceipts: cardExpenses.moreReceipts
  }).from(cardExpenses).where(or(sql`${cardExpenses.receiptUrl} <> ''`, sql`${cardExpenses.moreReceipts} <> '[]'::jsonb`));

  const counts: Record<PublicKind, number> = { cdn: 0, cloudinary: 0, disk: 0, other: 0 };
  const items: MoveItem[] = [];
  for (const r of rows) {
    const more = moreOf(r.moreReceipts);
    const files: PublicFile[] = [];
    const first = publicKindOf(r.receiptUrl, bases);
    if (first) files.push({ url: r.receiptUrl, slot: 'receipt', kind: first, hash: r.receiptHash ?? '' });
    more.forEach((f, i) => {
      const kind = publicKindOf(f.url, bases);
      if (kind) files.push({ url: f.url, slot: i, kind, hash: typeof f.hash === 'string' ? f.hash : '' });
    });
    for (const f of files) counts[f.kind] += 1;
    if (!files.length) continue;
    items.push({
      expenseId: r.id, userId: r.userId ?? '', holderName: r.holderName ?? '', merchant: r.merchant ?? '', cents: Number(r.cents), day: r.day ?? '',
      voided: Boolean(r.voidedAt), links: { receiptUrl: r.receiptUrl, moreReceipts: more }, files
    });
  }
  items.sort((a, b) => a.day.localeCompare(b.day) || a.expenseId.localeCompare(b.expenseId));
  return { items, withFiles: rows.length, privateOnly: rows.length - items.length, counts };
}

const sameLinks = (a: Links, b: { receiptUrl: string; moreReceipts: unknown }) =>
  a.receiptUrl === b.receiptUrl && JSON.stringify(a.moreReceipts) === JSON.stringify(moreOf(b.moreReceipts));

/** The links with each copied file's private address in place of its public one (anything not copied stays as it was). */
export function swappedLinks(links: Links, copies: Record<string, string>): Links {
  return {
    receiptUrl: copies[links.receiptUrl] ?? links.receiptUrl,
    moreReceipts: links.moreReceipts.map((f) => (copies[f.url] ? { ...f, url: copies[f.url]! } : f))
  };
}

/**
 * Puts the private copies on the expense in one transaction under its row lock, with the backup line. 'changed' (nothing
 * written) when its links are no longer what the plan read, 'nothing' when no file of it was copied.
 */
export async function swapToPrivate(db: Db, item: MoveItem, copies: Record<string, string>, runId: string, at = new Date()): Promise<'moved' | 'changed' | 'nothing'> {
  const after = swappedLinks(item.links, copies);
  if (sameLinks(after, item.links)) return 'nothing';
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const [now] = await t.select({ receiptUrl: cardExpenses.receiptUrl, moreReceipts: cardExpenses.moreReceipts }).from(cardExpenses)
      .where(eq(cardExpenses.id, item.expenseId)).for('update');
    if (!now || !sameLinks(item.links, now)) return 'changed';
    await t.insert(backups).values({
      id: randomBytes(12).toString('hex'), runId, collection: PRIVATE_MOVE_COLLECTION, docId: item.expenseId, at,
      fields: { before: item.links, after }
    });
    await t.update(cardExpenses).set({ receiptUrl: after.receiptUrl, moreReceipts: after.moreReceipts }).where(eq(cardExpenses.id, item.expenseId));
    return 'moved';
  });
}

type Backup = { docId: string; fields: { before: Links; after: Links } };
const runBackups = async (db: Db, runId: string): Promise<Backup[]> =>
  (await db.select({ docId: backups.docId, fields: backups.fields }).from(backups)
    .where(and(eq(backups.runId, runId), eq(backups.collection, PRIVATE_MOVE_COLLECTION)))) as Backup[];

/** Puts a run's public links back on every expense still holding what the run wrote; one changed since is left as it is. */
export async function undoPrivateMove(db: Db, runId: string): Promise<{ restored: number; changed: number; found: number }> {
  const list = await runBackups(db, runId);
  let restored = 0;
  for (const b of list) {
    const done = await db.transaction(async (tx) => {
      const t = tx as unknown as Db;
      const [now] = await t.select({ receiptUrl: cardExpenses.receiptUrl, moreReceipts: cardExpenses.moreReceipts }).from(cardExpenses)
        .where(eq(cardExpenses.id, b.docId)).for('update');
      if (!now || !sameLinks(b.fields.after, now)) return false;
      await t.update(cardExpenses).set({ receiptUrl: b.fields.before.receiptUrl, moreReceipts: b.fields.before.moreReceipts }).where(eq(cardExpenses.id, b.docId));
      return true;
    });
    if (done) restored += 1;
  }
  return { restored, changed: list.length - restored, found: list.length };
}

const linksOf = (l: Links) => [l.receiptUrl, ...l.moreReceipts.map((f) => f.url)].filter(Boolean);

/**
 * The public files a run replaced that may now be deleted: the expense still holds the run's private copy, and no expense
 * (that one included) holds the public link any more. An undo after this has nothing to put back, so it is a separate step.
 */
export async function publicFilesToDelete(db: Db, runId: string): Promise<{ urls: string[]; kept: number }> {
  const urls = new Set<string>();
  let kept = 0;
  for (const b of await runBackups(db, runId)) {
    const [now] = await db.select({ receiptUrl: cardExpenses.receiptUrl, moreReceipts: cardExpenses.moreReceipts }).from(cardExpenses).where(eq(cardExpenses.id, b.docId));
    if (!now || !sameLinks(b.fields.after, now)) { kept += 1; continue; }
    const after = new Set(linksOf(b.fields.after));
    for (const url of linksOf(b.fields.before)) if (!after.has(url)) urls.add(url);
  }
  const free: string[] = [];
  for (const url of urls) {
    const [held] = await db.select({ id: cardExpenses.id }).from(cardExpenses)
      .where(or(eq(cardExpenses.receiptUrl, url), sql`${cardExpenses.moreReceipts} @> ${JSON.stringify([{ url }])}::jsonb`)).limit(1);
    if (!held) free.push(url);
  }
  return { urls: free.sort(), kept };
}
