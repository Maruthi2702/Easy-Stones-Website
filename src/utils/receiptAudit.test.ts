import { describe, expect, it } from 'vitest';
import {
  auditAmount, auditChoiceProblem, auditFileStem, auditFolder, auditKeyOf, auditPeriodKey, auditQuickPeriods, auditSummaryLines,
  auditZipName, cleanAuditChoice, mayDownloadAudit, planAudit, rowsWithZipNames, safeNamePart, withBankTotals, type AuditExpense
} from './receiptAudit.ts';
import { CARD_RECEIPTS } from './cardReceipts.ts';

const file = (n: number, ext = 'jpg') => `/api/card-receipts/files/img_1732000000000_${n.toString(16).padStart(24, '0')}.${ext}`;
const key = (n: number, ext = 'jpg') => `private/CardReceipts/img_1732000000000_${n.toString(16).padStart(24, '0')}.${ext}`;
const expense = (n: number, over: Partial<AuditExpense> = {}): AuditExpense => ({
  id: `e${n}`, date: '2026-11-05', location: 'Seattle', holderName: 'Maruthi', cardLabel: 'MARU92069', issuer: 'amex',
  merchant: 'Mayuri Bakery', cents: 12345, category: 'meals', status: 'approved', receiptUrl: file(n), ...over
});

describe('who may download receipts for audit', () => {
  it('is Accounting and Admins holding Export all, nobody else', () => {
    const all = [CARD_RECEIPTS.EXPORT_ALL];
    const accounting = CARD_RECEIPTS.APPROVE_ACCOUNTING;
    expect(mayDownloadAudit({ permissions: [...all, accounting] })).toBe(true);
    expect(mayDownloadAudit({ permissions: all })).toBe(false); // Export all alone, without the Accounting approval
    expect(mayDownloadAudit({ role: 'accounting', permissions: all })).toBe(false); // a role's name decides nothing
    expect(mayDownloadAudit({ permissions: [CARD_RECEIPTS.EXPORT, accounting] })).toBe(false);
    expect(mayDownloadAudit(null)).toBe(false);
  });
});

describe('the period', () => {
  it('needs real days in order, at most five years, and a known bank', () => {
    expect(auditChoiceProblem({ from: '2026-01-01', to: '2026-12-31', bank: '' })).toBe('');
    expect(auditChoiceProblem({ from: '2026-02-30', to: '2026-12-31', bank: '' })).toMatch(/first and last day/);
    expect(auditChoiceProblem({ from: '2026-12-31', to: '2026-01-01', bank: '' })).toMatch(/on or before/);
    expect(auditChoiceProblem({ from: '2020-01-01', to: '2026-12-31', bank: '' })).toMatch(/five years/);
    expect(auditChoiceProblem({ from: '2026-01-01', to: '2026-12-31', bank: 'visa' as never })).toMatch(/Amex/);
    expect(cleanAuditChoice({ from: '2026-01-01', to: '2026-03-31', bank: 'encore', includeVoided: 'yes' }))
      .toEqual({ from: '2026-01-01', to: '2026-03-31', bank: 'encore', includeVoided: false });
    expect(cleanAuditChoice({ from: 'x' })).toBeNull();
  });
  it('offers this tax year and this quarter', () => {
    expect(auditQuickPeriods('2026-12-09')).toEqual({
      year: { from: '2026-01-01', to: '2026-12-31', label: 'Tax year 2026' },
      quarter: { from: '2026-10-01', to: '2026-12-31', label: 'Q4 2026' }
    });
    expect(auditQuickPeriods('2027-02-14').quarter).toEqual({ from: '2027-01-01', to: '2027-03-31', label: 'Q1 2027' });
  });
  it('names the ZIPs by the period and the bank', () => {
    expect(auditPeriodKey('2026-01-01', '2026-12-31')).toBe('2026');
    expect(auditPeriodKey('2026-10-01', '2026-12-31')).toBe('2026-Q4');
    expect(auditPeriodKey('2026-11-01', '2026-11-30')).toBe('2026-11-01_2026-11-30');
    expect(auditZipName({ from: '2026-01-01', to: '2026-12-31', bank: '' }, 1, 1)).toBe('receipts-2026-amex-encore.zip');
    expect(auditZipName({ from: '2026-10-01', to: '2026-12-31', bank: 'amex' }, 2, 3)).toBe('receipts-2026-Q4-amex-part-2-of-3.zip');
  });
});

