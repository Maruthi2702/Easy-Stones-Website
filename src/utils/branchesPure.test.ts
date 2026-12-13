// The small branches the main tests don't reach in the receipt files' pure rules: odd file names, a missing name, a bad day,
// a one-of-each plural, each way a matched line can wait. Each assertion names the sentence a person would read.
import { describe, expect, it } from 'vitest';
import { duplicatePhotoLine, receiptFileProblem } from './receiptFile.ts';
import { daysBetween, lineStage, pacificDay, shortDay, type StageExpense } from './statementStage.ts';
import { stripWords } from '../features/cardReceipts/tieOutView.ts';
import { holderCounts, holderOfLine, shortDayRange, statusKeyOf, unsetCardsNote, visibleLines, personOptions } from '../features/cardReceipts/statements/statementsView.ts';

describe('receiptFileProblem names a file even when it has no name or no extension', () => {
  it('a nameless unknown file says "This file"', () => {
    expect(receiptFileProblem({ name: '', type: 'application/zip', size: 5 })).toMatch(/^This file isn’t a photo or a PDF/);
  });
  it('a file with no type is judged by its extension', () => {
    expect(receiptFileProblem({ name: 'scan.PDF', type: '', size: 5 })).toBe('');
    expect(receiptFileProblem({ name: 'photo.heic', type: '', size: 5 })).toBe('');
    expect(receiptFileProblem({ name: 'notes.txt', type: '', size: 5 })).toMatch(/TXT file/);
  });
  it('a nameless oversized PDF, oversized photo and empty file each say "This file"', () => {
    expect(receiptFileProblem({ name: '', type: 'application/pdf', size: 21 * 1024 * 1024 })).toMatch(/^This file is over 20 MB/);
    expect(receiptFileProblem({ name: '', type: 'image/jpeg', size: 26 * 1024 * 1024 })).toMatch(/^This file is over 25 MB/);
    expect(receiptFileProblem({ name: '', type: 'image/jpeg', size: 0 })).toMatch(/^This file is empty/);
    expect(receiptFileProblem({ name: 'a.jpg', type: 'image/jpeg', size: 0 })).toMatch(/^a\.jpg is empty/);
  });
});

describe('duplicatePhotoLine words a day, a person and a status that are not the usual', () => {
  const base = { seen: true as const, own: false, holderName: 'Dana Whitfield', merchant: 'Shop', date: '2026-10-03', cents: 1000, status: 'waiting' };
  it('a day that is not a YYYY-MM-DD stays as it is', () => {
    expect(duplicatePhotoLine({ ...base, date: 'Oct 3' })).toContain('Oct 3');
    expect(duplicatePhotoLine(base)).toContain('10-03-2026');
  });
  it('a holder with no name is "another person’s receipt"', () => {
    expect(duplicatePhotoLine({ ...base, holderName: '' })).toContain('another person’s receipt');
    expect(duplicatePhotoLine({ ...base, holderName: 'Dana Whitfield' })).toContain('Dana’s receipt');
  });
  it('a status with no words is shown as it is, and one of the receipts own is "your receipt"', () => {
    expect(duplicatePhotoLine({ ...base, own: true, status: 'weird' })).toContain('your receipt (Shop, $10.00, 10-03-2026, weird)');
  });
});

