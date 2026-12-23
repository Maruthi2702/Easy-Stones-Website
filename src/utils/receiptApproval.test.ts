import { describe, it, expect } from 'vitest';
import { CARD_RECEIPTS } from './cardReceipts.ts';
import {
  needsSecondApproval, holderKindOf, isBranchManagerOf, branchManagersOf, canFill, slotFor, fullyApproved, canSendBack, canAsk,
  canWithdrawAsk, canAnswer, canReopen, canFillDetails, mayBeAsked, slotForAnswer, waitingReason, stillNeeded, approvalChips,
  approveProblem, approverAs, mayViewHolderReceipts, sendBackText, SEND_BACK_REASONS, askAgeDays, askAgeText, waitingScopeOf, waitingScopeAdmits, type ApprovalState, type ApprovalViewer
} from './receiptApproval.ts';

// What each kind of person holds. The names are only labels for the tests: the rules read the switches (owner, 2026-12-18).
const ACCOUNTING_SW = [CARD_RECEIPTS.APPROVE, CARD_RECEIPTS.APPROVE_ACCOUNTING];
const ADMIN_SW = [CARD_RECEIPTS.APPROVE, CARD_RECEIPTS.APPROVE_ACCOUNTING, CARD_RECEIPTS.APPROVE_SECOND_ANY, CARD_RECEIPTS.OWN_RECEIPTS_PRIVATE];
const MANAGER_SW = [CARD_RECEIPTS.APPROVE, CARD_RECEIPTS.APPROVE_SECOND_BRANCH];
const acct: ApprovalViewer = { id: 'acct', permissions: ACCOUNTING_SW };
const acct2: ApprovalViewer = { id: 'acct2', permissions: ACCOUNTING_SW };
const admin: ApprovalViewer = { id: 'adm', permissions: ADMIN_SW, assignedLocations: ['*'] };
const admin2: ApprovalViewer = { id: 'adm2', permissions: ADMIN_SW };
const seaMgr: ApprovalViewer = { id: 'mgr', permissions: MANAGER_SW, location: 'Seattle' };
const kentMgr: ApprovalViewer = { id: 'kmgr', permissions: MANAGER_SW, location: 'Kent' };
const seaDir: ApprovalViewer = { id: 'dir', permissions: MANAGER_SW, assignedLocations: ['Kent', 'Seattle'] };
const allDir: ApprovalViewer = { id: 'alldir', permissions: MANAGER_SW, assignedLocations: ['*'] };
const noSwitch: ApprovalViewer = { id: 'acct3', permissions: [] };

const at = '2026-11-23T10:00:00Z';
const exp = (over: Partial<ApprovalState> = {}): ApprovalState => ({
  userId: 'rep', holderKind: 'staff', location: 'Seattle', cents: 4_000, status: 'waiting',
  approval: null, secondApproval: null, ask: null, ...over
});
const by = (v: ApprovalViewer, as: 'accounting' | 'admin' | 'manager' = 'accounting') => ({ by: v.id, byName: v.id, at, comment: '', as });

describe('the $150 line', () => {
  it('is $150.00 and above', () => {
    expect(needsSecondApproval(14_999)).toBe(false);
    expect(needsSecondApproval(15_000)).toBe(true);
    expect(needsSecondApproval(null)).toBe(false);
  });
});

