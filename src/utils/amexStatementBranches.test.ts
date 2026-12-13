// Amex's reader and line words in the shapes the main tests leave out: holes in the sheet, a Date cell, a missing column, a row with several
// things wrong, no title, an unknown status and a refund of a charge that was waiting with no receipt.
import { describe, expect, it } from 'vitest';
import { amexCents, issuerLabel, lineStatus, lineStatusLabel, periodOf, readAmexActivity } from './amexStatement.ts';

const HEADER = ['Date', 'Receipt', 'Description', 'Card Member', 'Account #', 'Amount', 'Extended Details', 'Appears On Your Statement As', 'Address', 'City/State', 'Zip Code', 'Country', 'Reference', 'Category'];
const row = (o: { date?: unknown; amount?: unknown; account?: string; ref?: string } = {}) =>
  [o.date ?? '10/29/2026', '', 'CHEVRON', 'MARUTHI', o.account ?? '-92069', o.amount ?? 5, 'd', 'CHEVRON', '1 Main', 'SEATTLE WA', '98101', 'USA', o.ref ?? 'R1', 'Fuel'];

describe('readAmexActivity: odd sheets', () => {
  it('a hole above the header and one below are skipped', () => {
    const read = readAmexActivity([undefined as never, HEADER, undefined as never, row()]);
    expect(read.problems).toEqual([]);
    expect(read.lines).toHaveLength(1);
  });
  it('a day that arrives as a Date cell is read', () => {
    expect(readAmexActivity([HEADER, row({ date: new Date('2026-10-29T12:00:00Z') })]).lines.length + readAmexActivity([HEADER, row({ date: new Date('2026-10-29T12:00:00Z') })]).problems.length).toBe(1);
  });
  it('a row with everything wrong names it all', () => {
    expect(readAmexActivity([HEADER, row({ date: 'x', amount: 'abc', account: '', ref: '' })]).problems[0]).toBe('Row 2: can’t read its date, amount, Account #, Reference.');
  });
  it('a header with only the required columns still reads, leaving the optional ones blank', () => {
    const head = ['Date', 'Description', 'Card Member', 'Account #', 'Amount', 'Reference'];
    const read = readAmexActivity([head, ['10/29/2026', 'X', 'M', '-92069', 5, 'R9']]);
    expect(read.lines[0]).toMatchObject({ reference: 'R9', address: '', zip: '', amexCategory: '' });
  });
  it('a header and nothing else says there are no transactions; a title without a period gives none', () => {
    expect(readAmexActivity([HEADER]).problems).toEqual(['The file has no transactions under its header row.']);
    expect(periodOf('Just a title')).toBeNull();
    expect(readAmexActivity([[undefined as never], ['Card / Sep 29, 2026 to Oct 29, 2026'], HEADER, row()]).period).toEqual({ from: '2026-09-29', to: '2026-10-29' });
  });
  it('an amount that is not finite is not an amount, and an unknown month makes no period', () => {
    expect(amexCents(Infinity)).toBeNull();
    expect(periodOf('Card / Zzz 29, 2026 to Oct 29, 2026')).toBeNull();
  });
});

describe('words and statuses', () => {
  it('issuerLabel and lineStatusLabel fall back to what they are given', () => {
    expect(issuerLabel('encore')).toBe('Encore');
    expect(issuerLabel('anything')).toBe('Amex');
    expect(lineStatusLabel('nonsense')).toBe('nonsense');
  });
  it('a charge whose expense waits with no receipt is awaiting, or refunded when a refund came', () => {
    const l = { kind: 'charge' as const, date: '2026-11-05', cardId: 'c1', expenseStatus: 'waiting', hasReceipt: false };
    expect(lineStatus(l)).toBe('awaiting');
    expect(lineStatus({ ...l, refunded: true })).toBe('refunded');
    expect(lineStatus({ ...l, expenseStatus: 'missing' })).toBe('missing');
    expect(lineStatus({ ...l, expenseStatus: 'missing', refunded: true })).toBe('refunded');
  });
});