describe('names inside the ZIP', () => {
  it('keeps only what every computer accepts', () => {
    expect(safeNamePart('A/B: "C" <D>|E?*')).toBe('A B C D E');
    expect(safeNamePart('Inchin’s Bamboo Garden – Bellevue.')).toBe("Inchin's Bamboo Garden - Bellevue");
    expect(safeNamePart('x'.repeat(80))).toHaveLength(60);
  });
  it('writes amounts with two decimals and no $', () => {
    expect(auditAmount(12345)).toBe('123.45');
    expect(auditAmount(-5820)).toBe('-58.20');
    expect(auditAmount(7)).toBe('0.07');
  });
  it('puts files by bank, then month; voided ones under Voided', () => {
    expect(auditFolder({ issuer: 'amex', date: '2026-11-05' })).toBe('Amex/2026-11');
    expect(auditFolder({ issuer: 'encore', date: '2026-12-01', voided: { reason: 'x' } })).toBe('Voided/Encore/2026-12');
    expect(auditFileStem(expense(1), 1)).toBe('2026-11-05 MARU92069 Mayuri Bakery 123.45');
    expect(auditFileStem(expense(1), 3)).toBe('2026-11-05 MARU92069 Mayuri Bakery 123.45 (3)');
  });
  it('only reads files the app keeps privately', () => {
    expect(auditKeyOf(file(1))).toBe(key(1));
    expect(auditKeyOf('https://res.cloudinary.com/x/CardReceipts/a.jpg')).toBe('');
  });
});

describe('the plan', () => {
  const sizes = new Map([[key(1), 100], [key(2), 200], [key(3, 'pdf'), 300], [key(4), 50], [key(5), 80]]);

  it('lists every file once, with the payment’s other files numbered, in ZIPs that stay under the limit', () => {
    const plan = planAudit([
      expense(1, { moreReceipts: [file(3, 'pdf')] }),
      expense(2, { id: 'e2', date: '2026-11-01', merchant: 'Home Depot', cents: 120410 }),
      expense(4, { id: 'e4', issuer: 'encore', date: '2026-11-12', merchant: 'Shell', cents: 6402, cardLabel: 'PATH3992' })
    ], sizes, { partBytes: 450 });
    expect(plan.entries.map((e) => [e.path, e.part])).toEqual([
      ['Amex/2026-11/2026-11-01 MARU92069 Home Depot 1204.10.jpg', 1],
      ['Amex/2026-11/2026-11-05 MARU92069 Mayuri Bakery 123.45.jpg', 1],
      ['Amex/2026-11/2026-11-05 MARU92069 Mayuri Bakery 123.45 (2).pdf', 2],
      ['Encore/2026-11/2026-11-12 PATH3992 Shell 64.02.jpg', 2]
    ]);
    expect(plan.parts).toEqual([{ n: 1, files: 2, bytes: 300 }, { n: 2, files: 2, bytes: 350 }]);
    expect(plan).toMatchObject({ receipts: 3, files: 4, bytes: 650, noFile: 0 });
    const mayuri = plan.rows.find((r) => r.Description === 'MAYURI BAKERY')!;
    expect(mayuri.File).toBe('Amex/2026-11/2026-11-05 MARU92069 Mayuri Bakery 123.45.jpg\nAmex/2026-11/2026-11-05 MARU92069 Mayuri Bakery 123.45 (2).pdf');
    expect(mayuri.ZIP).toBe('1, 2');
    expect(rowsWithZipNames([mayuri], { from: '2026-01-01', to: '2026-12-31', bank: '' }, 2)[0]!.ZIP)
      .toBe('receipts-2026-amex-encore-part-1-of-2.zip\nreceipts-2026-amex-encore-part-2-of-2.zip');
  });

  it('gives two charges with the same name each their own file', () => {
    const plan = planAudit([expense(1), expense(2, { id: 'e2' })], sizes);
    expect(plan.entries.map((e) => e.path)).toEqual([
      'Amex/2026-11/2026-11-05 MARU92069 Mayuri Bakery 123.45.jpg',
      'Amex/2026-11/2026-11-05 MARU92069 Mayuri Bakery 123.45 [2].jpg'
    ]);
  });

  it('keeps a row for every charge with no file, and says why', () => {
    const plan = planAudit([
      expense(10, { receiptUrl: '', lostReason: 'left at site', merchant: 'Uber Eats' }),
      expense(11, { receiptUrl: '', statementKind: 'fee', merchant: 'Annual fee' }),
      expense(12, { receiptUrl: '', statementKind: 'refund', merchant: 'Costco', cents: -5820 }),
      expense(13, { receiptUrl: '', status: 'missing', merchant: 'Lowes' }),
      expense(14, { receiptUrl: 'https://res.cloudinary.com/x/CardReceipts/a.jpg', merchant: 'Old' }),
      expense(15, { receiptUrl: file(99), merchant: 'Gone' })
    ], sizes);
    expect(plan.entries).toEqual([]);
    expect(plan.noFile).toBe(6);
    expect(plan.parts).toEqual([{ n: 1, files: 0, bytes: 0 }]);
    expect(Object.fromEntries(plan.rows.map((r) => [r.Description, r.File]))).toEqual({
      'UBER EATS': 'No file · Lost receipt: left at site',
      'ANNUAL FEE': 'No file · bank fee',
      COSTCO: 'No file · refund on the statement',
      LOWES: 'No file · receipt missing',
      OLD: 'No file · not in storage',
      GONE: 'No file · not in storage'
    });
  });

  it('leaves voided receipts out unless asked, then puts them under Voided with the reason', () => {
    const voided = expense(5, { voided: { at: '2026-11-06', by: 'x', reason: 'charged twice' } });
    expect(planAudit([voided], sizes).receipts).toBe(0);
    const plan = planAudit([voided], sizes, { includeVoided: true });
    expect(plan.entries[0]!.path).toBe('Voided/Amex/2026-11/2026-11-05 MARU92069 Mayuri Bakery 123.45.jpg');
    expect(plan.rows[0]!.Voided).toBe('Yes: charged twice');
  });

  it('says what it holds', () => {
    expect(auditSummaryLines({ receipts: 2140, files: 2310, bytes: 1150 * 1024 * 1024, noFile: 46, parts: 3 })).toEqual({
      count: '2,140 receipts · 2,310 files',
      size: 'About 1.1 GB, in 3 ZIPs of up to 500 MB',
      noFile: '46 charges have no file (lost receipts, fees, refunds) and are listed in the Excel'
    });
    expect(auditSummaryLines({ receipts: 1, files: 0, bytes: 0, noFile: 1, parts: 1 }).size).toBe('No files in this period');
  });
});