describe('holders and branch managers', () => {
  it('sorts people into the four kinds by their switches, never by a role name', () => {
    expect(holderKindOf({ permissions: ADMIN_SW })).toBe('admin');
    expect(holderKindOf({ permissions: ACCOUNTING_SW })).toBe('accounting');
    expect(holderKindOf({ permissions: MANAGER_SW })).toBe('manager');
    expect(holderKindOf({ permissions: [CARD_RECEIPTS.APPROVE, CARD_RECEIPTS.APPROVE_SECOND_ANY] })).toBe('manager');
    expect(holderKindOf({ permissions: [CARD_RECEIPTS.USE] })).toBe('staff');
    expect(holderKindOf({ permissions: [] })).toBe('staff');
    expect(holderKindOf(null)).toBe('staff');
    // Private wins over the rest; a switch alone (no Approve) still counts, Approve is checked where an approval is given.
    expect(holderKindOf({ permissions: [CARD_RECEIPTS.OWN_RECEIPTS_PRIVATE, CARD_RECEIPTS.APPROVE_ACCOUNTING] })).toBe('admin');
  });
  it('a branch manager works at the cardholder’s branch; "all locations" alone does not count', () => {
    expect(isBranchManagerOf(seaMgr, 'Seattle')).toBe(true);
    expect(isBranchManagerOf(seaMgr, 'seattle ')).toBe(true);
    expect(isBranchManagerOf(kentMgr, 'Seattle')).toBe(false);
    expect(isBranchManagerOf(seaDir, 'Seattle')).toBe(true);
    expect(isBranchManagerOf(allDir, 'Seattle')).toBe(false);
    expect(isBranchManagerOf(acct, 'Seattle')).toBe(false);
    expect(isBranchManagerOf(seaMgr, '')).toBe(false);
  });
  it('lists the active managers of a branch, never the cardholder', () => {
    const staff = [{ _id: 'mgr', ...seaMgr }, { _id: 'old', ...seaMgr, id: 'old', isActive: false }, { _id: 'kmgr', ...kentMgr }, { _id: 'dir', ...seaDir }];
    expect(branchManagersOf(staff, 'Seattle').map((p) => p._id)).toEqual(['mgr', 'dir']);
    expect(branchManagersOf(staff, 'Seattle', 'dir').map((p) => p._id)).toEqual(['mgr']);
  });
});

describe('under $150', () => {
  it('Accounting alone approves a staff receipt', () => {
    const s = exp();
    expect(slotFor(acct, s)).toBe('accounting');
    expect(slotFor(seaMgr, s)).toBe(null);
    expect(fullyApproved({ ...s, approval: by(acct) })).toBe(true);
  });
  it('an Admin stands in for Accounting', () => {
    expect(slotFor(admin, exp())).toBe('accounting');
    expect(approverAs('accounting', admin)).toBe('admin');
  });
  it('needs the Approve switch and never your own', () => {
    expect(slotFor(noSwitch, exp())).toBe(null);
    expect(slotFor(acct, exp({ userId: 'acct', holderKind: 'accounting' }))).toBe(null);
    expect(slotFor(acct2, exp({ userId: 'acct', holderKind: 'accounting' }))).toBe('accounting');
  });
  it('nothing once it is not waiting', () => {
    expect(slotFor(acct, exp({ status: 'draft' }))).toBe(null);
    expect(slotFor(acct, exp({ voided: true }))).toBe(null);
  });
});

describe('added on the cardholder\u2019s behalf', () => {
  it('Accounting or an Admin who added it may still approve, ask, send back or reopen it', () => {
    const s = exp({ addedById: 'acct' });
    expect(slotFor(acct, s)).toBe('accounting');
    expect(canSendBack(acct, s)).toBe(true);
    expect(canAsk(acct, s)).toBe(true);
    expect(canReopen(acct, { ...s, status: 'approved' })).toBe(true);
    expect(waitingReason(acct, s)).toBe('accounting');
    expect(waitingReason(admin, exp({ addedById: 'adm' }))).toBe('accounting');
  });
  it('someone else who added it (not Accounting / Admin) may not', () => {
    const s = exp({ addedById: 'mgr' });
    expect(slotFor(seaMgr, exp({ cents: 20_000, addedById: 'mgr' }))).toBe(null);
    expect(waitingReason(seaMgr, s)).toBe(null);
    expect(mayBeAsked(seaMgr, s, 'acct')).toBe(false);
  });
  it('an Admin who added a $150+ receipt still can\u2019t give both approvals', () => {
    const s = exp({ cents: 20_000, addedById: 'adm' });
    expect(slotFor(admin, s)).toBe('second');
    expect(slotFor(admin, { ...s, secondApproval: by(admin, 'admin') })).toBe(null);
    expect(slotFor(admin2, s)).toBe('second');
  });
});

