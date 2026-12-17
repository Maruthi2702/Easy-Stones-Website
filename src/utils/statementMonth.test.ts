import { describe, it, expect } from 'vitest';
import {
  isStatementMonth, defaultStatementMonth, statementMonthLabel, shiftStatementMonth, entryTypeOf, statementTotals, readBankSummary,
  checkAgainstSummary, summaryBreakdown, explainByAdjustments, isAdjustmentCredit, elsewhereOf, movedWords, datesOf, earlyLines, statementExportRows, statementExportFooter, statementFileName,
  cyclesOf, defaultMonthFor, closingDayLabel, cycleBadge, monthPeriodOf, roughWindow, monthFitHint
} from './statementMonth.ts';

const l = (cents: number, description = 'SHOP', amexCategory = '') => ({ cents, description, amexCategory });

describe('statement months', () => {
  it('reads and names a month, and starts on the month of the file’s last day', () => {
    expect(isStatementMonth('2026-11')).toBe(true);
    expect(isStatementMonth('2026-13')).toBe(false);
    expect(isStatementMonth('2026-1')).toBe(false);
    expect(defaultStatementMonth({ from: '2026-10-30', to: '2026-11-27' })).toBe('2026-11');
    expect(defaultStatementMonth({ from: '2026-10-14', to: '2026-11-14' })).toBe('2026-11');
    expect(defaultStatementMonth(null)).toBe('');
    expect(statementMonthLabel('2026-11')).toBe('November 2026');
    expect(shiftStatementMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftStatementMonth('2026-01', -1)).toBe('2025-12');
  });
});

describe('what a statement adds up to', () => {
  it('keeps interest apart from charges, and card payments out of the P&L', () => {
    const list = [l(1000), l(2767, 'Interest Charge on Pay Over Time Purchases'), l(-500, 'SPRING CREEK'), l(-30000, 'ONLINE PAYMENT - THANK YOU'),
      l(1599, 'CONTABO* PAYMENT')];
    expect(list.map(entryTypeOf)).toEqual(['charge', 'interest', 'credit', 'payment', 'charge']);
    const t = statementTotals(list);
    expect(t.charges).toEqual({ count: 2, cents: 2599 });
    expect(t.interest).toEqual({ count: 1, cents: 2767 });
    expect(t.credits).toEqual({ count: 1, cents: -500 });
    expect(t.payments).toEqual({ count: 1, cents: -30000 });
    expect(t.total).toEqual({ count: 5, cents: 2599 + 2767 - 500 - 30000 });
    expect(t.pnl).toEqual({ count: 4, cents: 2599 + 2767 - 500 });
  });
});

describe('Amex’s own summary', () => {
  const sheet = [
    ['Transaction Summary', 'Business Platinum Card® / Oct 30, 2026 to Nov 27, 2026'], [], ['SUMMARY'],
    ['', 'Pay in Full', 'Pay Over Time', 'Total'],
    ['Previous Balance', 82613.34, 150000, 232613.34],
    ['Payments & Credits', '', '', -232820.78],
    ['Charges', 56444.45, 147667.23, 204111.68],
    ['Interest Charges', '', '', 2767.97],
    ['Statement Balance', '', '', 206672.21],
    [], ['ACTIVITY BY CARD'], ['Card Member', 'Payments & Credits', 'Charges', 'Total'], ['SREEKANTH MANAM', -232341.97, 51382.98, -180958.99]
  ];
  it('reads the totals from the Total column', () => {
    expect(readBankSummary(sheet)).toEqual({ charges: 20411168, interest: 276797, paymentsCredits: -23282078 });
    expect(readBankSummary([['Nothing here']])).toBeNull();
  });

  it('matches when the money in and out agree, row by row', () => {
    const totals = { charges: { count: 955, cents: 20411168 }, interest: { count: 1, cents: 276797 }, credits: { count: 11, cents: -90381 },
      payments: { count: 4, cents: -23191697 }, total: { count: 971, cents: -2594113 }, pnl: { count: 967, cents: 20597584 } };
    const check = checkAgainstSummary(totals, readBankSummary(sheet));
    expect(check).toMatchObject({ matches: true });
    expect(check!.rows.every((r) => r.ok)).toBe(true);
    // An interest line read as a charge still matches overall (the money is the same), the rows say where.
    const moved = checkAgainstSummary({ ...totals, charges: { count: 956, cents: 20411168 + 276797 }, interest: { count: 0, cents: 0 } }, readBankSummary(sheet));
    expect(moved).toMatchObject({ matches: true });
    expect(moved!.rows.map((r) => r.ok)).toEqual([false, false, true]);
    expect(checkAgainstSummary({ ...totals, credits: { count: 10, cents: -90000 } }, readBankSummary(sheet))).toMatchObject({ matches: false });
    expect(checkAgainstSummary(totals, null)).toBeNull();
  });
});

