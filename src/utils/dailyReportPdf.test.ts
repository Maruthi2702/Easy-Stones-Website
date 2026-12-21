// The Daily Report PDFs build and open (their colours are made on first use: src/utils/pdfColour.ts).
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { buildDayPdf, buildMonthPdf, dayPdfFileName } from './dailyReportPdf.ts';

const pages = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPageCount();

describe('Daily Report PDFs', () => {
  it('a submitted day with every section builds one page', async () => {
    const bytes = await buildDayPdf({
      date: '2026-12-18', location: 'Seattle', status: 'submitted', submittedBy: 'Krish', submittedAt: '2026-12-18T23:00:00Z',
      visitors: { homeowners: 3, fabricators: 2, designers: 1 }, deliveries: { assigned: 4, capacity: 12 }, pickups: { assigned: 1, capacity: 3 },
      returns: 1, returnsSlabs: 2, sinks: 3, notes: 'Busy day',
      transfers: [{ direction: 'out', slabs: 5, from: 'Seattle', to: 'Kent', transferNumber: 'T-1' }, { direction: 'in', slabs: 2, from: 'Kent', to: 'Seattle', transferNumber: 'T-2' }] as never,
      payments: { ach: { count: 1, amount: 100 }, cash: { count: 0, amount: 0 } } as never
    });
    expect(await pages(bytes)).toBe(1);
    expect(dayPdfFileName({ date: '2026-12-18', location: 'Seattle' })).toMatch(/2026-12-18/);
  });

  it('a draft day with nothing filled in still builds', async () => {
    expect(await pages(await buildDayPdf({ date: '2026-12-19', location: 'Kent', status: 'draft' }))).toBe(1);
  });

  it('a month, with a grand total and a muted row, builds', async () => {
    const row = (date: string, location: string, status = 'submitted') => ({
      date, location, status, visitors: 4, deliveries: 2, pickups: 1, transferCount: 1, transferSlabs: 3, transferCountIn: 0, transferSlabsIn: 0,
      containerCount: 0, containerSlabs: 0, payments: 1200, submittedBy: 'Krish'
    });
    const bytes = await buildMonthPdf({ month: '2026-12', scopeLabel: 'All locations', rows: [row('2026-12-01', 'Seattle'), row('2026-12-01', 'Kent', 'draft'), row('2026-12-02', 'Seattle')] });
    expect(await pages(bytes)).toBeGreaterThanOrEqual(1);
  });
});