describe('$150 and above', () => {
  const big = exp({ cents: 20_000 });
  it('a staff receipt needs Accounting and the branch manager or an Admin, in either order', () => {
    expect(slotFor(acct, big)).toBe('accounting');
    expect(slotFor(seaMgr, big)).toBe('second');
    expect(slotFor(seaDir, big)).toBe('second');
    expect(slotFor(kentMgr, big)).toBe(null);
    expect(slotFor(admin, big)).toBe('second');
    expect(fullyApproved({ ...big, approval: by(acct) })).toBe(false);
    expect(fullyApproved({ ...big, approval: by(acct), secondApproval: by(seaMgr, 'manager') })).toBe(true);
    expect(fullyApproved({ ...big, secondApproval: by(seaMgr, 'manager') })).toBe(false);
  });
  it('two Admins cover it when Accounting is away, and never one person twice', () => {
    const after = { ...big, secondApproval: by(admin, 'admin') };
    expect(slotFor(admin, after)).toBe(null);
    expect(slotFor(admin2, after)).toBe('accounting');
    expect(canFill('accounting', admin, after)).toBe(false);
  });
  it('a manager’s or director’s receipt needs an Admin, not a branch manager', () => {
    const s = exp({ cents: 20_000, userId: 'kmgr', holderKind: 'manager' });
    expect(slotFor(seaDir, { ...s, location: 'Kent' })).toBe(null);
    expect(slotFor(admin, s)).toBe('second');
    expect(slotFor(acct, s)).toBe('accounting');
  });
  it('an accounting member’s receipt: another Accounting member or an Admin, plus an Admin', () => {
    const s = exp({ cents: 20_000, userId: 'acct', holderKind: 'accounting' });
    expect(slotFor(acct, s)).toBe(null);
    expect(slotFor(acct2, s)).toBe('accounting');
    expect(slotFor(admin, s)).toBe('second');
  });
  it('an Admin’s receipt needs Accounting only, at any amount', () => {
    const s = exp({ cents: 90_000, userId: 'adm', holderKind: 'admin' });
    expect(slotFor(acct, s)).toBe('accounting');
    expect(slotFor(admin2, s)).toBe('accounting');
    expect(slotFor(admin, s)).toBe(null);
    expect(fullyApproved({ ...s, approval: by(acct) })).toBe(true);
    expect(approvalChips(s)).toHaveLength(1);
  });
});

describe('asking for clarification', () => {
  const big = exp({ cents: 20_000 });
  const asked = { ...big, ask: { to: 'mgr', toName: 'Jo', by: 'acct', byName: 'Maria', at, question: 'What was this?', answer: '', answeredAt: null } };
  it('Accounting and Admins ask; managers do not', () => {
    expect(canAsk(acct, big)).toBe(true);
    expect(canAsk(admin, big)).toBe(true);
    expect(canAsk(seaMgr, big)).toBe(false);
    expect(canAsk(acct, asked)).toBe(false);
  });
  it('a staff receipt goes to its branch’s manager or an Admin; others to an Admin', () => {
    expect(mayBeAsked(seaMgr, big, 'acct')).toBe(true);
    expect(mayBeAsked(kentMgr, big, 'acct')).toBe(false);
    expect(mayBeAsked(admin, big, 'acct')).toBe(true);
    expect(mayBeAsked(acct2, big, 'acct')).toBe(false);
    const mgrs = exp({ userId: 'kmgr', holderKind: 'manager', location: 'Kent' });
    expect(mayBeAsked(seaDir, mgrs, 'acct')).toBe(false);
    expect(mayBeAsked(admin, mgrs, 'acct')).toBe(true);
    expect(mayBeAsked(admin, mgrs, 'adm')).toBe(false);
  });
  it('an open question stops every approval; only the person asked answers', () => {
    expect(slotFor(acct, asked)).toBe(null);
    expect(slotFor(admin, asked)).toBe(null);
    expect(canAnswer(seaMgr, asked)).toBe(true);
    expect(canAnswer(seaDir, asked)).toBe(false);
    expect(waitingReason(seaMgr, asked)).toBe('asked');
    expect(waitingReason(acct, asked)).toBe(null);
    expect(canWithdrawAsk(acct2, asked)).toBe(true);
    expect(stillNeeded(asked)).toEqual({ accounting: false, second: false, askedId: 'mgr' });
  });
  it('the answer fills the second approval when it is theirs to give', () => {
    expect(slotForAnswer(seaMgr, asked)).toBe('second');
    expect(slotForAnswer(seaMgr, { ...asked, cents: 4_000 })).toBe(null);
    expect(slotForAnswer(seaMgr, { ...asked, secondApproval: by(admin, 'admin') })).toBe(null);
  });
  it('blocks approving until it is answered', () => {
    expect(approveProblem(asked, '')).toMatch(/question/);
  });
});