describe('summaryBreakdown', () => {
  const totals = { charges: { count: 955, cents: 20411168 }, interest: { count: 1, cents: 276797 }, credits: { count: 11, cents: -90381 },
    payments: { count: 4, cents: -23191697 }, total: { count: 971, cents: -2594113 }, pnl: { count: 967, cents: 20597584 } };
  const bank = { charges: 20411168, interest: 276797, paymentsCredits: -23282078 };
  it('shows each figure with its difference, and marks only Charges + interest and Payments & credits as the rule', () => {
    const rows = summaryBreakdown(checkAgainstSummary(totals, bank)!);
    expect(rows.map((r) => r.key)).toEqual(['charges', 'interest', 'moneyIn', 'paymentsCredits']);
    expect(rows.every((r) => r.ok && r.diff === 0)).toBe(true);
    expect(rows.filter((r) => r.decides).map((r) => r.key)).toEqual(['moneyIn', 'paymentsCredits']);
  });
  it('gives lines − bank, so a short file is negative', () => {
    const rows = summaryBreakdown(checkAgainstSummary({ ...totals, credits: { count: 10, cents: -90381 + 5000 } }, bank)!);
    const pc = rows.find((r) => r.key === 'paymentsCredits')!;
    expect(pc).toMatchObject({ ok: false, diff: 5000 });
    expect(rows.find((r) => r.key === 'moneyIn')!.ok).toBe(true);
  });
  it('lets a charge/interest split pass the rule while showing the split', () => {
    const moved = summaryBreakdown(checkAgainstSummary({ ...totals, charges: { count: 956, cents: 20411168 + 276797 }, interest: { count: 0, cents: 0 } }, bank)!);
    expect(moved.map((r) => r.ok)).toEqual([false, false, true, true]);
  });
});

