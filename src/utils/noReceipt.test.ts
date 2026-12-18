import { describe, it, expect } from 'vitest';
import { cleanReason, markableState, markOf, markText, mayUnmark, noReceiptProblems, reasonKey, statusAfterUnmark, STARTING_NO_RECEIPT_REASONS, type NoReceiptReason } from './noReceipt.ts';
import { canMarkNoReceipt, canFillDetails, type ApprovalState, type ApprovalViewer } from './receiptApproval.ts';
import { CARD_RECEIPTS } from './cardReceipts.ts';

const reasons: NoReceiptReason[] = [
  { name: 'recurring_subscription', label: 'Recurring subscription', active: true, needsDetail: false },
  { name: 'old', label: 'Old reason', active: false, needsDetail: false },
  { name: 'other', label: 'Other', active: true, needsDetail: true }
];
const state = (over: Partial<ApprovalState> = {}): ApprovalState => ({ userId: 'rep', holderKind: 'staff', location: 'Seattle', cents: 5999, status: 'missing', voided: null, approval: null, secondApproval: null, ask: null, ...over });
const viewer = (over: Partial<ApprovalViewer> = {}): ApprovalViewer => ({ id: 'acct', permissions: [CARD_RECEIPTS.MARK_NO_RECEIPT, CARD_RECEIPTS.APPROVE_ACCOUNTING], ...over });

describe('the reasons list', () => {
  it('starts with four reasons, the last asking for details', () => {
    expect(STARTING_NO_RECEIPT_REASONS.map((r) => reasonKey(r.label))).toEqual(['recurring_subscription', 'auto_pay_bank_draft', 'bank_or_card_fee', 'other']);
    expect(STARTING_NO_RECEIPT_REASONS.at(-1)!.needsDetail).toBe(true);
  });
  it('a reason needs a name that is not already on the list', () => {
    expect(cleanReason({ label: '  ' }, []).problems.label).toBeTruthy();
    expect(cleanReason({ label: 'other' }, [{ _id: '1', label: 'Other' }]).problems.label).toMatch(/already/);
    expect(cleanReason({ label: 'other' }, [{ _id: '1', label: 'Other' }], '1').value).toMatchObject({ label: 'other', needsDetail: false });
  });
});

describe('what a mark needs', () => {
  it('a shown reason from the list; details when it asks; a hidden one only where it already is', () => {
    expect(noReceiptProblems({ reason: 'recurring_subscription' }, reasons).problems).toEqual({});
    expect(noReceiptProblems({ reason: 'nope' }, reasons).problems.reason).toBeTruthy();
    expect(noReceiptProblems({ reason: 'old' }, reasons).problems.reason).toBeTruthy();
    expect(noReceiptProblems({ reason: 'old' }, reasons, 'old').problems).toEqual({});
    expect(noReceiptProblems({ reason: 'other', detail: 'abc' }, reasons).problems.detail).toMatch(/at least 5/);
    expect(noReceiptProblems({ reason: 'other', detail: 'Gate opener rent' }, reasons).problems).toEqual({});
    expect(noReceiptProblems({ reason: 'recurring_subscription', detail: 'x'.repeat(301) }, reasons).problems.detail).toMatch(/300/);
  });
  it('reads the stored mark whichever database answered, and words it', () => {
    expect(markOf(null)).toBeNull();
    expect(markOf({})).toBeNull();
    const m = markOf({ reason: 'other', label: 'Other', detail: 'Gate', by: 'a', byName: 'Ann', at: '2026-12-11' })!;
    expect(markText(m)).toBe('Other: Gate');
    expect(markText({ label: 'Recurring subscription', detail: '' })).toBe('Recurring subscription');
  });
});

describe('when a receipt can be marked, and taken back', () => {
  it('open and empty: Missing, Draft, Sent back, or Waiting with nothing on it', () => {
    for (const status of ['missing', 'draft', 'sent_back', 'waiting']) expect(markableState({ status })).toBe(true);
    expect(markableState({ status: 'approved' })).toBe(false);
    expect(markableState({ status: 'missing', voided: new Date() })).toBe(false);
    expect(markableState({ status: 'waiting', receiptUrl: '/f.jpg' })).toBe(false);
    expect(markableState({ status: 'waiting', lostReason: 'Lost it' })).toBe(false);
    expect(markableState({ status: 'waiting', statementKind: 'refund' })).toBe(false);
    expect(markableState({ status: 'waiting', noReceipt: { reason: 'other' } })).toBe(false);
  });
  it('is taken back only while nobody has approved it', () => {
    const marked = { status: 'waiting', noReceipt: { reason: 'other' } };
    expect(mayUnmark(marked)).toBe(true);
    expect(mayUnmark({ ...marked, approval: { by: 'x' } })).toBe(false);
    expect(mayUnmark({ ...marked, status: 'approved' })).toBe(false);
    expect(mayUnmark({ status: 'waiting' })).toBe(false);
  });
  it('goes back to Missing when the statement made the row, else to a draft', () => {
    expect(statusAfterUnmark({ history: [{ action: 'added', changes: 'Missing receipt: Amex charge R1' }] })).toBe('missing');
    expect(statusAfterUnmark({ history: [{ action: 'added', changes: '' }] })).toBe('draft');
  });
});

describe('who may mark', () => {
  it('only a login holding the switch, never on their own receipt or one they were added to judge', () => {
    expect(canMarkNoReceipt(viewer(), state())).toBe(true);
    expect(canMarkNoReceipt(viewer({ permissions: [] }), state())).toBe(false);
    expect(canMarkNoReceipt(viewer({ id: 'rep', permissions: [CARD_RECEIPTS.MARK_NO_RECEIPT] }), state())).toBe(false);
    expect(canMarkNoReceipt(viewer(), state({ voided: new Date() }))).toBe(false);
    expect(canMarkNoReceipt(viewer({ id: 'helper', permissions: [CARD_RECEIPTS.MARK_NO_RECEIPT] }), state({ addedById: 'helper' }))).toBe(false);
    expect(canMarkNoReceipt(viewer({ id: 'acct2' }), state({ addedById: 'acct2' }))).toBe(true);
  });
  it('Accounting may fill in the category of a marked row afterwards', () => {
    const v = viewer({ permissions: [CARD_RECEIPTS.APPROVE, CARD_RECEIPTS.APPROVE_ACCOUNTING] });
    expect(canFillDetails(v, state({ status: 'waiting', marked: true }))).toBe(true);
    expect(canFillDetails(v, state({ status: 'waiting' }))).toBe(false);
  });
});