describe('send back, reopen, an Admin’s receipt', () => {
  it('only Accounting and Admins send back or reopen', () => {
    expect(canSendBack(acct, exp())).toBe(true);
    expect(canSendBack(seaMgr, exp({ cents: 20_000 }))).toBe(false);
    const done = exp({ status: 'approved', approval: by(acct) });
    expect(canReopen(acct2, done)).toBe(true);
    expect(canReopen(seaMgr, done)).toBe(false);
    expect(canReopen(acct, exp())).toBe(false);
    expect(canReopen(acct, { ...done, voided: true })).toBe(false);
  });
  it('Accounting fills in an Admin’s receipt and approves it with no receipt, once it has a category', () => {
    const s = { ...exp({ userId: 'adm', holderKind: 'admin' }), receiptUrl: '', lostReason: '', category: '' };
    expect(canFillDetails(acct, s)).toBe(true);
    expect(canFillDetails(acct, exp())).toBe(false);
    expect(canFillDetails(admin, s)).toBe(false);
    expect(approveProblem(s, '')).toMatch(/category/);
    expect(approveProblem({ ...s, category: 'fuel' }, '')).toBe('');
  });
  it('every receipt needs a category to be approved, a statement refund or fee too', () => {
    const refund = { ...exp(), receiptUrl: '', category: '', statementKind: 'refund' };
    expect(approveProblem(refund, '')).toMatch(/category/);
    expect(approveProblem({ ...exp(), category: '' }, '')).toMatch(/category/);
    expect(approveProblem({ ...refund, category: 'fuel' }, '')).toBe('');
  });
  it('Accounting fills in a statement row (refund, fee) of any cardholder, not an ordinary receipt', () => {
    const refund = { ...exp(), receiptUrl: '', category: '', statementKind: 'refund' };
    expect(canFillDetails(acct, refund)).toBe(true);
    expect(canFillDetails(acct, exp())).toBe(false);
  });
  it('a lost receipt still needs the approver’s comment', () => {
    const s = { ...exp(), category: 'fuel', lostReason: 'Lost it', receiptUrl: '' };
    expect(approveProblem(s, '')).toMatch(/comment/);
    expect(approveProblem(s, 'ok')).toBe('');
  });
});

describe('who sees an Admin’s receipts', () => {
  it('Accounting, Admins and the Admin themselves — never a director or manager', () => {
    expect(mayViewHolderReceipts(acct, 'admin', 'adm')).toBe(true);
    expect(mayViewHolderReceipts(admin2, 'admin', 'adm')).toBe(true);
    expect(mayViewHolderReceipts(admin, 'admin', 'adm')).toBe(true);
    expect(mayViewHolderReceipts(allDir, 'admin', 'adm')).toBe(false);
    expect(mayViewHolderReceipts(seaDir, 'admin', 'adm')).toBe(false);
    expect(mayViewHolderReceipts(seaMgr, 'admin', 'adm')).toBe(false);
    expect(mayViewHolderReceipts(null, 'admin', 'adm')).toBe(false);
  });
  it('changes nothing for anyone else’s receipts', () => {
    for (const role of ['staff', 'manager', 'accounting', ''] as const) expect(mayViewHolderReceipts(seaDir, role, 'x')).toBe(true);
  });
});

describe('Waiting for me and the chips', () => {
  const big = exp({ cents: 20_000 });
  it('says why each person has it', () => {
    expect(waitingReason(acct, big)).toBe('accounting');
    expect(waitingReason(seaMgr, big)).toBe('second');
    expect(waitingReason(admin, big)).toBe('second');
    expect(waitingReason(admin, exp())).toBe('accounting');
    expect(waitingReason(kentMgr, big)).toBe(null);
    expect(waitingReason(acct, { ...big, approval: by(acct) })).toBe(null);
  });
  it('lists the approvals with who gave them', () => {
    expect(approvalChips({ ...big, approval: by(acct) })).toEqual([
      { key: 'accounting', label: 'Accounting', by: 'acct', done: true },
      { key: 'second', label: 'Manager or Admin', by: '', done: false }
    ]);
    expect(stillNeeded({ ...big, approval: by(acct) })).toEqual({ accounting: false, second: true, askedId: '' });
  });
});