describe('explainByAdjustments', () => {
  const bank = { charges: 100000, interest: 0, paymentsCredits: -10000 };
  const totalsOf = (extra: number) => ({ charges: { count: 3, cents: 100000 }, interest: { count: 0, cents: 0 }, credits: { count: 1, cents: -2000 + extra }, payments: { count: 1, cents: -8000 }, total: { count: 5, cents: 0 }, pnl: { count: 4, cents: 0 } });
  const adj = (description: string, cents: number) => ({ description, cents, day: '2026-12-01' });
  const lines = [adj('ADJ PURCHASE FIN CHG', -126), adj('AMEX Wireless Credit', -1000), adj('REFUND TARGET.COM', -2000), adj('ONLINE PAYMENT - THANK YOU', -8000)];

  it('recognises the two kinds of adjustment credit, never a refund, a payment or a charge', () => {
    expect(lines.map(isAdjustmentCredit)).toEqual([true, true, false, false]);
    expect(isAdjustmentCredit({ description: 'ADJ PURCHASE FIN CHG', cents: 126 })).toBe(false);
  });
  it('explains a gap that exactly one group of adjustment credits adds up to', () => {
    const check = checkAgainstSummary(totalsOf(-1126), bank);
    expect(explainByAdjustments(check, lines)).toEqual({ cents: -1126, lines: [adj('ADJ PURCHASE FIN CHG', -126), adj('AMEX Wireless Credit', -1000)] });
    expect(explainByAdjustments(checkAgainstSummary(totalsOf(-1000), bank), lines)?.lines.map((l) => l.description)).toEqual(['AMEX Wireless Credit']);
  });
  it('explains nothing when it matches, when money in differs, when nothing adds up, or when two groups would', () => {
    expect(explainByAdjustments(checkAgainstSummary(totalsOf(0), bank), lines)).toBeNull();
    expect(explainByAdjustments(checkAgainstSummary({ ...totalsOf(-1126), charges: { count: 3, cents: 100500 } }, bank), lines)).toBeNull();
    expect(explainByAdjustments(checkAgainstSummary(totalsOf(-777), bank), lines)).toBeNull();
    expect(explainByAdjustments(checkAgainstSummary(totalsOf(-1000), bank), [adj('AMEX Wireless Credit', -1000), adj('Wireless Credit', -1000)])).toBeNull();
    expect(explainByAdjustments(null, lines)).toBeNull();
    expect(explainByAdjustments(checkAgainstSummary(totalsOf(-1126), bank), [])).toBeNull();
  });
});

describe('lines already on another statement', () => {
  it('counts them by month, never the month picked or a line with none', () => {
    const stored = [{ statementMonth: '2026-11' }, { statementMonth: '2026-11' }, { statementMonth: '2026-12' }, { statementMonth: null }, { statementMonth: '2026-10' }];
    expect(elsewhereOf(stored, '2026-12')).toEqual([{ month: '2026-10', count: 1 }, { month: '2026-11', count: 2 }]);
  });

  it('says how many moved, from which statement, once the last upload has put them on its month', () => {
    expect(movedWords([{ month: '2026-10', count: 3 }], '2026-11')).toBe('3 lines were on the October 2026 statement and moved to November 2026');
    expect(movedWords([{ month: '2026-10', count: 1 }], '2026-11')).toBe('1 line was on the October 2026 statement and moved to November 2026');
    expect(movedWords([{ month: '2026-10', count: 1 }, { month: '2026-09', count: 2 }], '2026-11')).toBe('3 lines were on 2 other statements and moved to November 2026');
    expect(movedWords([], '2026-11')).toBe('');
    expect(movedWords(undefined, '2026-11')).toBe('');
  });

  it('gives the first and last day a file’s lines are dated', () => {
    expect(datesOf([{ date: '2026-11-27' }, { date: '2026-10-26' }, { date: '2026-11-02' }])).toEqual({ from: '2026-10-26', to: '2026-11-27' });
    expect(datesOf([])).toEqual({ from: '', to: '' });
  });

  it('names the lines dated before the statement began', () => {
    expect(earlyLines([{ date: '2026-10-29' }, { date: '2026-10-26' }, { date: '2026-11-03' }], '2026-10-30')).toEqual({ count: 2, from: '2026-10-26', to: '2026-10-29' });
    expect(earlyLines([{ date: '2026-10-29' }], null)).toEqual({ count: 0, from: '', to: '' });
  });
});

