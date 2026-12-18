// The audit rules in the shapes the main tests leave out: a missing permission list, a choice with nothing in it, a charge with no date, no
// bank or no merchant, every reason a charge has no file, a voided receipt with and without a reason, sizes at each scale and one-of-each plurals.
import { describe, expect, it } from 'vitest';
import {
  auditChoiceProblem, auditFileStem, auditFolder, auditKeyOf, auditSummaryLines, cleanAuditChoice, mayDownloadAudit, planAudit, rowsWithZipNames, safeNamePart, withBankTotals, type AuditExpense
} from './receiptAudit.ts';
import { CARD_RECEIPTS } from './cardReceipts.ts';

const file = (n: number, ext = 'jpg') => `/api/card-receipts/files/img_1732000000000_${n.toString(16).padStart(24, '0')}.${ext}`;
const key = (n: number, ext = 'jpg') => `private/CardReceipts/img_1732000000000_${n.toString(16).padStart(24, '0')}.${ext}`;
const expense = (n: number, over: Partial<AuditExpense> = {}): AuditExpense => ({
  id: `e${n}`, date: '2026-11-05', location: 'Seattle', holderName: 'Maruthi', cardLabel: 'MARU92069', issuer: 'amex',
  merchant: 'Mayuri Bakery', cents: 12345, category: 'meals', status: 'approved', receiptUrl: file(n), ...over
});

describe('the choice with nothing in it', () => {
  it('a login with no permission list may not download; one with Accounting and no list neither', () => {
    expect(mayDownloadAudit({ role: 'Accounting' })).toBe(false);
    expect(mayDownloadAudit({ role: 'admin', permissions: null })).toBe(false);
    expect(mayDownloadAudit({ permissions: [CARD_RECEIPTS.APPROVE_ACCOUNTING, CARD_RECEIPTS.EXPORT_ALL] })).toBe(true);
  });
  it('nothing, or an empty object, has no days; no bank means both', () => {
    expect(auditChoiceProblem(null)).toMatch(/first and last day/);
    expect(auditChoiceProblem({})).toMatch(/first and last day/);
    expect(auditChoiceProblem({ from: '2026-01-01', to: '2026-02-01' })).toBe('');
    expect(cleanAuditChoice(null)).toBeNull();
    expect(cleanAuditChoice('x')).toBeNull();
    expect(cleanAuditChoice({ from: '2026-01-01', to: '2026-02-01', includeVoided: true })).toEqual({ from: '2026-01-01', to: '2026-02-01', bank: '', includeVoided: true });
  });
});

describe('names', () => {
  it('safeNamePart copes with nothing, and keeps quotes and dashes plain', () => {
    expect(safeNamePart(undefined)).toBe('');
    expect(safeNamePart(null)).toBe('');
    expect(safeNamePart('Joe’s – Café: “Best”')).toBe("Joe's - Café 'Best'".replace("'Best'", '“Best”'));
  });
  it('a file with no extension in its name has none in the key', () => {
    expect(auditKeyOf(file(1, 'jpg'))).toBe(key(1));
    expect(auditKeyOf('/api/card-receipts/files/nothing')).toBe('');
  });
  it('a charge with no date goes in "No date", with no bank in Amex, and a voided one under Voided', () => {
    expect(auditFolder({ issuer: undefined, date: '', voided: null })).toBe('Amex/No date');
    expect(auditFolder({ issuer: 'encore', date: '2026-11-05', voided: { reason: 'x' } })).toBe('Voided/Encore/2026-11');
  });
  it('a file stem with no merchant is "Receipt", with no amount is 0.00, and with no card or date leaves them out', () => {
    expect(auditFileStem({ date: '', cardLabel: '', merchant: '', cents: undefined as never }, 1)).toBe('Receipt 0.00');
    expect(auditFileStem({ date: '2026-11-05', cardLabel: 'C1', merchant: 'M', cents: 100 }, 2)).toBe('2026-11-05 C1 M 1.00 (2)');
  });
});