describe('statementStage handles days that are not real and every way a matched line waits', () => {
  const E = (o: Partial<StageExpense> = {}): StageExpense => ({
    day: '2026-11-05', status: 'waiting', cents: 5000, holderRole: 'sales_rep', holderName: 'Dana Whitfield', approval: null, secondApproval: null, ask: null, sentBackAt: null, ...o
  });
  it('pacificDay: empty, a plain day, a real time, a Date and a bad string', () => {
    expect(pacificDay(null)).toBe('');
    expect(pacificDay('2026-11-05')).toBe('2026-11-05');
    expect(pacificDay('2026-11-05T01:00:00Z')).toBe('2026-11-04');
    expect(pacificDay(new Date('2026-11-05T20:00:00Z'))).toBe('2026-11-05');
    expect(pacificDay('nonsense')).toBe('');
  });
  it('shortDay of a short string is empty, and daysBetween of a bad day is 0', () => {
    expect(shortDay('2026')).toBe('');
    expect(daysBetween('x', '2026-11-05')).toBe(0);
    expect(daysBetween('2026-11-01', '2026-11-05')).toBe(4);
    expect(daysBetween('2026-11-05', '2026-11-01')).toBe(0);
  });
  it('a matched line with no receipt row says it was uploaded', () => {
    expect(lineStage('matched', { date: '2026-11-05' }, null, '2026-11-06').label).toBe('Receipt uploaded');
  });
  it('a matched receipt in a state other than waiting says it was uploaded, with its day', () => {
    expect(lineStage('matched', { date: '2026-11-05' }, E({ status: 'voided' }), '2026-11-06')).toMatchObject({ label: 'Receipt uploaded', detail: 'Receipt of 11-05' });
  });
  it('an open question names the person asked, or "a manager"', () => {
    expect(lineStage('matched', { date: '2026-11-05' }, E({ ask: { toName: 'Sam', answeredAt: null } }), '2026-11-06').label).toBe('Asked Sam');
    expect(lineStage('matched', { date: '2026-11-05' }, E({ ask: { toName: '', answeredAt: null } }), '2026-11-06').label).toBe('Asked a manager');
  });
  it('a $150+ receipt waits for the Manager or Admin once Accounting has approved, and for Accounting after the second has', () => {
    const acct = { byName: 'Ann Count', at: '2026-11-06T18:00:00Z' };
    const second = { byName: 'Sam Boss', at: '2026-11-06T19:00:00Z' };
    expect(lineStage('matched', { date: '2026-11-05' }, E({ cents: 20000, approval: acct }), '2026-11-07')).toMatchObject({ label: 'Waiting for Manager or Admin', detail: 'Accounting ✓ Ann Count' });
    expect(lineStage('matched', { date: '2026-11-05' }, E({ cents: 20000, secondApproval: second }), '2026-11-07')).toMatchObject({ label: 'Waiting for Accounting', detail: 'Manager or Admin ✓ Sam Boss' });
    expect(lineStage('matched', { date: '2026-11-05' }, E({ cents: 20000, holderRole: 'manager' }), '2026-11-07').label).toBe('Waiting for Accounting, Admin');
    expect(lineStage('matched', { date: '2026-11-05' }, E({ cents: 20000, holderRole: 'manager', approval: acct }), '2026-11-07').label).toBe('Waiting for Admin');
  });
  it('a waiting receipt that needs nothing more says waiting for approval; an approved one with no approver names no one', () => {
    expect(lineStage('matched', { date: '2026-11-05' }, E({ approval: { byName: 'A', at: '2026-11-06T18:00:00Z' } }), '2026-11-07').label).toBe('Waiting for approval');
    expect(lineStage('matched', { date: '2026-11-05' }, E({ status: 'approved' }), '2026-11-07')).toMatchObject({ label: 'Approved', detail: '' });
  });
  it('a one-word holder name and a blank one both read as a name; a statement row carries no "Receipt of"', () => {
    expect(lineStage('matched', { date: '2026-11-05' }, E({ status: 'draft', holderName: 'Dana' }), '2026-11-07').detail).toBe('Dana is finishing it');
    expect(lineStage('matched', { date: '2026-11-05' }, E({ status: 'draft', holderName: ' ' }), '2026-11-07').detail).toContain('is finishing it');
    expect(lineStage('matched', { date: '2026-11-05' }, E({ status: 'voided', statementKind: 'fee' }), '2026-11-07').detail).toBe('');
  });
});

describe('the tie-out words', () => {
  const T = (o: Record<string, unknown> = {}) => ({
    lines: 10, ties: true, statement: { count: 9, cents: 9000 }, inList: { count: 9, cents: 9000 }, leftOut: { count: 0, cents: 0 }, payments: { count: 1, cents: 5000 },
    period: { from: '2026-10-30', to: '2026-11-27' }, ...o
  }) as never;
  const scope = { issuer: 'amex', month: '2026-11' } as never;
  it('a period with an odd month leaves the month blank rather than failing', () => {
    expect(stripWords(T({ period: { from: '2026-13-30', to: '2026-14-02' } }), scope).sub).toContain('30');
  });
  it('the slim strip says "is" for one card payment, "are" for several, and nothing for none', () => {
    expect(stripWords(T(), scope, 2).foot).toContain('1 card payment is not in the P&L');
    expect(stripWords(T({ payments: { count: 2, cents: 1 } }), scope, 2).foot).toContain('2 card payments are not in the P&L');
    expect(stripWords(T({ payments: { count: 0, cents: 0 } }), scope, 2).foot).not.toContain('not in the P&L.');
  });
  it('the full strip, tying, says the card payments in its sum — or not when there are none', () => {
    expect(stripWords(T(), scope).foot).toContain('+ 1 card payment');
    expect(stripWords(T({ payments: { count: 0, cents: 0 } }), scope).foot).not.toContain('card payment');
  });
  it('the full strip, not tying, shows what is left out, with and without card payments', () => {
    const left = { ties: false, leftOut: { count: 2, cents: 100 }, statement: { count: 11, cents: 9100 } };
    expect(stripWords(T(left), scope).foot).toContain('left out = 11, plus 1 card payment');
    expect(stripWords(T({ ...left, payments: { count: 0, cents: 0 } }), scope).foot).not.toContain('plus');
    expect(stripWords(T(left), scope, 1).foot).toContain('2 with no expense.');
  });
  it('with a no-line strip it says no file was uploaded', () => {
    expect(stripWords(T({ lines: 0 }), scope).empty).toBe(true);
  });
});

