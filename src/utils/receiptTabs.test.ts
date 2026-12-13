import { describe, expect, it } from 'vitest';
import { CARD_RECEIPTS as P } from './cardReceipts.ts';
import { mayManageCards, mayUseCards, mayUseStatements } from './receiptTabs.ts';

const has = (...permissions: string[]) => ({ permissions });

describe('Statements and Cards are a switch each', () => {
  it('Statements opens with the Amex check switch, whatever the role', () => {
    expect(mayUseStatements(has(P.STATEMENTS))).toBe(true);
    expect(mayUseStatements(has(P.VIEW_ALL, P.MANAGE_CARDS, P.VIEW_CARDS))).toBe(false);
  });

  it('Cards opens with View cards or Manage cards, and View all does not open it', () => {
    expect(mayUseCards(has(P.VIEW_CARDS))).toBe(true);
    expect(mayUseCards(has(P.MANAGE_CARDS))).toBe(true);
    expect(mayUseCards(has(P.VIEW_ALL))).toBe(false);
    expect(mayUseCards(has(P.STATEMENTS))).toBe(false);
  });

  it('changing a card needs Manage cards', () => {
    expect(mayManageCards(has(P.MANAGE_CARDS))).toBe(true);
    expect(mayManageCards(has(P.VIEW_CARDS))).toBe(false);
  });

  it('nobody, no tabs', () => {
    expect(mayUseStatements(null)).toBe(false);
    expect(mayUseCards(undefined)).toBe(false);
    expect(mayManageCards(null)).toBe(false);
  });
});
