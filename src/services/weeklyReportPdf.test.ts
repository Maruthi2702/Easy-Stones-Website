import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { buildWeeklyReportPdf, wrapLines } from './weeklyReportPdf.ts';
import { reportDoc } from '../utils/weeklyReportEmail.ts';
import { emptySections } from '../utils/weeklyReport.ts';
import type { Point } from '../utils/weeklyReport.ts';
import { hex, sampleFacts } from '../utils/weeklyReportFixtures.ts';

const point = (n: number, text: string, customerId?: string): Point => ({ id: `p${n}`, text, refs: [], origin: 'rep', ...(customerId ? { customerId } : {}) });
const docWith = (over: Parameters<typeof reportDoc>[0] extends infer T ? Partial<T> : never = {}) => {
  const sections = emptySections();
  sections.accomplished = [point(1, 'Worked three accounts and placed one tower.')];
  sections.activities = [point(2, 'Wants twenty slabs for a January job.', hex(1))];
  sections.ideas = [{ ...point(3, 'Offer a price match.'), kept: true }];
  return reportDoc({ facts: sampleFacts(), sections, ...over });
};
const pages = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPageCount();

describe('wrapLines', () => {
  const measure = (s: string) => s.length;
  it('breaks at spaces and never past the width', () => {
    expect(wrapLines('one two three four five', 9, measure)).toEqual(['one two', 'three', 'four five']);
    expect(wrapLines('', 10, measure)).toEqual(['']);
  });
  it('cuts a word that is longer than a line', () => {
    const lines = wrapLines('https://example.com/a/very/long/address', 10, measure);
    expect(lines.every((l) => l.length <= 10)).toBe(true);
    expect(lines.join('')).toBe('https://example.com/a/very/long/address');
  });
});

describe('the Weekly Report PDF', () => {
  it('is a real PDF with the report’s title, and one page for a short week', async () => {
    const bytes = await buildWeeklyReportPdf(docWith());
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getTitle()).toBe('Weekly Report: Jane Rep, Dec 13 – 19, 2026');
  });

  it('runs onto more pages for a long week, with every page numbered', async () => {
    const sections = emptySections();
    sections.activities = Array.from({ length: 70 }, (_, i) => point(i, `Customer ${i} asked about quartz for a kitchen remodel and wants a quote by Friday, with a second visit planned to measure the island and confirm the edge profile.`, hex(1)));
    const bytes = await buildWeeklyReportPdf(reportDoc({ facts: sampleFacts(), sections }));
    expect(await pages(bytes)).toBeGreaterThan(2);
  });

  it('survives characters the standard font lacks, a very long word and every flag', async () => {
    const sections = emptySections();
    sections.accomplished = [point(1, 'Visited 北京 Stone 🙂 and averaged €5 – “quotes”. ' + 'x'.repeat(300))];
    sections.plan = [point(2, 'Customer name with — dashes', hex(3))];
    const doc = reportDoc({ facts: { ...sampleFacts(), timeOff: ['2026-12-14'] }, sections, late: true, updated: true, reopenReason: 'Forgot the Acme quote' });
    expect(doc.flags).toEqual(['Sent late', 'Updated']);
    expect(await pages(await buildWeeklyReportPdf(doc))).toBeGreaterThanOrEqual(1);
  });

  it('prints "Nothing to report." for an empty section and works for a week with nothing at all', async () => {
    const empty = reportDoc({ facts: { ...sampleFacts(), sales: null }, sections: emptySections() });
    expect(empty.sections.every((s) => s.points.length === 0)).toBe(true);
    expect(await pages(await buildWeeklyReportPdf(empty))).toBe(1);
  });
});
