/**
 * Read while it uploads (2026-12-21). A receipt used to be stored first and read only once storing finished, by its
 * address, on a second server function that fetched the file back. Now the phone sends the photo it has just shrunk to
 * the reader at the same moment as it stores it, so the wait is the longer of the two instead of both one after the other.
 *
 * The early reading is only a head start. When it fails for a reason a second try could fix (an older server that doesn't
 * take `data` yet, the network), the stored file is read by its address as before. A reading that is off (503), over the
 * person's limit (429), or that the reader couldn't do (422, 502) is not tried again.
 */
import { canReadFromPhone, type ReceiptScan } from '../../utils/receiptScan';

export type ScanAnswer = { scan: ReceiptScan };

/** Starts reading the file from its bytes now; null when it can't be (no reader, too big, not a photo or PDF). */
export function startEarlyRead(scan: ((what: { data: string }) => Promise<ScanAnswer>) | undefined, data: string): Promise<ScanAnswer> | null {
  if (!scan || !canReadFromPhone(data)) return null;
  const reading = scan({ data });
  reading.catch(() => {}); // awaited later (readingOf); never an unhandled rejection while the upload runs
  return reading;
}

/** Failures the stored file's reading would only repeat. */
const FINAL = new Set([422, 429, 502, 503]);

/** The early reading's answer, or the stored file's reading when the early one failed in a way a second try could fix. */
export async function readingOf(early: Promise<ScanAnswer> | null, readStored: () => Promise<ScanAnswer>): Promise<ScanAnswer> {
  if (!early) return readStored();
  try {
    return await early;
  } catch (err) {
    if (FINAL.has(Number((err as { status?: number })?.status))) throw err;
    return readStored();
  }
}

/** The Add receipt steps that wake the reader (cardReceiptsApi's warmReader): a photo is about to be picked or taken. */
const WAKES_READER = new Set(['choose', 'camera', 'several', 'add', 'attach', 'attach-camera']);
export const wakesReader = (open: { kind: string; files?: readonly File[] } | null): boolean =>
  Boolean(open && (WAKES_READER.has(open.kind) || (open.kind === 'edit' && open.files?.length)));
