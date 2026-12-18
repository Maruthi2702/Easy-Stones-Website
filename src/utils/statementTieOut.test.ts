import { describe, it, expect } from 'vitest';
import { tieOutOf, reasonText, actionFor, LEFT_OUT_LISTED } from './statementTieOut.ts';
import { parseScope, scopeLabel, scopeKey, isNoStatement } from './statementScope.ts';

const line = (cents: number, status: string, expenseId: string | null = null, description = 'SHOP') => ({ cents, description, expenseId, status });

describe('the statement scope', () => {
  it('is nothing when neither is sent, a problem when one is wrong', () => {
    expect(parseScope('', '')).toEqual({ scope: null });
    expect(parseScope(undefined, undefined)).toEqual({ scope: null });
    expect(parseScope('2026-11', 'amex')).toEqual({ scope: { issuer: 'amex', month: '2026-11' } });
    expect(parseScope('none', 'encore')).toEqual({ scope: { issuer: 'encore', month: 'none' } });
    expect(parseScope('2026-11', '')).toEqual({ scope: { issuer: '', month: '2026-11' } });
    expect(parseScope('none', undefined)).toEqual({ scope: { issuer: '', month: 'none' } });
    expect(parseScope('2026-11', 'visa').problem).toMatch(/Amex or Encore/);
    expect(parseScope('2026-13', 'amex').problem).toMatch(/YYYY-MM/);
    expect(parseScope('', 'amex').problem).toMatch(/YYYY-MM/);
  });
  it('words and keys the pick', () => {
    expect(scopeLabel({ issuer: 'amex', month: '2026-11' })).toBe('Amex · November 2026 statement');
    expect(scopeLabel({ issuer: '', month: 'none' })).toBe('Both banks · not on a statement yet');
    expect(scopeLabel({ issuer: 'encore', month: 'none' })).toBe('Encore · not on a statement yet');
    expect(scopeKey({ issuer: 'amex', month: '2026-11' })).toBe('amex:2026-11');
    expect(scopeKey(null)).toBe('');
    expect(isNoStatement({ month: 'none' })).toBe(true);
  });
});

describe('what a statement month adds up to against its expenses', () => {
  const lines = [
    line(18240, 'matched', 'e1'), line(41820, 'awaiting', 'e2'), line(7410, 'missing', 'e3'),
    line(-500, 'refunded', 'e4', 'REFUND'),
    line(21240, 'unassigned'), line(30000, 'dismissed', 'gone'), line(5000, 'dismissed', 'gone2'), line(100, 'no_card'),
    line(-30000, 'no_receipt', null, 'ONLINE PAYMENT - THANK YOU'), line(-2000, 'no_receipt', null, 'AUTOPAY PAYMENT')
  ];
  const t = tieOutOf(lines, 'amex');

  it('counts card payments apart and leaves them out of the P&L', () => {
    expect(t.lines).toBe(10);
    expect(t.payments).toEqual({ count: 2, cents: -32000 });
    expect(t.statement).toEqual({ count: 8, cents: 18240 + 41820 + 7410 - 500 + 21240 + 30000 + 5000 + 100 });
  });
  it('separates the lines an expense answers from the rest, and counts a removed Missing row as left out', () => {
    expect(t.inList).toEqual({ count: 4, cents: 18240 + 41820 + 7410 - 500 });
    expect(t.leftOut).toEqual({ count: 4, cents: 21240 + 30000 + 5000 + 100 });
    expect(t.inList.count + t.leftOut.count).toBe(t.statement.count);
    expect(t.inList.cents + t.leftOut.cents).toBe(t.statement.cents);
    expect(t.ties).toBe(false);
  });
  it('gives each reason its count, money and the status the Statements tab filters on, biggest first', () => {
    expect(t.reasons.map((r) => [r.status, r.count, r.cents])).toEqual([['dismissed', 2, 35000], ['no_card', 1, 100], ['unassigned', 1, 21240]]);
    expect(t.reasons[0]!.text).toMatch(/Removed by Accounting/);
  });
  it('ties when every non-payment line has an expense', () => {
    const ok = tieOutOf([line(100, 'matched', 'a'), line(-50, 'no_receipt', null, 'ONLINE PAYMENT - THANK YOU')], 'encore');
    expect(ok).toMatchObject({ ties: true, reasons: [], leftOut: { count: 0, cents: 0 }, payments: { count: 1, cents: -50 } });
  });
  it('a Missing line with no expense is a card nobody holds', () => {
    expect(reasonText('missing', 'amex')).toMatch(/nobody holds/);
  });
  it('words the start day by the bank', () => {
    expect(reasonText('before_start', 'amex')).toMatch(/Oct 26/);
    expect(reasonText('before_start', 'encore')).toMatch(/Oct 13/);
  });
});

describe('flagging the left-out lines so accounting can act (2026-12-11)', () => {
  const held = (cents: number, status: string, o: Record<string, unknown> = {}) => ({ cents, description: 'APPLE.COM/BILL', expenseId: null, status, reference: `r${cents}`, date: '2026-11-23', cardId: 'c1', cardLabel: 'CHRI91608', holderId: '', ...o });
  it('a charge on a card nobody holds is “assign”, one on a card with no set-up is “setup”, the rest are “show”', () => {
    expect(actionFor({ status: 'missing', cardId: 'c1', holderId: '' })).toBe('assign');
    expect(actionFor({ status: 'unassigned', cardId: 'c1', holderId: '' })).toBe('assign');
    expect(actionFor({ status: 'no_card', cardId: null, holderId: '' })).toBe('setup');
    expect(actionFor({ status: 'missing', cardId: 'c1', holderId: 'u1' })).toBe('show');
    expect(actionFor({ status: 'dismissed', cardId: 'c1', holderId: '' })).toBe('show');
    expect(actionFor({ status: 'before_start', cardId: 'c1', holderId: '' })).toBe('show');
  });
  it('lists each left-out line with its card and action, oldest first, never the matched ones or the payments', () => {
    const t = tieOutOf([
      held(99, 'missing', { date: '2026-11-23' }), held(500, 'missing', { date: '2026-11-02', holderId: 'u9', cardLabel: 'MARU92069' }),
      { cents: 4000, description: 'SHOP', expenseId: 'e1', status: 'matched' }, { cents: -300, description: 'ONLINE PAYMENT - THANK YOU', expenseId: null, status: 'no_receipt' }
    ], 'amex');
    expect(t.leftOutLines.map((l) => [l.date, l.cents, l.cardLabel, l.action])).toEqual([['2026-11-02', 500, 'MARU92069', 'show'], ['2026-11-23', 99, 'CHRI91608', 'assign']]);
  });
  it('splits “nobody holds the card” from “it has a holder” in the reasons', () => {
    const t = tieOutOf([held(99, 'missing'), held(500, 'missing', { holderId: 'u9' })], 'amex');
    expect(t.reasons).toHaveLength(2);
    expect(t.reasons.find((r) => r.noHolder)!.text).toMatch(/nobody holds/);
    expect(t.reasons.find((r) => !r.noHolder)!.text).toMatch(/has a holder/);
  });
  it('lists at most LEFT_OUT_LISTED lines', () => {
    const many = Array.from({ length: LEFT_OUT_LISTED + 7 }, (_, i) => held(100 + i, 'missing'));
    const t = tieOutOf(many, 'amex');
    expect(t.leftOut.count).toBe(LEFT_OUT_LISTED + 7);
    expect(t.leftOutLines).toHaveLength(LEFT_OUT_LISTED);
  });
});
