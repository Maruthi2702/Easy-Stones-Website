// statementMonth.ts: the sentences and readers in the shapes the main tests leave out (one line vs several, no summary rows, an odd number).
import { describe, expect, it } from 'vitest';
import { closingDayLabel, cycleBadge, movedWords, readBankSummary, statementExportRows, statementMonthLabel } from './statementMonth.ts';

describe('cycleBadge', () => {
  const up = (cycles: { day: string; month: string; count: number }[]) => ({ summary: { cycles } });
  it('one statement with one line says "1 line" and "all 1 here"', () => {
    const b = cycleBadge([up([{ day: '2026-11-16', month: '2026-11', count: 1 }])], 1)!;
    expect(b.ok).toBe(true);
    expect(b.title).toContain('1 line of the file on the statement closing');
  });
  it('several statements say how many, and "of" when lines are missing', () => {
    const b = cycleBadge([up([{ day: '2026-11-16', month: '2026-11', count: 5 }, { day: '2026-11-30', month: '2026-11', count: 5 }])], 4)!;
    expect(b.ok).toBe(false);
    expect(b.text).toContain('2 statements');
    expect(b.short).toContain('4 of 10');
    expect(b.title).toContain('statements closing');
  });
  it('an upload with no summary or no cycles gives no badge', () => {
    expect(cycleBadge([{ summary: null }, {}], 3)).toBeNull();
    expect(cycleBadge([{ summary: { cycles: [] } }], 3)).toBeNull();
  });
});

describe('words', () => {
  it('a closing day that is not a day stays as written, and a month that is not a month does too', () => {
    expect(closingDayLabel('soon')).toBe('soon');
    expect(statementMonthLabel('soon')).toBe('soon');
  });
  it('movedWords: one line from one statement, many from several, nothing when none moved', () => {
    expect(movedWords([{ month: '2026-10', count: 1 }], '2026-11')).toBe('1 line was on the October 2026 statement and moved to November 2026');
    expect(movedWords([{ month: '2026-10', count: 2 }, { month: '2026-09', count: 3 }], '2026-11')).toBe('5 lines were on 2 other statements and moved to November 2026');
    expect(movedWords(null, '2026-11')).toBe('');
  });
});

describe('readBankSummary on odd sheets', () => {
  it('amounts as numbers, as text with brackets, and with no Total column (the last amount wins)', () => {
    const rows = [['SUMMARY'], ['', 'Total'], ['Charges', 1234.5], ['Interest Charges', '($1.25)'], ['Payments & Credits', '-$500.00']];
    expect(readBankSummary(rows)).toEqual({ charges: 123450, interest: -125, paymentsCredits: -50000 });
    const noTotal = [['Charges', 'x', '$10.00'], ['Payments & Credits', '', '', '$2.00']];
    expect(readBankSummary(noTotal)).toEqual({ charges: 1000, interest: 0, paymentsCredits: 200 });
  });
  it('a Total cell that has no amount falls back to the row’s last amount; an infinite number is not an amount', () => {
    const rows = [['', 'Total', 'Other'], ['Charges', 'n/a', 7], ['Payments & Credits', Infinity, '$3.00']];
    expect(readBankSummary(rows)).toEqual({ charges: 700, interest: 0, paymentsCredits: 300 });
  });
  it('holes in the sheet are tolerated, and a sheet without charges gives nothing', () => {
    expect(readBankSummary([undefined as never, ['Charges', 1]])).toBeNull();
    expect(readBankSummary([])).toBeNull();
  });
});

describe('statementExportRows', () => {
  it('names the bank Encore or Amex and leaves a payment out of the P&L', () => {
    const base = { statementMonth: '2026-11', date: '2026-11-05', holderName: 'dana', cardMember: '', cardLabel: '', digits: '1234', description: 'x', cents: 100, kind: 'charge', category: 'Fuel', statusLabel: 'Matched', location: '', subcategory: '', customerName: '', note: '', receipt: '', approvedBy: '' };
    const rows = statementExportRows([{ ...base, issuer: 'encore' }, { ...base, issuer: 'amex', kind: 'credit', cents: -5 }] as never);
    expect(rows[0]!.Bank).toBe('Encore');
    expect(rows[0]!['Credit Card Number']).toBe('…1234');
    expect(rows[1]!.Bank).toBe('Amex');
  });
});
