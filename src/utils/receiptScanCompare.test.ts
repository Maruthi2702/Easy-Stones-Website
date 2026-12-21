import { describe, it, expect } from 'vitest';
import { agreesWith, newestReceiptFiles, referenceFrom, testableReceipts, timesOf } from './receiptScanCompare.ts';
import type { ReceiptScan } from './receiptScan.ts';

const row = (over: Record<string, unknown> = {}) => ({ id: 'e1', merchant: 'Chevron', date: '2026-12-01', cents: 6497, receiptUrl: '/api/card-receipts/files/a.jpg', moreReceipts: [], status: 'approved', voidedAt: null, ...over });
const read = (over: Partial<ReceiptScan> = {}): ReceiptScan => ({ isReceipt: true, date: '2026-12-01', merchant: 'Chevron', totalCents: 6497, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: '', ...over });

describe('testableReceipts', () => {
  it('keeps saved, checked receipts with one file, a total, a merchant and a day, newest first, up to n', () => {
    const rows = [row({ id: 'a' }), row({ id: 'b', status: 'waiting' }), row({ id: 'c' })];
    expect(testableReceipts(rows, 2).map((r) => r.id)).toEqual(['a', 'b']);
    expect(testableReceipts(rows, 5)[0]).toEqual({ id: 'a', merchant: 'Chevron', date: '2026-12-01', cents: 6497, file: '/api/card-receipts/files/a.jpg' });
    expect(testableReceipts([row({ id: undefined, _id: 'm1' })], 1)[0]!.id).toBe('m1');
  });

  it('leaves out voided, unfinished, several-file and incomplete receipts', () => {
    const rows = [
      row({ voidedAt: '2026-12-02' }), row({ status: 'draft' }), row({ status: 'returned' }), row({ moreReceipts: [{ url: 'x' }] }),
      row({ receiptUrl: '' }), row({ receiptUrl: null }), row({ cents: 0 }), row({ cents: null }), row({ merchant: '' }), row({ date: '' })
    ];
    expect(testableReceipts(rows, 10)).toEqual([]);
    expect(testableReceipts([row({ moreReceipts: undefined })], 1)).toHaveLength(1);
  });
});

describe('agreesWith', () => {
  const saved = testableReceipts([row({ merchant: 'Home Depot #4512' })], 1)[0]!;
  it('needs the exact total and day, and one merchant name inside the other', () => {
    expect(agreesWith(saved, read({ merchant: 'The Home Depot' }))).toEqual({ total: true, date: true, merchant: false });
    expect(agreesWith(saved, read({ merchant: 'home depot' }))).toEqual({ total: true, date: true, merchant: true });
    expect(agreesWith(saved, read({ totalCents: 6498, date: '2026-12-02', merchant: '' }))).toEqual({ total: false, date: false, merchant: false });
    expect(agreesWith(saved, read({ totalCents: null }))).toMatchObject({ total: false });
  });
});

describe('timesOf', () => {
  it('median, slowest and average', () => {
    expect(timesOf([3000, 1000, 2000])).toEqual({ median: 2000, slowest: 3000, average: 2000 });
    expect(timesOf([1000, 4000])).toEqual({ median: 2500, slowest: 4000, average: 2500 });
    expect(timesOf([])).toEqual({ median: 0, slowest: 0, average: 0 });
  });
});

describe('without the database (--files-only)', () => {
  it('the reference reading stands in for what was saved, when it read a total, merchant and day', () => {
    expect(referenceFrom(read(), 'k1')).toEqual({ id: 'k1', merchant: 'Chevron', date: '2026-12-01', cents: 6497, file: 'k1' });
    for (const bad of [read({ isReceipt: false }), read({ totalCents: null }), read({ merchant: '' }), read({ date: '' })]) expect(referenceFrom(bad, 'k')).toBeNull();
  });

  it('picks the newest receipt files, photos and PDFs only', () => {
    const at = (d: string) => new Date(d);
    const keys = newestReceiptFiles([
      { Key: 'private/CardReceipts/img_1_aa', LastModified: at('2026-12-01') },
      { Key: 'private/CardReceipts/pdf_2_bb.pdf', LastModified: at('2026-12-03') },
      { Key: 'private/CardReceipts/notes.txt', LastModified: at('2026-12-04') },
      { Key: 'private/CardReceipts/old.jpg', LastModified: at('2026-11-01') },
      { LastModified: at('2026-12-05') }
    ], 2);
    expect(keys).toEqual(['private/CardReceipts/pdf_2_bb.pdf', 'private/CardReceipts/img_1_aa']);
  });
});
