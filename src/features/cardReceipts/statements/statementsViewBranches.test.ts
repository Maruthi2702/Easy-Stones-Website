// The Statements tab's small word and list rules: the corners the screens' own tests don't walk through.
import { describe, expect, it } from 'vitest';
import { holderCounts, holderOfLine, monthPeriodOf, personOptions, shortDayRange, statusKeyOf, unsetCardsNote, visibleLines } from './statementsView';

describe('statementsView corners', () => {
  it('words a short day range for none, one day, one month and two months', () => {
    expect(shortDayRange('', '2026-10-29')).toBe('');
    expect(shortDayRange('2026-10-26', '')).toBe('Oct 26');
    expect(shortDayRange('2026-10-26', '2026-10-26')).toBe('Oct 26');
    expect(shortDayRange('2026-10-26', '2026-10-29')).toBe('Oct 26 – 29');
    expect(shortDayRange('2026-10-30', '2026-11-02')).toBe('Oct 30 – Nov 2');
  });

  it('says one card or several, per bank', () => {
    expect(unsetCardsNote(1, 'amex')).toBe('1 Amex card not set up');
    expect(unsetCardsNote(2, 'encore')).toBe('2 Encore cards not set up');
  });

  it('names a line holder by the holder we know, else the bank’s name, else nothing', () => {
    expect(holderOfLine({ holderName: 'Maria', cardMember: 'M LOPEZ' } as never)).toBe('Maria');
    expect(holderOfLine({ holderName: '', cardMember: 'M LOPEZ' } as never)).toBe('M LOPEZ');
    expect(holderOfLine({ holderName: '', cardMember: '' } as never)).toBe('');
    expect(holderCounts([{ holderName: '', cardMember: '' }, { holderName: 'B', cardMember: '' }, { holderName: 'A', cardMember: '' }, { holderName: 'B', cardMember: '' }] as never))
      .toEqual([{ name: 'A', count: 1 }, { name: 'B', count: 2 }]);
  });

  it('keys a line by its expense status when the expense is one of the four, else by its own', () => {
    expect(statusKeyOf({ status: 'matched', expenseStatus: 'approved' })).toBe('approved');
    expect(statusKeyOf({ status: 'matched', expenseStatus: 'voided' as never })).toBe('matched');
    expect(statusKeyOf({ status: 'awaiting', expenseStatus: '' as never })).toBe('waiting');
    expect(statusKeyOf({ status: 'awaiting', expenseStatus: null })).toBe('waiting');
    expect(statusKeyOf({ status: 'missing', expenseStatus: 'approved' })).toBe('missing');
  });

  it('searches every text field, even one that is missing', () => {
    const base = { description: '', cardMember: '', holderName: '', cardLabel: '', digits: '', reference: '', cityState: '', issuer: 'amex', holderId: 'u1', status: 'missing' };
    const lines = [{ ...base, description: 'SHELL OIL' }, { ...base, reference: 'REF9', description: undefined }, { ...base, cityState: undefined, description: 'other' }] as never[];
    expect(visibleLines(lines, { search: 'shell', status: 'all' }).rows).toHaveLength(1);
    expect(visibleLines(lines, { search: 'ref9', status: 'all' }).rows).toHaveLength(1);
    expect(visibleLines(lines, { search: '', status: 'all' }).rows).toHaveLength(3);
  });

  it('offers active people only, replacing a card at the picked bank, A–Z, with a blank first', () => {
    const people = [
      { id: 'b', name: 'Bea', active: true, card: 'BEA11111', encoreCard: '', role: 'sales_rep', location: 'Seattle' },
      { id: 'a', name: 'Al', active: true, card: '', encoreCard: 'AL2222', role: 'manager', location: '' },
      { id: 'c', name: 'Cy', active: false, card: '', encoreCard: '', role: 'x', location: '' }
    ] as never[];
    const amex = personOptions(people);
    expect(amex.map((o) => o.label)).toEqual(['Leave it for now', 'Al', 'Bea']);
    expect(amex[1].description).toBe('manager');
    expect(amex[2].description).toBe('Has card BEA11111: it is replaced');
    const encore = personOptions(people, 'encore');
    expect(encore[1].description).toBe('Has card AL2222: it is replaced');
    expect(encore[2].description).toBe('sales rep · Seattle');
  });
});

describe('monthPeriodOf (an Encore file over two statements)', () => {
  const file = { periodFrom: '2026-10-13', periodTo: '2026-12-13', summary: { cycles: [{ day: '2026-11-16' }, { day: '2026-12-14' }] } };
  it('is the lines on the month, not the whole file’s range', () => {
    expect(monthPeriodOf([file], ['2026-11-02', '2026-10-13', '2026-11-14'])).toEqual({ from: '2026-10-13', to: '2026-11-14' });
  });
  it('has no period without lines (an upload filed here may have had all its lines moved), and an Amex file keeps its upload’s', () => {
    expect(monthPeriodOf([file], [])).toBeNull();
    expect(monthPeriodOf([{ periodFrom: '2026-11-15', periodTo: '2026-12-06' }], [])).toBeNull();
    expect(monthPeriodOf([{ periodFrom: '2026-10-30', periodTo: '2026-11-27' }], ['2026-11-02'])).toEqual({ from: '2026-10-30', to: '2026-11-27' });
  });
  it('is not the period of an upload whose lines were moved to another month', () => {
    const moved = { periodFrom: '2026-11-15', periodTo: '2026-12-13', summary: { cycles: [{ day: '2026-12-14' }] } };
    const kept = { periodFrom: '2026-10-13', periodTo: '2026-11-16', summary: { cycles: [{ day: '2026-11-16' }] } };
    expect(monthPeriodOf([kept, moved], ['2026-10-13', '2026-11-16'])).toEqual({ from: '2026-10-13', to: '2026-11-16' });
  });
});
