/**
 * Comparing reading models on receipts people already saved (scripts/receipt-scan-saved.ts, 2026-12-21): which saved
 * receipts make a fair test, whether a reading agrees with what the person saved, and how long the readings took.
 * The saved receipt was checked by its cardholder (and usually approved), so it is the answer the reading should match.
 */
import type { ReceiptScan } from './receiptScan.ts';

export type SavedReceipt = { id: string; merchant: string; date: string; cents: number; file: string };

/**
 * The saved receipts to test with, newest first: one file each (several files are read together and are a different test),
 * a total, a merchant and a day, not voided, and past the person's own check (waiting or approved).
 */
export function testableReceipts(rows: readonly Record<string, unknown>[], n: number): SavedReceipt[] {
  const out: SavedReceipt[] = [];
  for (const r of rows) {
    if (out.length >= n) break;
    const more = Array.isArray(r.moreReceipts) ? r.moreReceipts : [];
    const cents = Number(r.cents);
    if (r.voidedAt || more.length || !['waiting', 'approved'].includes(String(r.status))) continue;
    if (typeof r.receiptUrl !== 'string' || !r.receiptUrl || !(cents > 0) || !r.merchant || !r.date) continue;
    out.push({ id: String(r.id ?? r._id ?? ''), merchant: String(r.merchant), date: String(r.date), cents, file: r.receiptUrl });
  }
  return out;
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Does the reading agree with what was saved: the exact total, the exact day, and the merchant (one name holds the other). */
export function agreesWith(saved: SavedReceipt, read: ReceiptScan): { total: boolean; date: boolean; merchant: boolean } {
  const a = words(saved.merchant), b = words(read.merchant || '');
  return {
    total: read.totalCents === saved.cents,
    date: read.date === saved.date,
    merchant: Boolean(a && b && (a.includes(b) || b.includes(a)))
  };
}

/** Typical (median), slowest and average of the readings' times, in ms; zeros when there were none. */
export function timesOf(ms: readonly number[]): { median: number; slowest: number; average: number } {
  if (!ms.length) return { median: 0, slowest: 0, average: 0 };
  const sorted = [...ms].sort((x, y) => x - y);
  const mid = sorted.length >> 1;
  return {
    median: sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2),
    slowest: sorted[sorted.length - 1]!,
    average: Math.round(sorted.reduce((s, x) => s + x, 0) / sorted.length)
  };
}

/**
 * Without the database (--files-only): the reference model's reading stands in for what was saved, so the other models
 * are compared with it. Null when the reference read no total, merchant or day (that receipt can't be compared).
 */
export function referenceFrom(read: ReceiptScan, file: string): SavedReceipt | null {
  if (!read.isReceipt || !read.totalCents || !read.merchant || !read.date) return null;
  return { id: file, merchant: read.merchant, date: read.date, cents: read.totalCents, file };
}

/** The newest stored receipt files (photos and PDFs), newest first, up to n. */
export function newestReceiptFiles(objects: readonly { Key?: string; LastModified?: Date }[], n: number): string[] {
  return objects
    .filter((o): o is { Key: string; LastModified?: Date } => typeof o.Key === 'string' && /\.(jpe?g|png|webp|pdf)$|\/img_[^/.]+$/i.test(o.Key))
    .sort((a, b) => (b.LastModified?.getTime() ?? 0) - (a.LastModified?.getTime() ?? 0))
    .slice(0, n)
    .map((o) => o.Key);
}
