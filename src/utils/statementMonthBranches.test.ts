// statementMonth.ts: the sentences and readers in the shapes the main tests leave out (one line vs several, no summary rows, an odd number).
import { describe, expect, it } from 'vitest';
import { closingDayLabel, cycleBadge, cycleNotice, elsewhereWords, readBankSummary, statementExportRows, statementMonthLabel } from './statementMonth.ts';

describe('cycleBadge', () => {
  const up = (cycles: { day: string; month: string; count: number }[]) => ({ summary: { cycles } });
  it('one statement with one line says "1 line" and "all 1 here"', () => {
    const b = cycleBadge([up([{ day: '2026-11-16', month: '2026-11', count: 1 }])], '2026-11', 1)!;
    expect(b.ok).toBe(true);
    expect(b.title).toContain('1 line of the file on the statement closing');
  });
  it('several statements say how many, and "of" when lines are missing', () => {
    const b = cycleBadge([up([{ day: '2026-11-16', month: '2026-11', count: 5 }, { day: '2026-11-30', month: '2026-11', count: 5 }])], '2026-11', 4)!;
    expect(b.ok).toBe(false);
    expect(b.text).toContain('2 statements');
    expect(b.short).toContain('4 of 10');
    expect(b.title).toContain('statements closing');
  });
  it('an upload with no summary, or none for this month, gives no badge', () => {
    expect(cycleBadge([{ summary: null }, {}], '2026-11', 3)).toBeNull();
    expect(cycleBadge([up([{ day: '2026-10-16', month: '2026-10', count: 5 }])], '2026-11', 3)).toBeNull();
  });
});

describe('words', () => {
  it('a closing day that is not a day stays as written, and a month that is not a month does too', () => {
    expect(closingDayLabel('soon')).toBe('soon');
    expect(statementMonthLabel('soon')).toBe('soon');
  });
  it('cycleNotice: one line that does not say, several that do not say, none at all', () => {
    const one = { cycles: [{ day: '2026-11-16', month: '2026-11', count: 1 }], mismatch: 0, unknown: 1 } as never;
    expect(cycleNotice(one, '2026-11')!.text).toContain('1 line doesn’t say and goes on the month picked.');
    const many = { cycles: [{ day: '2026-11-16', month: '2026-11', count: 1 }], mismatch: 0, unknown: 3 } as never;
    expect(cycleNotice(many, '2026-11')!.text).toContain('3 lines don’t say and go on the month picked.');
    const two = { cycles: [{ day: '2026-10-16', month: '2026-10', count: 1 }, { day: '2026-11-16', month: '2026-11', count: 2 }], mismatch: 0, unknown: 0 } as never;
    expect(cycleNotice(two, '2026-11')!).toMatchObject({ tone: 'several', months: ['2026-10', '2026-11'] });
    expect(cycleNotice(null, '2026-11')).toBeNull();
    expect(cycleNotice({ cycles: [], mismatch: 0, unknown: 0 } as never, '2026-11')).toBeNull();
    expect(cycleNotice({ cycles: [{ day: '2026-10-16', month: '2026-10', count: 2 }], mismatch: 0, unknown: 0 } as never, '2026-11')!.tone).toBe('warn');
  });
  it('elsewhereWords: one line on one statement, many lines on several', () => {
    expect(elsewhereWords([{ month: '2026-10', count: 1 }])).toBe('1 of these line is on the October 2026 statement');
    expect(elsewhereWords([{ month: '2026-10', count: 2 }, { month: '2026-09', count: 3 }])).toBe('5 of these lines are on 2 other statements');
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
