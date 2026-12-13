// Encore's export in the shapes the main tests leave out: holes in the sheet, a Date cell, a row with several things wrong, a file with only a header.
import { describe, expect, it } from 'vitest';
import { encoreKey, readEncoreActivity } from './encoreStatement.ts';

const HEADER = ['Posted', 'Occurred', 'Merchant Name', 'Merchant City', 'Merchant State', 'Merchant Zip Code', 'Merchant Country', 'Originating Account Name', 'Originating Account Number',
  'MCC/SIC Code', 'MCC Description', 'Original Amount', 'Original Currency Code', 'Currency Desc', 'Conversion Rate', 'Billed Amount', 'Memo', 'Debit Credit', 'Reference Number', 'Statement Cycle', 'Account Name', 'Account Number'];
const row = (o: { occurred?: unknown; merchant?: string; card?: string; amount?: unknown; flag?: string; ref?: string }) => [
  '10/15/26', o.occurred ?? '10/14/26', o.merchant ?? 'CAFE', 'NORCROSS', 'GA', '30071', 'USA', 'TEST PERSON', o.card ?? '448462******3992',
  '5812', 'EATING PLACES', o.amount ?? 5, 'USD', 'US Dollar - (840)', '1.000000000', o.amount ?? 5, 'FALSE', o.flag ?? 'D', o.ref ?? 'R', '11/16/26', 'TEST CORP', '448462******9799'];

describe('readEncoreActivity: odd sheets', () => {
  it('a hole in the sheet above the header and one below it are skipped', () => {
    const read = readEncoreActivity([undefined as never, HEADER, undefined as never, row({ ref: 'A' })]);
    expect(read.problems).toEqual([]);
    expect(read.lines).toHaveLength(1);
  });
  it('a day that arrives as a Date cell is read', () => {
    const read = readEncoreActivity([HEADER, row({ occurred: new Date('2026-10-14T12:00:00Z'), ref: 'D' })]);
    expect(read.lines[0]).toBeTruthy();
  });
  it('a row with several things wrong names them all', () => {
    const read = readEncoreActivity([HEADER, row({ occurred: 'x', amount: 'abc', flag: 'Z', merchant: '', card: '', ref: 'W' })]);
    expect(read.lines).toEqual([]);
    expect(read.problems[0]).toMatch(/Billed Amount, Debit Credit, Merchant Name/);
  });
  it('a charge with no card is refused, but a credit with no card (a payment) is read', () => {
    const bad = readEncoreActivity([HEADER, row({ card: '', amount: 9, ref: 'P' })]);
    expect(bad.problems[0]).toMatch(/card number/);
    const pay = readEncoreActivity([HEADER, row({ card: '', amount: 9, flag: 'C', ref: 'Q' })]);
    expect(pay.problems).toEqual([]);
    expect(pay.lines[0]!.digits).toBe('');
  });
  it('a file with only its header says it has no transactions', () => {
    expect(readEncoreActivity([HEADER]).problems).toEqual(['The file has no transactions under its header row.']);
    expect(readEncoreActivity([HEADER, [], ['', '']]).problems).toEqual(['The file has no transactions under its header row.']);
  });
  it('a sheet with no header at all says it is not Encore’s export', () => {
    expect(readEncoreActivity([['a', 'b']]).problems[0]).toMatch(/isn’t Encore’s transactions export/);
  });
  it('a missing optional column reads as blank (no city, no zip)', () => {
    const head = HEADER.filter((h) => h !== 'Merchant City' && h !== 'Merchant Zip Code');
    const r = row({ ref: 'N' }).filter((_, i) => i !== 3 && i !== 5);
    expect(readEncoreActivity([head, r]).lines[0]).toMatchObject({ cityState: 'GA', zip: '' });
  });
  it('the key falls back to "x" for no card and to a hash with no reference', () => {
    expect(encoreKey({ reference: 'R', digits: '', cents: 5, date: '2026-10-14', description: 'D' })).toBe('ENC-R-x-5');
    expect(encoreKey({ reference: '', digits: '1', cents: 5, date: '2026-10-14', description: 'D' })).toMatch(/^ENC-h-/);
  });
});