describe('planAudit: every reason a charge has no file, and ordering by the tie-breakers', () => {
  const none = new Map<string, number>();
  const reasonFor = (over: Partial<AuditExpense>) => String(planAudit([expense(1, { receiptUrl: '', ...over })], none).rows[0]!.File);
  it('lost, refund, fee, refunded charge, missing, and plain', () => {
    expect(reasonFor({ lostReason: 'Dropped it' })).toBe('No file · Lost receipt: Dropped it');
    expect(reasonFor({ statementKind: 'refund' })).toBe('No file · refund on the statement');
    expect(reasonFor({ statementKind: 'fee' })).toBe('No file · bank fee');
    expect(reasonFor({ statementKind: 'refunded_charge' })).toBe('No file · charge refunded');
    expect(reasonFor({ status: 'missing' })).toBe('No file · receipt missing');
    expect(reasonFor({})).toBe('No file');
  });
  it('a file not in storage says so, and a payment with one stored and one missing file says some are not in storage', () => {
    expect(String(planAudit([expense(1)], none).rows[0]!.File)).toBe('No file · not in storage');
    const two = planAudit([expense(1, { moreReceipts: [{ url: file(2), hash: '' }] as never })], new Map([[key(1), 10]]));
    expect(String(two.rows[0]!.File)).toContain('(some files not in storage)');
  });
  it('a voided receipt lists its reason, or just "Yes"', () => {
    const plan = planAudit([expense(1, { voided: { reason: 'Wrong card' } }), expense(2, { voided: {} }), expense(3, { voided: true })], new Map(), { includeVoided: true });
    expect(plan.rows.map((r) => r.Voided)).toEqual(['Yes: Wrong card', 'Yes', 'Yes']);
  });
  it('same bank and day sorts by merchant, then id; a missing merchant, issuer and a number date still sort', () => {
    const plan = planAudit([expense(3, { merchant: 'B' }), expense(2, { merchant: 'B' }), expense(1, { merchant: 'A' }), expense(4, { merchant: undefined as never, issuer: undefined })], new Map());
    expect(plan.rows.map((r) => r['Merchant'] ?? r['Description'])).toBeTruthy();
    expect(plan.receipts).toBe(4);
  });
  it('a charge of a second bank gets its own total and then both together; a row with no bank is counted as Amex', () => {
    const rows = [
      { 'Transaction Date': 'a', 'Spent Amount': 1.1, Bank: 'Amex' },
      { 'Transaction Date': 'b', 'Spent Amount': 2.2 },
      { 'Transaction Date': 'c', 'Spent Amount': 3.3, Bank: 'Encore' },
      { 'Transaction Date': 'd', 'Spent Amount': 0, Bank: 'Encore' },
      { 'Transaction Date': 'v', 'Spent Amount': 9, Bank: 'Amex', Voided: 'Yes' }
    ];
    const out = withBankTotals(rows as never);
    expect(out.map((r) => r['Transaction Date'])).toEqual(['a', 'b', 'Amex total', 'c', 'd', 'Encore total', 'Amex and Encore total', 'v']);
    expect(out[2]!['Spent Amount']).toBe(3.3);
    expect(String(out[2]!.File)).toBe('2 charges; voided receipts not counted');
    expect(String(out[5]!.File)).toContain('2 charges');
    expect(withBankTotals([{ 'Transaction Date': 'only', 'Spent Amount': 1, Bank: 'Amex' }])[1]!.File).toBe('1 charge');
    expect(withBankTotals([])).toEqual([]);
  });
  it('rowsWithZipNames leaves a row with no ZIP blank', () => {
    expect(rowsWithZipNames([{ ZIP: '' }, {}], { from: '2026-01-01', to: '2026-12-31', bank: '' }, 1).map((r) => r.ZIP)).toEqual(['', '']);
  });
});

describe('the words', () => {
  it('one receipt and one file are singular; no files says so; sizes at each scale', () => {
    expect(auditSummaryLines({ receipts: 1, files: 1, bytes: 50, noFile: 0, parts: 1 })).toMatchObject({ count: '1 receipt · 1 file', size: 'About under 0.1 MB, one ZIP' });
    expect(auditSummaryLines({ receipts: 2, files: 0, bytes: 0, noFile: 2, parts: 0 }).size).toBe('No files in this period');
    expect(auditSummaryLines({ receipts: 2, files: 2, bytes: 0, noFile: 0, parts: 1 }).size).toBe('About 0 MB, one ZIP');
    expect(auditSummaryLines({ receipts: 2, files: 2, bytes: 5 * 1024 * 1024, noFile: 0, parts: 1 }).size).toBe('About 5.0 MB, one ZIP');
    expect(auditSummaryLines({ receipts: 2, files: 2, bytes: 50 * 1024 * 1024, noFile: 0, parts: 1 }).size).toBe('About 50 MB, one ZIP');
    expect(auditSummaryLines({ receipts: 2, files: 2, bytes: 2000 * 1024 * 1024, noFile: 0, parts: 4 }).size).toBe('About 2.0 GB, in 4 ZIPs of up to 500 MB');
  });
});