describe('statementsView small rules', () => {
  const L = (o: Record<string, unknown> = {}) => ({ reference: 'r', issuer: 'amex', date: '2026-11-05', description: 'X', cardMember: '', digits: '', cents: 1, kind: 'charge', cityState: '', cardId: null, cardLabel: '', holderId: '', holderName: '', expenseId: null, expenseStatus: null, status: 'missing', ...o }) as never;
  it('shortDayRange: nothing, a single day, the same month, two months', () => {
    expect(shortDayRange('', '2026-11-05')).toBe('');
    expect(shortDayRange('2026-11-05', '')).toBe('Nov 5');
    expect(shortDayRange('2026-11-05', '2026-11-05')).toBe('Nov 5');
    expect(shortDayRange('2026-11-05', '2026-11-09')).toBe('Nov 5 – 9');
    expect(shortDayRange('2026-10-30', '2026-11-02')).toBe('Oct 30 – Nov 2');
  });
  it('unsetCardsNote says one card or several', () => {
    expect(unsetCardsNote(1, 'amex')).toBe('1 Amex card not set up');
    expect(unsetCardsNote(2, 'encore')).toBe('2 Encore cards not set up');
  });
  it('the cardholder of a line falls back to the name Amex prints, then to nothing', () => {
    expect(holderOfLine(L({ holderName: 'Dana' }))).toBe('Dana');
    expect(holderOfLine(L({ cardMember: 'DANA W' }))).toBe('DANA W');
    expect(holderOfLine(L())).toBe('');
  });
  it('statusKeyOf: an awaiting line is waiting, a matched one with an odd status stays matched, others keep theirs', () => {
    expect(statusKeyOf({ status: 'awaiting', expenseStatus: null })).toBe('waiting');
    expect(statusKeyOf({ status: 'matched', expenseStatus: 'weird' })).toBe('matched');
    expect(statusKeyOf({ status: 'matched', expenseStatus: 'approved' })).toBe('approved');
    expect(statusKeyOf({ status: 'missing', expenseStatus: null })).toBe('missing');
  });
  it('a search over lines with missing parts still finds the others', () => {
    const lines = [L({ reference: 'a', description: 'CHEVRON' }), L({ reference: 'b', description: undefined, cardMember: undefined })];
    expect(visibleLines(lines, { search: 'chev', status: 'all' }).rows).toHaveLength(1);
    expect(visibleLines(lines, { search: '', status: 'all' }).rows).toHaveLength(2);
  });
  it('holderCounts skips lines with no cardholder; personOptions words a person with a card at that bank, with none, and a missing role', () => {
    expect(holderCounts([L({ holderName: 'B' }), L({ holderName: 'A' }), L({ holderName: 'B' }), L()])).toEqual([{ name: 'A', count: 1 }, { name: 'B', count: 2 }]);
    const people = [
      { id: 'u1', name: 'Zed', role: 'sales_rep', location: 'Seattle', active: true, card: 'ZED11111', encoreCard: '' },
      { id: 'u2', name: 'Amy', role: 'sales_rep', location: '', active: true, card: '', encoreCard: 'AMY22222' },
      { id: 'u3', name: 'Off', role: 'x', location: '', active: false, card: '', encoreCard: '' }
    ] as never;
    const amex = personOptions(people, 'amex');
    expect(amex.map((o) => o.label)).toEqual(['Leave it for now', 'Amy', 'Zed']);
    expect(amex[2]!.description).toBe('Has card ZED11111: it is replaced');
    expect(amex[1]!.description).toBe('sales rep');
    expect(personOptions(people, 'encore')[1]!.description).toBe('Has card AMY22222: it is replaced');
  });
});
