import { describe, it, expect } from 'vitest';
import {
  isStatementMonth, defaultStatementMonth, statementMonthLabel, shiftStatementMonth, entryTypeOf, statementTotals, readBankSummary,
  checkAgainstSummary, summaryBreakdown, explainByAdjustments, isAdjustmentCredit, elsewhereOf, elsewhereWords, earlyLines, statementExportRows, statementExportFooter, statementFileName,
  cyclesOf, defaultMonthFor, targetMonthOf, cycleCheck, cycleNotice, closingDayLabel, cycleBadge, monthPeriodOf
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
    expect(elsewhereWords([{ month: '2026-11', count: 967 }])).toBe('967 of these lines are on the November 2026 statement');
    expect(elsewhereWords([{ month: '2026-10', count: 1 }, { month: '2026-11', count: 2 }])).toBe('3 of these lines are on 2 other statements');
  });

  it('compares each line with the month it would go on now, when that is its own', () => {
    const stored = [{ statementMonth: '2026-10', target: '2026-10' }, { statementMonth: '2026-10', target: '2026-11' }, { statementMonth: '2026-11' }];
    expect(elsewhereOf(stored, '2026-12')).toEqual([{ month: '2026-10', count: 1 }, { month: '2026-11', count: 1 }]);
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

  it('a line goes on its own statement only when asked to and the file says', () => {
    expect(targetMonthOf(oct, '2026-11', true)).toBe('2026-10');
    expect(targetMonthOf(oct, '2026-11', false)).toBe('2026-11');
    expect(targetMonthOf(none, '2026-11', true)).toBe('2026-11');
  });

  it('counts the lines that would land on another month than their own statement', () => {
    expect(cycleCheck([nov, nov, none], '2026-11')).toMatchObject({ mismatch: 0, unknown: 1 });
    expect(cycleCheck([nov, nov], '2026-12')).toMatchObject({ mismatch: 2 });
    expect(cycleCheck([oct, nov], '2026-11')).toMatchObject({ mismatch: 1 });
    expect(cycleCheck([oct, nov], '2026-11', true)).toMatchObject({ mismatch: 0 });
    expect(cycleCheck([none], '2026-11')).toBeNull();
  });

  it('says it quietly when it agrees, warns with the month to use when not, and lists several', () => {
    expect(closingDayLabel('2026-11-16')).toBe('Nov 16, 2026');
    expect(cycleNotice(cycleCheck([nov, nov], '2026-11'), '2026-11')).toEqual({ tone: 'ok', text: 'Encore puts these lines on the statement closing Nov 16, 2026.' });
    expect(cycleNotice(cycleCheck([nov], '2026-12'), '2026-12')).toEqual({
      tone: 'warn', useMonth: '2026-11', text: 'Encore puts these lines on the statement closing Nov 16, 2026, which is November 2026, not December 2026.'
    });
    expect(cycleNotice(cycleCheck([oct, nov, nov, none], '2026-11', true), '2026-11')).toEqual({
      tone: 'several', months: ['2026-10', '2026-11'],
      text: 'This file holds 2 Encore statements, closing Oct 16, 2026 (1 line), Nov 16, 2026 (2 lines). 1 line doesn’t say and goes on the month picked.'
    });
    expect(cycleNotice(null, '2026-11')).toBeNull();
  });
});

describe('Encore’s badge from its statement cycle', () => {
  const up = (cycles: { day: string; month: string; count: number }[]) => ({ summary: { cycles } });
  const nov = { day: '2026-11-16', month: '2026-11', count: 575 };
  it('says the statement closing and that every line of the file is here', () => {
    const b = cycleBadge([up([nov])], '2026-11', 575)!;
    expect(b.ok).toBe(true);
    expect(b.text).toBe('Encore statement closing Nov 16 · all 575 lines here');
    expect(b.short).toBe('Closing Nov 16 · all 575 here');
    expect(b.title).toContain('no summary to add up against');
  });
  it('is not green when fewer lines are here than the file put on the statement', () => {
    const b = cycleBadge([up([nov])], '2026-11', 560)!;
    expect(b.ok).toBe(false);
    expect(b.text).toBe('Encore statement closing Nov 16 · 560 of 575 lines here');
  });
  it('counts a statement once across re-uploads (the largest file) and only for the month on screen', () => {
    const b = cycleBadge([up([{ ...nov, count: 300 }]), up([nov, { day: '2026-10-16', month: '2026-10', count: 40 }])], '2026-11', 575)!;
    expect(b.text).toContain('all 575 lines');
    expect(cycleBadge([up([nov])], '2026-12', 10)).toBeNull();
  });
  it('is nothing for an upload with no cycle (Amex, or Encore before the cycle was saved)', () => {
    expect(cycleBadge([{ summary: {} }, { summary: null }, {}], '2026-11', 575)).toBeNull();
  });
  it('names the count when a month holds several statements', () => {
    const b = cycleBadge([up([nov, { day: '2026-11-30', month: '2026-11', count: 5 }])], '2026-11', 580)!;
    expect(b.text).toBe('Encore statement closing 2 statements · all 580 lines here');
  });
});
