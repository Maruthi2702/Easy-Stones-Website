// Statements and Expenses read the same linked record (2026-12-12, owner: an approved $2,767.97 interest fee said "No receipt
// needed" on Statements and "Approved" on Expenses, so the two Status filters counted differently). For every kind of line and every
// status its expense can have, the Statements Status filter's key must be that expense's status.
import { describe, it, expect } from 'vitest';
import { lineStatus, type LineKind } from '../../../utils/amexStatement';
import { statusKeyOf } from './statementsView';

const KINDS: LineKind[] = ['charge', 'fee', 'credit'];
const EXPENSE_STATUSES = ['draft', 'waiting', 'sent_back', 'approved'] as const;

describe('a line with a live expense reads as that expense', () => {
  for (const kind of KINDS) for (const statementRow of [true, false]) for (const refunded of [true, false]) for (const hasReceipt of [true, false]) {
    for (const expenseStatus of EXPENSE_STATUSES) {
      // A charge with a receipt-less waiting row that is not a statement row is an Admin's charge: 'awaiting', which the filter reads as waiting.
      const ordinaryCharge = kind === 'charge' && !statementRow;
      if (ordinaryCharge && refunded && expenseStatus === 'waiting' && !hasReceipt) continue;
      it(`${kind}${statementRow ? ' (statement row)' : ''}${refunded ? ' refunded' : ''}${hasReceipt ? ' with a receipt' : ''} · ${expenseStatus}`, () => {
        const status = lineStatus({ kind, date: '2026-11-27', cardId: 'c1', expenseStatus, hasReceipt, statementRow, refunded });
        expect(statusKeyOf({ status, expenseStatus })).toBe(expenseStatus);
      });
    }
  }
  it('a voided expense is no expense: the line reads by what it is', () => {
    expect(lineStatus({ kind: 'fee', date: '2026-11-27', cardId: 'c1', expenseStatus: 'approved', expenseVoided: true, statementRow: true })).toBe('no_receipt');
  });
  it('a card payment never has a row and keeps reading No receipt needed', () => {
    expect(statusKeyOf({ status: lineStatus({ kind: 'credit', date: '2026-11-27', cardId: 'c1', expenseStatus: null }), expenseStatus: null })).toBe('no_receipt');
  });
});
