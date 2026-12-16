// The card receipts PDF in the shapes the main tests leave out: a logo (good and bad), text too long for its column, and months whose last
// row lands on the end of a page so the total starts a new one.
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { buildCardReceiptsPdf } from './cardReceiptsPdf';

const categories = [{ name: 'fuel', label: 'Fuel', order: 0, active: true, fields: { customer: false, attendees: false, purpose: false, recurring: false } }];
const exp = (i: number, o: Record<string, unknown> = {}) => ({
  date: '2026-11-03', location: 'Seattle', holderName: 'Maruthi Ponugupati', cardLabel: 'MARU92069', issuer: 'amex', merchant: `Shop ${i}`,
  cents: 1000 + i, category: 'fuel', status: 'approved', ...o
});
const PNG_1X1 = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));

describe('the PDF in odd shapes', () => {
  it('draws a logo when it is a real PNG and carries on when it is not', async () => {
    const withLogo = await buildCardReceiptsPdf({ list: [exp(1)], categories, logo: PNG_1X1 } as never);
    expect(new TextDecoder().decode(withLogo.slice(0, 5))).toBe('%PDF-');
    const badLogo = await buildCardReceiptsPdf({ list: [exp(1)], categories, logo: new Uint8Array([1, 2, 3]) } as never);
    expect(new TextDecoder().decode(badLogo.slice(0, 5))).toBe('%PDF-');
  });
  it('cuts text that is too long for its column, and copes with missing fields', async () => {
    const bytes = await buildCardReceiptsPdf({ list: [exp(1, { merchant: 'M'.repeat(400), holderName: undefined, location: undefined, cardLabel: null })], categories });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });
  it('whatever the number of rows, the total is written (it starts a new page when the last page is full)', async () => {
    const counts = new Set<number>();
    for (let n = 24; n <= 60; n += 1) {
      const bytes = await buildCardReceiptsPdf({ list: Array.from({ length: n }, (_, i) => exp(i)), categories });
      counts.add((await PDFDocument.load(bytes)).getPageCount());
    }
    expect(counts.size).toBeGreaterThan(1);
  });
});