describe('Send back reasons', () => {
  it('a pick alone is enough, a comment is added after it', () => {
    expect(sendBackText('category', '')).toEqual({ text: 'Wrong category', problem: '' });
    expect(sendBackText('photo', ' blurry ')).toEqual({ text: 'Unreadable photo: blurry', problem: '' });
  });
  it('Other or no pick needs the comment', () => {
    expect(sendBackText('other', '').problem).not.toBe('');
    expect(sendBackText('', '').problem).not.toBe('');
    expect(sendBackText('nonsense', '').problem).not.toBe('');
    expect(sendBackText('other', 'See the note')).toEqual({ text: 'See the note', problem: '' });
    expect(sendBackText('', 'Which job?')).toEqual({ text: 'Which job?', problem: '' });
  });
  it('keeps the stored text within 500 characters', () => {
    expect(sendBackText('', 'x'.repeat(501)).problem).not.toBe('');
    expect(sendBackText('category', 'x'.repeat(490)).problem).not.toBe('');
    expect(SEND_BACK_REASONS.map((r) => r.key)).toContain('other');
  });
});

describe('How long a question has been open', () => {
  const at = new Date('2026-11-20T10:00:00Z');
  const later = (h: number) => new Date(at.getTime() + h * 3_600_000);
  it('counts whole days', () => {
    expect(askAgeDays(at, later(5))).toBe(0);
    expect(askAgeDays(at, later(24))).toBe(1);
    expect(askAgeDays(at, later(24 * 3 + 20))).toBe(3);
  });
  it('says nothing under a day, then "1 day" / "N days"', () => {
    expect(askAgeText(at, later(23))).toBe('');
    expect(askAgeText(at, later(25))).toBe('1 day');
    expect(askAgeText(at, later(24 * 4))).toBe('4 days');
    expect(askAgeText(null, later(100))).toBe('');
    expect(askAgeText('not a date', later(100))).toBe('');
    expect(askAgeText(later(5), at)).toBe('');
  });
});

describe('no role names (owner, 2026-12-18)', () => {
  it('a viewer’s role name is ignored: only the switches decide', () => {
    const renamed = { id: 'fin', role: 'finance_lead', permissions: ACCOUNTING_SW } as ApprovalViewer & { role: string };
    expect(slotFor(renamed, exp())).toBe('accounting');
    const calledAdmin = { id: 'x', role: 'admin', permissions: [CARD_RECEIPTS.APPROVE] } as ApprovalViewer & { role: string };
    expect(slotFor(calledAdmin, exp({ cents: 20_000 }))).toBe(null);
    expect(canSendBack(calledAdmin, exp())).toBe(false);
  });
  it('a new role is made an approver by ticking switches alone', () => {
    const regional: ApprovalViewer = { id: 'reg', permissions: [CARD_RECEIPTS.APPROVE, CARD_RECEIPTS.APPROVE_SECOND_ANY] };
    expect(slotFor(regional, exp({ cents: 20_000, location: 'Kent' }))).toBe('second');
    expect(slotFor(regional, exp({ cents: 4_000 }))).toBe(null);
  });
  it('the second approval of own branches does not reach another branch, and any-receipt does', () => {
    const own: ApprovalViewer = { id: 'own', permissions: MANAGER_SW, location: 'Seattle' };
    const any: ApprovalViewer = { id: 'any', permissions: [CARD_RECEIPTS.APPROVE, CARD_RECEIPTS.APPROVE_SECOND_ANY], location: 'Seattle' };
    const kent = exp({ cents: 20_000, location: 'Kent' });
    expect(slotFor(own, kent)).toBe(null);
    expect(slotFor(any, kent)).toBe('second');
  });
  it('without the Approve switch none of the approval switches gives anything', () => {
    const noApprove: ApprovalViewer = { id: 'n', permissions: [CARD_RECEIPTS.APPROVE_ACCOUNTING, CARD_RECEIPTS.APPROVE_SECOND_ANY] };
    expect(slotFor(noApprove, exp({ cents: 20_000 }))).toBe(null);
    expect(canAsk(noApprove, exp())).toBe(false);
  });
});