describe('the download', () => {
  const base = { reference: 'R1', issuer: 'amex', statementMonth: '2026-11', date: '2026-10-29', description: 'Amazon marketplace', cardMember: 'VINAY NALLURI',
    digits: '93141', cents: 2488, amexCategory: 'Merchandise-Retail', cardLabel: 'VINA93141', holderName: 'Vinay Kumar Nalluri', location: 'Seattle',
    statusLabel: 'Approved', category: 'Office supplies', subcategory: '', customerName: '', note: '', receipt: 'Yes', approvedBy: 'Karunakar',
    approvedOn: '2026-11-03', receiptLink: '/api/card-receipts/files/x.jpg' };
  it('starts with the statement and the card log’s columns, marks payments, ends with the bank’s Reference', () => {
    const [charge, payment] = statementExportRows([base, { ...base, reference: 'R2', description: 'ONLINE PAYMENT - THANK YOU', cents: -7191697, category: '', statusLabel: 'No receipt needed' }]);
    expect(Object.keys(charge!).slice(0, 9)).toEqual(['Statement', 'Transaction Date', 'C C Holder Name', 'Credit Card Number', 'Description', 'Spent Amount', 'Entry type', 'Category', 'Status']);
    expect(Object.keys(charge!).at(-1)).toBe('Reference');
    expect(charge).toMatchObject({ Statement: '2026-11', 'Transaction Date': '10-29-2026', 'C C Holder Name': 'VINAY KUMAR NALLURI', 'Spent Amount': 24.88, 'Entry type': 'Charge', Bank: 'Amex' });
    expect(payment).toMatchObject({ 'Entry type': 'Payment', Category: 'Not in the P&L', Status: '' });
  });
  it('closes with the statement’s total and the P&L figure', () => {
    const totals = statementTotals([base, { ...base, description: 'ONLINE PAYMENT - THANK YOU', cents: -1000 }]);
    expect(statementExportFooter(totals)).toEqual([
      { label: '2 rows · Total, as the bank\'s statement', cents: 1488 },
      { label: '1 row · For the P&L (expenses only, no card payments)', cents: 2488 }
    ]);
    expect(statementFileName('encore', '2026-11')).toBe('encore-statement-2026-11.xlsx');
  });
});

describe('Encore’s Statement Cycle', () => {
  const oct = { cycle: '2026-10-16' }, nov = { cycle: '2026-11-16' }, none = {};
  it('lists the statements in a file, oldest first; Amex files have none', () => {
    expect(cyclesOf([nov, oct, nov, none])).toEqual([{ day: '2026-10-16', month: '2026-10', count: 1 }, { day: '2026-11-16', month: '2026-11', count: 2 }]);
    expect(cyclesOf([none, none])).toEqual([]);
  });

  it('starts on the statement most lines are on (the later on a tie), else the period’s last day', () => {
    expect(defaultMonthFor({ from: '2026-10-13', to: '2026-12-02' }, [nov, nov, oct])).toBe('2026-11');
    expect(defaultMonthFor({ to: '2026-12-02' }, [nov, oct])).toBe('2026-11');
    expect(defaultMonthFor({ to: '2026-12-02' }, [none])).toBe('2026-12');
  });

  it('names a closing day', () => {
    expect(closingDayLabel('2026-11-16')).toBe('Nov 16, 2026');
  });
});

describe('Encore’s badge from its statement cycle', () => {
  const up = (cycles: { day: string; month: string; count: number }[]) => ({ summary: { cycles } });
  const nov = { day: '2026-11-16', month: '2026-11', count: 575 };
  it('says the statement closing and that every line of the file is here', () => {
    const b = cycleBadge([up([nov])], 575)!;
    expect(b.ok).toBe(true);
    expect(b.text).toBe('Encore statement closing Nov 16 · all 575 lines here');
    expect(b.short).toBe('Closing Nov 16 · all 575 here');
    expect(b.title).toContain('no summary to add up against');
  });
  it('is not green when fewer lines are here than the file put on the statement', () => {
    const b = cycleBadge([up([nov])], 560)!;
    expect(b.ok).toBe(false);
    expect(b.text).toBe('Encore statement closing Nov 16 · 560 of 575 lines here');
  });
  it('counts a statement once across re-uploads (the largest file), and every statement a file filed on the month names', () => {
    const b = cycleBadge([up([{ ...nov, count: 300 }]), up([nov])], 575)!;
    expect(b.text).toBe('Encore statement closing Nov 16 · all 575 lines here');
    expect(cycleBadge([up([nov, { day: '2026-10-16', month: '2026-10', count: 40 }])], 615)!.text).toBe('Encore statement closing 2 statements · all 615 lines here');
  });
  it('does not care which month the closing day is in: Encore’s November closes Dec 14 (owner, 2026-12-16)', () => {
    const b = cycleBadge([up([{ day: '2026-12-14', month: '2026-12', count: 542 }])], 542)!;
    expect(b.ok).toBe(true);
    expect(b.text).toBe('Encore statement closing Dec 14 · all 542 lines here');
  });
  it('is nothing for an upload with no cycle (Amex, or Encore before the cycle was saved)', () => {
    expect(cycleBadge([{ summary: {} }, { summary: null }, {}], 575)).toBeNull();
  });
  it('names the count when a month holds several statements', () => {
    const b = cycleBadge([up([nov, { day: '2026-11-30', month: '2026-11', count: 5 }])], 580)!;
    expect(b.text).toBe('Encore statement closing 2 statements · all 580 lines here');
  });
});

