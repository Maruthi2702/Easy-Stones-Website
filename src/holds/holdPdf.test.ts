// The hold letter PDF builds and opens (its colours are made on first use: src/utils/pdfColour.ts).
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { buildHoldPdf, holdPdfFileName } from './holdPdf.ts';
import { expiryMoments } from './holdRules.ts';

const line = (serial: string) => ({
  slabKey: serial, serial, barcode: `ES${serial.replace(/\D/g, '')}`, product: 'Taj Mahal 3CM', bundle: '007766AG/14744', slabNumber: '14',
  block: '004143', bin: 'A-12', location: 'Seattle', dimensions: '119" x 78"', sfHundredths: 6446, priceCentsPerSf: 2450, note: ''
});
const hold = {
  _id: 'h1', number: 25, status: 'active', state: 'active', branch: 'Seattle', expiresOn: '2026-10-16', ...expiryMoments('2026-10-16', 'Seattle'),
  createdAt: '2026-10-09T16:00:00Z', createdBy: { name: 'Krish' }, job: 'Miller kitchen',
  customer: { name: 'Granite and Marble Specialties', address: '18640 68th Ave S\nKent, WA 98032', contact: 'Kurt Karimov', phone: '425-282-6323', email: 'k@example.com' },
  lines: [line('14744-29'), line('14744-30')]
};

describe('hold letter PDF', () => {
  it('builds with prices, and with every hide option', async () => {
    const now = new Date('2026-10-10T15:37:00Z');
    const letterhead = { addressLine: '6012 S 196th St, Kent, WA 98032', contactLine: '' };
    for (const hide of [{}, { inventory: true, unitPrice: true, pricing: true, totals: true }]) {
      const bytes = await buildHoldPdf(hold, { hide, letterhead, now });
      expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThanOrEqual(1);
    }
    expect(holdPdfFileName(hold)).toBe('hold-25.pdf');
  });
});
