import { describe, expect, it } from 'vitest';
import { reportDoc, reportEmailHtml, reportSubject, summaryEmailHtml, weekLabel } from './weeklyReportEmail.ts';
import { emptySections } from './weeklyReport.ts';
import type { Point } from './weeklyReport.ts';
import { WEEK, hex, sampleFacts } from './weeklyReportFixtures.ts';

const point = (id: string, text: string, extra: Partial<Point> = {}): Point => ({ id, text, refs: [], origin: 'rep', ...extra });
const sections = () => {
  const s = emptySections();
  s.accomplished = [point('a', 'Placed one tower.')];
  s.activities = [point('b', 'Wants twenty slabs.', { customerId: hex(1) })];
  s.ideas = [point('i1', 'Kept idea.', { kept: true }), point('i2', 'Dropped idea.', { kept: false })];
  return s;
};

describe('the Weekly Report email', () => {
  it('has the subject the manager sees, with Updated on a second copy', () => {
    expect(weekLabel(WEEK)).toBe('Dec 13 – 19, 2026');
    expect(reportSubject({ person: 'Jane', week: WEEK, updated: false })).toBe('Weekly Report: Jane, Dec 13 – 19, 2026');
    expect(reportSubject({ person: 'Jane', week: WEEK, updated: true })).toBe('Weekly Report (Updated): Jane, Dec 13 – 19, 2026');
  });

  it('builds the document: numbers by code, sales line, time off named, customers by name, only kept ideas', () => {
    const doc = reportDoc({ facts: { ...sampleFacts(), timeOff: ['2026-12-14', '2026-12-15'] }, sections: sections() });
    expect(doc).toMatchObject({ person: 'Jane Rep', branch: 'Seattle', weekLabel: 'Dec 13 – 19, 2026', flags: [], updatedNote: '' });
    expect(doc.numbers).toMatch(/5 visits/);
    expect(doc.sales).toMatch(/December/);
    expect(doc.timeOff).toBe('Off: Mon Dec 14, Tue Dec 15 (Personal Time Off)');
    expect(doc.sections.map((s) => s.id)).toEqual(['accomplished', 'plan', 'activities', 'issues']);
    expect(doc.sections[2]!.points).toEqual([{ text: 'Wants twenty slabs.', customer: 'Acme Stone' }]);
    expect(doc.ideas).toEqual(['Kept idea.']);
  });

  it('flags a late and an updated copy, and says why it changed', () => {
    const doc = reportDoc({ facts: sampleFacts(), sections: sections(), late: true, updated: true, reopenReason: 'Forgot the quote' });
    expect(doc.flags).toEqual(['Sent late', 'Updated']);
    expect(doc.updatedNote).toBe('This replaces the report sent earlier. Why it changed: Forgot the quote');
    expect(reportDoc({ facts: sampleFacts(), sections: sections(), updated: true }).updatedNote).toBe('This replaces the report sent earlier.');
  });

  it('escapes everything typed by a person, and keeps the layout to tables and inline styles', () => {
    const s = emptySections();
    s.accomplished = [point('x', '<script>alert(1)</script> & "quotes"')];
    const html = reportEmailHtml(reportDoc({ facts: sampleFacts(), sections: s }), { replyTo: 'jane@example.com' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&amp; &quot;quotes&quot;');
    expect(html).not.toMatch(/@media|<style/);
    expect(html).toContain('Reply to this email to answer Jane Rep directly.');
  });

  it('shows an empty section as nothing to report, and the ideas box only with a kept idea', () => {
    const none = reportEmailHtml(reportDoc({ facts: sampleFacts(), sections: emptySections() }));
    expect(none).toContain('Nothing to report.');
    expect(none).not.toContain('5. Ideas');
    const some = reportEmailHtml(reportDoc({ facts: sampleFacts(), sections: sections() }));
    expect(some).toContain('5. Ideas');
    expect(some).toContain('dashed');
    expect(some).toContain('Kept idea.');
    expect(some).not.toContain('Dropped idea.');
  });

  it('shows the flags and the update note on the page', () => {
    const html = reportEmailHtml(reportDoc({ facts: sampleFacts(), sections: sections(), late: true, updated: true, reopenReason: 'Added the Acme quote' }));
    expect(html).toContain('Sent late');
    expect(html).toContain('Updated');
    expect(html).toContain('Added the Acme quote');
  });

  it('writes Monday’s summary: who sent, who is late, who hasn’t, and who has been read', () => {
    const html = summaryEmailHtml({ week: WEEK, rows: [{ name: 'Jane', standing: 'Sent', read: true }, { name: 'Sam <b>', standing: 'Not sent', read: false }] });
    expect(html).toContain('Weekly Reports: Dec 13 – 19, 2026');
    expect(html).toContain('Sent &middot; read');
    expect(html).toContain('Sam &lt;b&gt;');
    expect(html).toContain('Not sent');
  });
});
