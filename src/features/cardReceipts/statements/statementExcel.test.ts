// @vitest-environment jsdom
// The statement download accounting closes the month with: sheet Lines (one row per bank line, card payments marked Payment, two
// total rows) and sheet Summary (totals by kind, and the bank's own figures beside them when the upload had a summary).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as XLSXReal from 'xlsx';

const written = vi.hoisted(() => ({ wb: null as unknown, file: '' }));
vi.mock('xlsx', async (orig) => {
  const actual = await orig<typeof import('xlsx')>();
  return { ...actual, writeFile: (wb: unknown, file: string) => { written.wb = wb; written.file = file; } };
});
const { writeStatementExcel } = await import('./statementExcel');

const line = (o: Record<string, unknown> = {}) => ({
  reference: 'R1', issuer: 'amex', statementMonth: 'November 2026', date: '2026-11-05', description: 'Chevron', cardMember: 'MARUTHI P', digits: '92069', cents: 1200,
  amexCategory: 'Fuel', cardLabel: 'MARU92069', holderName: 'Maruthi Ponugupati', location: 'Seattle', statusLabel: 'Approved', category: 'Fuel', subcategory: '',
  customerName: '', note: '', receipt: 'Yes', approvedBy: 'Accounting', approvedOn: '2026-11-07', receiptLink: '', kind: 'charge', ...o
}) as never;
const LINES = [
  line(),
  line({ reference: 'R2', description: 'Interest Charge on Pay Over Time Purchases', cents: 276797, kind: 'fee' }),
  line({ reference: 'R3', description: 'AMAZON REFUND', cents: -5000, kind: 'credit' }),
  line({ reference: 'R4', description: 'AUTO PAYMENT DEDUCTION', cents: -100000, kind: 'credit', cardLabel: '', holderName: '', cardMember: '' })
];
const wb = () => written.wb as XLSXReal.WorkBook;
const lines = () => XLSXReal.utils.sheet_to_json<Record<string, unknown>>(wb().Sheets.Lines!, { defval: '' });
const summary = () => XLSXReal.utils.sheet_to_json<unknown[]>(wb().Sheets.Summary!, { header: 1, defval: '' });

beforeEach(() => { written.wb = null; written.file = ''; });
afterEach(() => { vi.restoreAllMocks(); });

