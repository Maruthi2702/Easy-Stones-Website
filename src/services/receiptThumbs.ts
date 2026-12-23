/**
 * A receipt photo's small picture, made once and kept (speed plan, phase 4). The list asks for it at `?w=240`; before this each
 * request shrank the 2000px photo again. Everything here is best-effort: a picture that can't be made or kept is simply not there,
 * and `GET /files/:name` then does what it did before (shrinks the original, or sends it whole). Nothing here can fail a save.
 *
 * Kept at `private/CardReceiptThumbs/<width>/<name>` (`thumbKeyOf`), with the original's `uploader` so the route's "not on an expense
 * yet: only its uploader" check reads the same answer from either file. Never listed by the audit or the archive (other prefix).
 */
import type { FileStore, ReadFile } from './fileStore.ts';
import { PRIVATE_RECEIPT_THUMB_PREFIX, isPrivateReceiptName } from '../utils/cardReceipts.ts';
import { THUMB_WIDTH } from '../utils/receiptFile.ts';

const SHRINKABLE = /^image\/(jpeg|png|webp)$/;

/** The S3 key of a receipt file's small picture. */
export const thumbKeyOf = (name: string, width: number = THUMB_WIDTH): string => `${PRIVATE_RECEIPT_THUMB_PREFIX}${width}/${name}`;

/** Whether this file can have a stored small picture (a private receipt photo, not a PDF). */
export const canHaveThumb = (name: string, contentType: string): boolean => isPrivateReceiptName(name) && SHRINKABLE.test(contentType);

/** The small JPEG of a photo (turned upright, never enlarged), or null when it can't be made. The one recipe, used live and when stored. */
export async function shrink(body: Buffer | Uint8Array, width: number = THUMB_WIDTH): Promise<Buffer | null> {
  try {
    const sharp = (await import('sharp')).default;
    return await sharp(body).rotate().resize({ width, withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer();
  } catch (error) {
    console.warn('[card-receipts] thumbnail not made:', (error as Error).message);
    return null;
  }
}

/** The stored small picture, or null (none yet, another store, a read error). */
export async function readThumb(store: FileStore, name: string, width: number = THUMB_WIDTH): Promise<ReadFile | null> {
  try { return await store.get(thumbKeyOf(name, width)); } catch { return null; }
}

/** Makes and keeps the small picture of a stored original. Never throws; answers whether one is now stored. */
export async function saveThumb(store: FileStore, name: string, original: ReadFile, width: number = THUMB_WIDTH): Promise<boolean> {
  try {
    if (typeof store.put !== 'function' || !canHaveThumb(name, original.contentType)) return false;
    const small = await shrink(original.body, width);
    if (!small) return false;
    await store.put(small, { key: thumbKeyOf(name, width), kind: 'image', metadata: { uploader: original.metadata.uploader || 'unknown' } });
    return true;
  } catch (error) {
    console.warn('[card-receipts] thumbnail not kept:', (error as Error).message);
    return false;
  }
}