describe('the index’s bank totals', () => {
  const sizes = new Map([[key(1), 10], [key(2), 10], [key(3), 10], [key(4), 10], [key(5), 10]]);
  const pick = (rows: Array<Record<string, string | number>>) => rows.map((r) => [r['Transaction Date'], r['Spent Amount'], r.Bank, r.File ?? '']);

  it('adds a total after each bank, then one for both, worked in cents, and leaves voided receipts out of them', () => {
    const plan = planAudit([
      expense(1, { cents: 10 }),
      expense(2, { id: 'e2', date: '2026-11-06', cents: 20 }),
      expense(3, { id: 'e3', date: '2026-11-07', cents: -5820, statementKind: 'refund', receiptUrl: '' }),
      expense(4, { id: 'e4', issuer: 'encore', cents: 6402 }),
      expense(5, { id: 'e5', cents: 99999, voided: { at: '2026-11-06', by: 'x', reason: 'charged twice' } })
    ], sizes, { includeVoided: true });
    const rows = withBankTotals(plan.rows);
    expect(rows).toHaveLength(plan.rows.length + 3);
    expect(pick(rows.filter((r) => String(r['Transaction Date']).endsWith('total')))).toEqual([
      ['Amex total', -57.9, 'Amex', '3 charges; voided receipts not counted'],
      ['Encore total', 64.02, 'Encore', '1 charge; voided receipts not counted'],
      ['Amex and Encore total', 6.12, '', '4 charges; voided receipts not counted']
    ]);
    // 0.10 + 0.20 is 0.30 here, never 0.30000000000000004.
    expect(withBankTotals(planAudit([expense(1, { cents: 10 }), expense(2, { id: 'e2', cents: 20 })], sizes).rows).at(-1)!['Spent Amount']).toBe(0.3);
    expect(rows.at(-1)!.Voided).toBe('Yes: charged twice');
    expect(rows.indexOf(rows.find((r) => r['Transaction Date'] === 'Encore total')!)).toBeLessThan(rows.length - 2);
  });

  it('has one total for one bank, and none for an empty period', () => {
    const rows = withBankTotals(planAudit([expense(1), expense(2, { id: 'e2' })], sizes).rows);
    expect(pick(rows.slice(-1))).toEqual([['Amex total', 246.9, 'Amex', '2 charges']]);
    expect(withBankTotals([])).toEqual([]);
  });
});