describe('writeStatementExcel', () => {
  it('names the file by bank and month and has the two sheets', async () => {
    await writeStatementExcel(LINES, '2026-11', 'amex', null);
    expect(written.file).toBe('amex-statement-2026-11.xlsx');
    expect(wb().SheetNames).toEqual(['Lines', 'Summary']);
    written.file = '';
    await writeStatementExcel(LINES, '2026-11', 'encore', null);
    expect(written.file).toBe('encore-statement-2026-11.xlsx');
  });

  it('every line is a row, card payments included and marked Payment, not in the P&L', async () => {
    await writeStatementExcel(LINES, '2026-11', 'amex', null);
    const rows = lines();
    expect(rows.slice(0, 4).map((r) => r.Description)).toEqual(['CHEVRON', 'INTEREST CHARGE ON PAY OVER TIME PURCHASES', 'AMAZON REFUND', 'AUTO PAYMENT DEDUCTION']);
    expect(rows[3]).toMatchObject({ 'Entry type': 'Payment', Category: 'Not in the P&L', Status: '' });
    expect(rows[1]!['Entry type']).toBe('Interest');
    expect(rows[2]!['Entry type']).toBe('Refund / credit');
    expect(rows[0]).toMatchObject({ Statement: 'November 2026', 'Transaction Date': '11-05-2026', Bank: 'Amex', 'C C Holder Name': 'MARUTHI PONUGUPATI' });
  });

  it('ends with the statement total and the P&L figure (no card payments), as money', async () => {
    await writeStatementExcel(LINES, '2026-11', 'amex', null);
    const rows = lines();
    const total = rows.find((r) => String(r.Description).includes('Total, as the bank'))!;
    const pnl = rows.find((r) => String(r.Description).includes('For the P&L'))!;
    expect(String(total.Description)).toMatch(/^4 rows · /);
    expect(total['Spent Amount']).toBeCloseTo(12 + 2767.97 - 50 - 1000, 2);
    expect(String(pnl.Description)).toMatch(/^3 rows · /);
    expect(pnl['Spent Amount']).toBeCloseTo(12 + 2767.97 - 50, 2);
  });

  it('shows amounts as money: two decimals, a minus for credits, still numbers', async () => {
    await writeStatementExcel(LINES, '2026-11', 'amex', null);
    const ws = wb().Sheets.Lines!;
    const header = Object.keys(lines()[0]!);
    const col = header.indexOf('Spent Amount');
    const at = (r: number) => ws[XLSXReal.utils.encode_cell({ r, c: col })]!;
    expect(at(1)).toMatchObject({ t: 'n', v: 12, z: '$#,##0.00;-$#,##0.00' });
    expect(at(3)).toMatchObject({ v: -50, z: '$#,##0.00;-$#,##0.00' });
  });

  it('a private receipt link becomes this site\'s full address', async () => {
    await writeStatementExcel([line({ receiptLink: '/api/card-receipts/files/a.jpg' }), line({ reference: 'R9', receiptLink: 'https://cdn.example/x.jpg' })], '2026-11', 'amex', null);
    const links = lines().slice(0, 2).map((r) => r['Receipt link']);
    expect(links).toEqual([`${window.location.origin}/api/card-receipts/files/a.jpg`, 'https://cdn.example/x.jpg']);
  });

  it('the Summary sheet adds the lines up by kind, and the P&L without card payments', async () => {
    await writeStatementExcel(LINES, '2026-11', 'amex', null);
    const s = summary();
    expect(s[0]![0]).toBe('Amex · November 2026 statement');
    const row = (label: string) => s.find((r) => r[0] === label)!;
    expect(row('Charges')).toEqual(['Charges', 1, 12]);
    expect(row('Interest')).toEqual(['Interest', 1, 2767.97]);
    expect(row('Refunds & credits')).toEqual(['Refunds & credits', 1, -50]);
    expect(row('Card payments')).toEqual(['Card payments', 1, -1000]);
    expect(row('Total, as the bank’s statement')[2]).toBeCloseTo(1729.97, 2);
    expect(row('For the P&L (expenses only, no card payments)')[2]).toBeCloseTo(2729.97, 2);
    // No bank summary was given, so no comparison block.
    expect(s.some((r) => String(r[0]).startsWith('Against '))).toBe(false);
  });

  it('with the bank\'s own summary it sets them side by side and says Same or Different', async () => {
    await writeStatementExcel(LINES, '2026-11', 'amex', { charges: 1200, interest: 276797, paymentsCredits: -105000 });
    const s = summary();
    const at = s.findIndex((r) => r[0] === 'Against Amex’s summary');
    expect(at).toBeGreaterThan(0);
    expect(s[at]).toEqual(['Against Amex’s summary', 'The lines', 'Amex says', '']);
    const rows = s.slice(at + 1);
    expect(rows.map((r) => [r[0], r[3]])).toEqual([['Charges', 'Same'], ['Interest', 'Same'], ['Payments & credits', 'Same']]);
  });

  it('flags a figure that differs from the bank\'s', async () => {
    await writeStatementExcel(LINES, '2026-11', 'amex', { charges: 1200, interest: 276797, paymentsCredits: -100000 });
    const s = summary();
    const at = s.findIndex((r) => r[0] === 'Against Amex’s summary');
    expect(s.slice(at + 1).map((r) => [r[0], r[3]])).toEqual([['Charges', 'Same'], ['Interest', 'Same'], ['Payments & credits', 'Different']]);
  });

  it('an Encore download says Encore in the comparison block', async () => {
    await writeStatementExcel(LINES, '2026-11', 'encore', { charges: 0, interest: 0, paymentsCredits: 0 });
    expect(summary().some((r) => r[0] === 'Against Encore’s summary')).toBe(true);
  });

  it('a month with no lines still writes the header, zero totals and both sheets', async () => {
    await writeStatementExcel([], '2026-11', 'amex', null);
    expect(wb().SheetNames).toEqual(['Lines', 'Summary']);
    const header = XLSXReal.utils.sheet_to_json<unknown[]>(wb().Sheets.Lines!, { header: 1 })[0]!;
    expect(header).toContain('Spent Amount');
    expect(summary().find((r) => r[0] === 'Charges')).toEqual(['Charges', 0, 0]);
  });
});