describe('waitingScopeOf: a hint for the database that can never leave out what waitingReason picks (speed plan phase 2)', () => {
  const ALL_SWITCHES = [CARD_RECEIPTS.APPROVE, CARD_RECEIPTS.APPROVE_ACCOUNTING, CARD_RECEIPTS.APPROVE_SECOND_ANY, CARD_RECEIPTS.APPROVE_SECOND_BRANCH];
  const viewers: ApprovalViewer[] = [];
  for (let mask = 0; mask < 16; mask++) {
    const permissions = ALL_SWITCHES.filter((_, i) => mask & (1 << i));
    for (const [location, assignedLocations] of [['Seattle', []], ['Seattle', ['Kent', ' TACOMA ']], ['', ['*']], ['Kent', ['*', 'Seattle']]] as [string, string[]][]) {
      viewers.push({ id: 'v1', permissions, location, assignedLocations });
    }
  }
  // A small seeded generator, so a failure is the same failure on every run.
  let seed = 20261223;
  const rnd = (n: number) => { seed = (seed * 1664525 + 1013904223) % 4294967296; return Math.floor((seed / 4294967296) * n); };
  const pick = <T,>(list: T[]) => list[rnd(list.length)]!;
  const state = (): ApprovalState & { addedById?: string | null } => {
    const by = () => pick([{ by: 'v1', byName: 'V', at: 'x', comment: '' }, { by: 'o1', byName: 'O', at: 'x', comment: '' }]);
    return {
      userId: pick(['v1', 'h1', 'h2']), holderKind: pick(['staff', 'manager', 'accounting', 'admin'] as const),
      location: pick(['Seattle', 'seattle ', 'Kent', 'Tacoma', 'Spokane', '', null]), cents: pick([500, 14_999, 15_000, 90_000]),
      status: pick(['waiting', 'waiting', 'waiting', 'approved', 'missing']), voided: pick([null, null, null, { at: 'x' }]),
      approval: pick([null, null, by()]), secondApproval: pick([null, null, by()]),
      ask: pick([null, null, { to: 'v1', toName: 'V', by: 'o1', byName: 'O', at: 'x', question: 'q', answer: '', answeredAt: null },
        { to: 'o1', toName: 'O', by: 'o1', byName: 'O', at: 'x', question: 'q', answer: '', answeredAt: null },
        { to: 'v1', toName: 'V', by: 'o1', byName: 'O', at: 'x', question: 'q', answer: 'a', answeredAt: 'y' }]),
      addedById: pick([null, null, 'v1', 'o1']), statementKind: pick(['', '', 'refund']), marked: pick([true, false])
    };
  };

  it('admits every receipt waitingReason picks, for every kind of viewer (20 000 random receipts per viewer kind)', () => {
    let picked = 0;
    for (const viewer of viewers) {
      const scope = waitingScopeOf(viewer);
      for (let i = 0; i < 400; i++) {
        const s = state();
        if (waitingReason(viewer, s)) { picked++; expect(waitingScopeAdmits(scope, s), JSON.stringify({ viewer, s })).toBe(true); }
      }
    }
    expect(picked).toBeGreaterThan(1000);
  });

  it('is real narrowing where it can be: nothing without Approve, only questions and own-branch receipts for a branch manager', () => {
    const base = { id: 'v1', location: 'Seattle', assignedLocations: ['Kent', '*'] };
    expect(waitingScopeOf({ ...base, permissions: [CARD_RECEIPTS.APPROVE_ACCOUNTING] })).toEqual({ kind: 'none' });
    expect(waitingScopeOf(null)).toEqual({ kind: 'none' });
    expect(waitingScopeOf({ ...base, permissions: [CARD_RECEIPTS.APPROVE, CARD_RECEIPTS.APPROVE_ACCOUNTING] })).toEqual({ kind: 'all' });
    expect(waitingScopeOf({ ...base, permissions: [CARD_RECEIPTS.APPROVE, CARD_RECEIPTS.APPROVE_SECOND_ANY] })).toEqual({ kind: 'all' });
    const branch = waitingScopeOf({ ...base, permissions: [CARD_RECEIPTS.APPROVE, CARD_RECEIPTS.APPROVE_SECOND_BRANCH] });
    expect(branch).toEqual({ kind: 'some', askedTo: 'v1', branches: ['seattle', 'kent'] });
    expect(waitingScopeAdmits(branch, { location: ' KENT', ask: null })).toBe(true);
    expect(waitingScopeAdmits(branch, { location: 'Spokane', ask: null })).toBe(false);
    expect(waitingScopeAdmits(branch, { location: 'Spokane', ask: { to: 'v1' } as never })).toBe(true);
    const plain = waitingScopeOf({ ...base, permissions: [CARD_RECEIPTS.APPROVE] });
    expect(plain).toEqual({ kind: 'some', askedTo: 'v1', branches: [] });
    expect(waitingScopeAdmits(plain, { location: 'Seattle', ask: null })).toBe(false);
  });
});
