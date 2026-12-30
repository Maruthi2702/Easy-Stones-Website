/**
 * The second approval follows the receipt's own limit (per role since 2026-12-26, src/utils/secondApprovalLimit.ts): every
 * rule that asks whether a second approval is needed reads `secondLimitCents`, and a receipt with none reads $150.00.
 */
import { describe, it, expect } from 'vitest';
import { CARD_RECEIPTS } from './cardReceipts.ts';
import {
  needsSecondApproval, secondNeeded, canFill, slotFor, fullyApproved, stillNeeded, approvalChips, waitingReason, slotForAnswer,
  type ApprovalState, type ApprovalViewer
} from './receiptApproval.ts';

const acct: ApprovalViewer = { id: 'acct', permissions: [CARD_RECEIPTS.APPROVE, CARD_RECEIPTS.APPROVE_ACCOUNTING] };
const seaMgr: ApprovalViewer = { id: 'mgr', permissions: [CARD_RECEIPTS.APPROVE, CARD_RECEIPTS.APPROVE_SECOND_BRANCH], location: 'Seattle' };
const at = '2026-12-26T10:00:00Z';
const exp = (over: Partial<ApprovalState> = {}): ApprovalState => ({
  userId: 'rep', holderKind: 'staff', location: 'Seattle', cents: 30_000, status: 'waiting',
  approval: null, secondApproval: null, ask: null, ...over
});
const accountingDone = { by: 'acct', byName: 'Acct', at, comment: '', as: 'accounting' as const };

describe('the line moves with the limit', () => {
  it('needsSecondApproval takes the limit, $150 when none is given', () => {
    expect(needsSecondApproval(15_000)).toBe(true);
    expect(needsSecondApproval(30_000, 50_000)).toBe(false);
    expect(needsSecondApproval(50_000, 50_000)).toBe(true);
    expect(needsSecondApproval(1, 0)).toBe(true);
    expect(needsSecondApproval(20_000, 'nonsense')).toBe(true); // a bad limit reads as $150
  });
  it('a $300 receipt needs a second approval under $150 or $300, not under $500', () => {
    expect(secondNeeded(exp())).toBe(true);
    expect(secondNeeded(exp({ secondLimitCents: null }))).toBe(true);
    expect(secondNeeded(exp({ secondLimitCents: 30_000 }))).toBe(true);
    expect(secondNeeded(exp({ secondLimitCents: 50_000 }))).toBe(false);
    expect(secondNeeded(exp({ cents: 1, secondLimitCents: 0 }))).toBe(true);
  });
  it('a private-receipts cardholder and a statement row still never need one, whatever the limit', () => {
    expect(secondNeeded(exp({ holderKind: 'admin', secondLimitCents: 0 }))).toBe(false);
    expect(secondNeeded(exp({ statementKind: 'fee', secondLimitCents: 0 }))).toBe(false);
  });
});

describe('the rules that read it', () => {
  it('under a $500 limit the branch manager has nothing to give and Accounting’s approval finishes it', () => {
    const s = exp({ secondLimitCents: 50_000 });
    expect(canFill('second', seaMgr, s)).toBe(false);
    expect(slotFor(seaMgr, s)).toBeNull();
    expect(waitingReason(seaMgr, s)).toBeNull();
    expect(stillNeeded(s)).toEqual({ accounting: true, second: false, askedId: '' });
    expect(approvalChips(s).map((c) => c.key)).toEqual(['accounting']);
    expect(fullyApproved({ ...s, approval: accountingDone })).toBe(true);
    expect(slotForAnswer(seaMgr, s)).toBeNull();
  });
  it('under a $150 limit the same receipt waits for the manager too', () => {
    const s = exp({ secondLimitCents: 15_000 });
    expect(slotFor(seaMgr, s)).toBe('second');
    expect(waitingReason(seaMgr, s)).toBe('second');
    expect(approvalChips(s).map((c) => c.key)).toEqual(['accounting', 'second']);
    expect(fullyApproved({ ...s, approval: accountingDone })).toBe(false);
    expect(slotFor(acct, s)).toBe('accounting');
  });
  it('a $0 limit asks for a second approval on a $1 receipt', () => {
    const s = exp({ cents: 100, secondLimitCents: 0 });
    expect(slotFor(seaMgr, s)).toBe('second');
    expect(fullyApproved({ ...s, approval: accountingDone })).toBe(false);
  });
});