describe('rough statement windows (owner, 2026-12-16: "not fixed dates but rough dates")', () => {
  it('Amex closes about the 27th and runs from about the 28th before', () => {
    expect(roughWindow('amex', '2026-12')).toEqual({ from: '2026-11-28', to: '2026-12-27' });
    expect(roughWindow('Amex', '2027-01')).toEqual({ from: '2026-12-28', to: '2027-01-27' });
  });
  it('Encore is named for the month it starts in: Nov 14 – Dec 14 is November, Dec 14 – Jan 14 is December', () => {
    expect(roughWindow('encore', '2026-11')).toEqual({ from: '2026-11-14', to: '2026-12-14' });
    expect(roughWindow('Encore', '2026-12')).toEqual({ from: '2026-12-14', to: '2027-01-14' });
    expect(roughWindow('encore', 'soon')).toBeNull();
  });

  it('says nothing when the lines sit near the month picked, a whole statement or a day’s upload', () => {
    expect(monthFitHint('encore', '2026-11', { from: '2026-11-15', to: '2026-12-13' })).toBeNull();
    expect(monthFitHint('amex', '2026-11', { from: '2026-10-26', to: '2026-11-27' })).toBeNull();
    expect(monthFitHint('amex', '2026-12', { from: '2026-12-22', to: '2026-12-22' })).toBeNull();
    expect(monthFitHint('amex', '2026-12', { from: '2026-11-30', to: '2026-12-29' })).toBeNull(); // a few days either side is fine
  });
  it('says nothing with no month picked or no dates', () => {
    expect(monthFitHint('amex', '', { from: '2026-11-15', to: '2026-12-13' })).toBeNull();
    expect(monthFitHint('amex', '2026-11', { from: '', to: '' })).toBeNull();
    expect(monthFitHint('amex', '2026-11', null)).toBeNull();
  });
  it('says what the statement usually runs and which month the lines look like, never blocking', () => {
    // Encore's "Final Nov'26" file (Nov 15 – Dec 13) filed under December:
    expect(monthFitHint('encore', '2026-12', { from: '2026-11-15', to: '2026-12-13' }))
      .toBe('Encore’s December 2026 statement usually runs about Dec 14 – Jan 14. These lines look like November 2026’s.');
    // Amex's November file filed under December:
    expect(monthFitHint('amex', '2026-12', { from: '2026-10-26', to: '2026-11-27' }))
      .toBe('Amex’s December 2026 statement usually runs about Nov 28 – Dec 27. These lines look like November 2026’s.');
  });
  it('names no month when the lines look like neither neighbour', () => {
    expect(monthFitHint('amex', '2026-12', { from: '2026-06-01', to: '2026-06-30' })).toBe('Amex’s December 2026 statement usually runs about Nov 28 – Dec 27.');
  });
});
