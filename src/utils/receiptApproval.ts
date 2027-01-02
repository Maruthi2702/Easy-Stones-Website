/**
 * Who approves a card receipt (owner, 2026-11-23; replaces the "approves receipts of" role lists and
 * the step-1-then-step-2 order). Shared by the server (src/routes/cardReceipts.ts, the reminder job
 * and routes) and the screens (src/features/cardReceipts/).
 *
 * Every receipt needs the **Accounting approval**; from the cardholder's role's limit up ($150.00 unless the role says otherwise) it also needs a **second
 * approval**, given in parallel, by a different person:
 *
 *   Cardholder           Accounting approval           Second approval (at the limit)
 *   staff (anyone else)  Accounting or an Admin        their branch's manager / director, or an Admin
 *   manager / director   Accounting or an Admin        an Admin
 *   accounting           another Accounting or Admin   an Admin
 *   admin                Accounting or another Admin   none
 *
 *   - An Admin may always stand in for Accounting (two Admins cover a $150+ receipt when Accounting is away).
 *     An Admin's approval fills the second approval when that is open and theirs to give, else the Accounting one.
 *   - Nobody approves their own receipt; the two approvals are always two different people.
 *   - **Ask** (Accounting or an Admin): a question to the cardholder's branch manager / director or an Admin
 *     (an Admin only, for a manager's, director's or accounting member's receipt). The person asked answers with
 *     a comment, which approves: it fills the second approval when that's open and theirs to give. Asking takes
 *     back an Accounting approval already given, so Accounting gives the final approval after the answer.
 *     While a question is open nobody else approves; Accounting or an Admin can withdraw it.
 *     **Return to Accounting** (2026-11-26): the person asked may instead answer without approving; their comment
 *     is kept, no approval is given and the receipt waits for Accounting again (who may approve, ask again or send back).
 *   - **Send back** (Accounting or an Admin; pick a reason and/or write a comment) clears both approvals and any question.
 *   - **Reopen** (Accounting or an Admin, with a reason) turns an approved receipt back to waiting, approvals cleared.
 *   - **An Admin's own charge** with no upload waits for Accounting (never "Missing receipt"): Accounting
 *     (or another Admin) fills in the category and approves it without a receipt.
 *
 * **Nothing here names a role** (owner, 2026-12-18: "I don't want any of my code to have hard-coded values or permissions").
 * Who gives which approval is four switches on the role (Users & Roles → Credit Card Receipts → Approvals), on top of Approve:
 *   - Accounting approval (`APPROVE_ACCOUNTING`)  — what "Accounting" above means: also Ask, Send back, Reopen, filling in details.
 *   - Second approval, own branches (`APPROVE_SECOND_BRANCH`)  — "their branch's manager / director" above.
 *   - Second approval, any receipt (`APPROVE_SECOND_ANY`)  — "an Admin" above.
 *   - Own receipts private (`OWN_RECEIPTS_PRIVATE`)  — a cardholder with it is the "admin" row above.
 * The words Accounting / manager / Admin in the table are only what those switches were first given to (startupSeeds.ts, once).
 * A cardholder is described to these rules by `holderKind`, which the server works out from the cardholder's own switches
 * (`holderKindOf`), never from a role name.
 */
import { can, CARD_RECEIPTS } from './cardReceipts.ts';
import { DEFAULT_SECOND_APPROVAL_CENTS, meetsLimit } from './secondApprovalLimit.ts';

/**
 * At or above the receipt's limit a receipt needs the second approval. The limit is the cardholder's role's
 * (src/utils/secondApprovalLimit.ts, 2026-12-26), saved on the receipt when it is sent; $150.00 when none is given.
 */
export const SECOND_APPROVAL_CENTS = DEFAULT_SECOND_APPROVAL_CENTS;
export const needsSecondApproval = (cents: number | null | undefined, limitCents: unknown = DEFAULT_SECOND_APPROVAL_CENTS) =>
  meetsLimit(cents, limitCents);

/** Anyone with a `permissions` list: a signed-in viewer, or a staff member with their role's switches attached. */
export type Who = { permissions?: readonly string[] | null } | null | undefined;
/** The Accounting approval, Ask, Send back, Reopen: `APPROVE_ACCOUNTING`. */
export const givesAccountingApproval = (p: Who) => can(p, CARD_RECEIPTS.APPROVE_ACCOUNTING);
/** The second approval of any receipt: `APPROVE_SECOND_ANY`. */
export const givesAnySecondApproval = (p: Who) => can(p, CARD_RECEIPTS.APPROVE_SECOND_ANY);
/** The second approval of a receipt from one of their own branches: `APPROVE_SECOND_BRANCH`. */
export const givesBranchSecondApproval = (p: Who) => can(p, CARD_RECEIPTS.APPROVE_SECOND_BRANCH);
/** Holds the Accounting approval but not the any-receipt second one: the people the reminders' "Accounting" group means. */
export const isAccountingOnly = (p: Who) => givesAccountingApproval(p) && !givesAnySecondApproval(p);
/** A cardholder whose own receipts are private to Accounting and themselves: `OWN_RECEIPTS_PRIVATE`. */
export const holdsPrivateReceipts = (p: Who) => can(p, CARD_RECEIPTS.OWN_RECEIPTS_PRIVATE);

export type HolderKind = 'staff' | 'manager' | 'accounting' | 'admin';
/**
 * What a cardholder is to the rules, from their own switches: private receipts → 'admin' (no second approval, never "Missing
 * receipt"); Accounting approval → 'accounting'; a second approval of either kind → 'manager'; none of those → 'staff'.
 */
export const holderKindOf = (p: Who): HolderKind =>
  holdsPrivateReceipts(p) ? 'admin'
    : givesAccountingApproval(p) ? 'accounting'
      : givesAnySecondApproval(p) || givesBranchSecondApproval(p) ? 'manager' : 'staff';

/**
 * An Admin's own receipts are seen only by Accounting and Admins — the only people who approve them — and by the
 * Admin themselves (owner, 2026-11-25: "why are we showing admin receipts for directors"). View all, View branch
 * and a branch manager's Approve never show them to a director, manager or anyone else. Server-side only: every
 * read of expenses (the list, Export, the Cardholder filter, the receipt file) goes through this.
 */
export const mayViewHolderReceipts = (
  viewer: Pick<ApprovalViewer, 'id' | 'permissions'> | null | undefined, holderKind: HolderKind | '' | null | undefined, holderId: unknown
) => holderKind !== 'admin' || Boolean(viewer && (givesAccountingApproval(viewer) || String(viewer.id) === String(holderId)));

/** Which approval a decision gave. `accounting` / `admin` on the Accounting approval; `manager` / `admin` on the second. */
export type ApproverAs = 'accounting' | 'admin' | 'manager';
export type Decision = { by: string; byName: string; at: string | Date; comment: string; as?: ApproverAs | null };
/** A question Accounting sent (the clarification ask). Open while `answeredAt` is empty. */
export type Ask = {
  to: string; toName: string; by: string; byName: string; at: string | Date; question: string;
  answer: string; answeredAt: string | Date | null;
  /** The person asked answered **without approving** (2026-11-26): it goes back to Accounting, who decides. */
  declined?: boolean;
};

/** What the rules read off an expense (the stored record or the screen's view alike). */
export type ApprovalState = {
  userId: string;
  /** What the cardholder is to these rules now (`holderKindOf` on their own switches; the view sends it as `holderKind`). */
  holderKind: HolderKind | '' | null | undefined;
  /** The cardholder's home branch saved on the expense. */
  location: string | null | undefined;
  cents: number;
  /**
   * The second-approval limit this receipt is judged by: the one saved on it when it was sent for approval, else the
   * cardholder's role's limit now (`effectiveLimitCents`). Missing = $150.00.
   */
  secondLimitCents?: number | null;
  status: string;
  voided?: unknown;
  /** The Accounting approval (stored in the expense's `approval`). */
  approval: Decision | null | undefined;
  secondApproval: Decision | null | undefined;
  ask: Ask | null | undefined;
  /** Who typed it when it was added on the cardholder's behalf (2026-11-23): never one of its approvers either. */
  addedById?: string | null;
  /** A row made from a bank statement line (refund / fee / refunded charge, 2026-11-25): Accounting alone approves it. */
  statementKind?: string | null;
  /** Accounting marked it "No receipt needed" (src/utils/noReceipt.ts). */
  marked?: boolean;
};

export type ApprovalViewer = {
  id: string;
  permissions?: readonly string[] | null;
  location?: string | null;
  assignedLocations?: readonly string[] | null;
};

/**
 * A manager / director of the cardholder's branch: their home or assigned locations include it. An "all
 * locations" ('*') login is on no branch's team (src/utils/teamScope.ts), so '*' alone doesn't count.
 */
export function isBranchManagerOf(viewer: ApprovalViewer | null | undefined, branch: string | null | undefined) {
  if (!viewer || !givesBranchSecondApproval(viewer)) return false;
  const want = String(branch ?? '').trim().toLowerCase();
  if (!want) return false;
  const mine = [viewer.location, ...(viewer.assignedLocations || [])]
    .map((l) => String(l ?? '').trim().toLowerCase()).filter((l) => l && l !== '*');
  return mine.includes(want);
}

/** The branch's managers / directors from a staff list (active ones, never the cardholder). */
export function branchManagersOf<T extends ApprovalViewer & { _id?: unknown; isActive?: boolean | null }>(
  staff: readonly T[], branch: string | null | undefined, holderId = ''
): T[] {
  return staff.filter((p) => p.isActive !== false && String(p._id ?? p.id) !== String(holderId) && isBranchManagerOf(p, branch));
}

export const askOpen = (s: Pick<ApprovalState, 'ask'>) => Boolean(s.ask && !s.ask.answeredAt);
const live = (s: ApprovalState) => s.status === 'waiting' && !s.voided;
/**
 * The cardholder, or someone who added the receipt for them who isn't Accounting or an Admin (owner, 2026-11-23):
 * neither approves, asks about, sends back or reopens it. Accounting / an Admin who added it still may.
 */
const addedItAndMayNotJudge = (viewer: Pick<ApprovalViewer, 'id' | 'permissions'>, s: Pick<ApprovalState, 'addedById'>) =>
  Boolean(s.addedById) && String(viewer.id) === String(s.addedById) && !givesAccountingApproval(viewer);
const isHolder = (viewer: ApprovalViewer, s: ApprovalState) =>
  String(viewer.id) === String(s.userId) || addedItAndMayNotJudge(viewer, s);
const approver = (viewer: ApprovalViewer | null | undefined) => Boolean(viewer && can(viewer, CARD_RECEIPTS.APPROVE));

export const secondNeeded = (s: Pick<ApprovalState, 'cents' | 'holderKind' | 'secondLimitCents'> & { statementKind?: string | null }) =>
  needsSecondApproval(s.cents, s.secondLimitCents ?? DEFAULT_SECOND_APPROVAL_CENTS) && s.holderKind !== 'admin' && !s.statementKind;

/** Who may give the second approval, ignoring whether it's open (also used to pick who an Ask may go to). */
function mayGiveSecond(viewer: ApprovalViewer, s: ApprovalState) {
  if (givesAnySecondApproval(viewer)) return true;
  return s.holderKind === 'staff' && isBranchManagerOf(viewer, s.location);
}

export type Slot = 'accounting' | 'second';

/** Whether `viewer` may fill this approval now (an open question blocks everyone but the person asked, who answers). */
export function canFill(slot: Slot, viewer: ApprovalViewer | null | undefined, s: ApprovalState): boolean {
  if (!viewer || !approver(viewer) || !live(s) || isHolder(viewer, s) || askOpen(s)) return false;
  const other = slot === 'accounting' ? s.secondApproval : s.approval;
  if (other && String(other.by) === String(viewer.id)) return false; // two different people
  if (slot === 'accounting') return !s.approval && givesAccountingApproval(viewer);
  return secondNeeded(s) && !s.secondApproval && mayGiveSecond(viewer, s);
}

/** Which approval an Approve from `viewer` fills: an Admin's goes to the second one first; null = can't approve. */
export function slotFor(viewer: ApprovalViewer | null | undefined, s: ApprovalState): Slot | null {
  if (!viewer) return null;
  if (givesAnySecondApproval(viewer)) {
    if (canFill('second', viewer, s)) return 'second';
    return canFill('accounting', viewer, s) ? 'accounting' : null;
  }
  if (canFill('accounting', viewer, s)) return 'accounting';
  return canFill('second', viewer, s) ? 'second' : null;
}

/** What `as` a decision in this slot records. */
export const approverAs = (slot: Slot, viewer: ApprovalViewer): ApproverAs =>
  givesAnySecondApproval(viewer) ? 'admin' : slot === 'accounting' ? 'accounting' : 'manager';

/** Every approval it needs is in and no question is open → Approved. */
export const fullyApproved = (s: ApprovalState) =>
  Boolean(s.approval) && (!secondNeeded(s) || Boolean(s.secondApproval)) && !askOpen(s);

/** Ask, Send back, Reopen and filling in an Admin's receipt: Accounting or an Admin, with Approve, never their own. */
const accountingActor = (viewer: ApprovalViewer | null | undefined, s: ApprovalState) =>
  Boolean(viewer && approver(viewer) && givesAccountingApproval(viewer) && !isHolder(viewer, s));

/**
 * "No receipt needed" (2026-12-11): anyone holding the switch, on a receipt that isn't theirs (the cardholder, or whoever added
 * it who isn't Accounting / an Admin, never decides their own). Whether the receipt is in a state to be marked is
 * `markableState` in noReceipt.ts. The mark leaves it Waiting; the usual Accounting approval (and the $150 second one) follows,
 * and the person who marked it may give it too (owner, 2026-12-11).
 */
export const canMarkNoReceipt = (viewer: ApprovalViewer | null | undefined, s: ApprovalState) =>
  Boolean(viewer && can(viewer, CARD_RECEIPTS.MARK_NO_RECEIPT) && !s.voided && !isHolder(viewer, s));

export const canSendBack = (viewer: ApprovalViewer | null | undefined, s: ApprovalState) => accountingActor(viewer, s) && live(s);
export const canAsk = (viewer: ApprovalViewer | null | undefined, s: ApprovalState) => accountingActor(viewer, s) && live(s) && !askOpen(s);
export const canWithdrawAsk = (viewer: ApprovalViewer | null | undefined, s: ApprovalState) => accountingActor(viewer, s) && live(s) && askOpen(s);
/** The person asked answers, and an answer approves, so they need the Approve switch like any approver. */
export const canAnswer = (viewer: ApprovalViewer | null | undefined, s: ApprovalState) =>
  Boolean(viewer && approver(viewer) && live(s) && askOpen(s) && String(s.ask!.to) === String(viewer.id) && !isHolder(viewer, s));
export const canReopen = (viewer: ApprovalViewer | null | undefined, s: ApprovalState) =>
  accountingActor(viewer, s) && s.status === 'approved' && !s.voided;
/** An Admin's own receipt, a statement row (refund, fee) nobody uploaded, or one marked no receipt needed: Accounting (or an Admin) picks its category, type, customer and note. */
export const canFillDetails = (viewer: ApprovalViewer | null | undefined, s: ApprovalState) =>
  accountingActor(viewer, s) && live(s) && (s.holderKind === 'admin' || Boolean(s.statementKind) || Boolean(s.marked));

/**
 * Who a question may go to: for a staff member's receipt their branch's manager / director or an Admin; for
 * anyone else's an Admin. Never the cardholder or the person asking.
 */
export function mayBeAsked(person: ApprovalViewer, s: ApprovalState, askerId: string) {
  if (String(person.id) === String(s.userId) || addedItAndMayNotJudge(person, s) || String(person.id) === String(askerId)) return false;
  if (givesAnySecondApproval(person)) return true;
  return s.holderKind === 'staff' && isBranchManagerOf(person, s.location);
}

/** The slot an answer fills: the second approval when it's open and the person asked may give it, else none. */
export function slotForAnswer(viewer: ApprovalViewer, s: ApprovalState): Slot | null {
  if (!approver(viewer) || !secondNeeded(s) || s.secondApproval || !mayGiveSecond(viewer, s)) return null;
  if (s.approval && String(s.approval.by) === String(viewer.id)) return null;
  return 'second';
}

/** Why `viewer` has this receipt in Waiting for me, or null. */
export type WaitingReason = 'asked' | 'accounting' | 'second';
export function waitingReason(viewer: ApprovalViewer | null | undefined, s: ApprovalState): WaitingReason | null {
  if (!viewer || !live(s) || isHolder(viewer, s)) return null;
  if (canAnswer(viewer, s)) return 'asked';
  if (askOpen(s)) return null;
  if (canFill('accounting', viewer, s) && (isAccountingOnly(viewer) || !canFill('second', viewer, s))) return 'accounting';
  if (canFill('second', viewer, s)) return 'second';
  return canFill('accounting', viewer, s) ? 'accounting' : null;
}

/**
 * Where a viewer's Waiting for me can possibly come from — a hint for the database, never the answer (speed plan phase 2,
 * 2026-12-23). `waitingReason` above stays the only rule that says what waits for someone; this only lets the read skip rows it
 * could never pick, and so must never leave one out. It is derived from the same switches the rules read:
 *   - no Approve → nothing can wait for them (every way in is `approver`);
 *   - Accounting approval or a second approval of any receipt → any waiting receipt may be theirs: no narrowing;
 *   - otherwise a question asked of them, plus (second approval, own branches) a staff receipt from one of their branches.
 * `waitingScopeAdmits` is the same hint in plain code (what the database filter must agree with); the tests prove, for every
 * kind of viewer, that it admits every receipt `waitingReason` picks.
 */
export type WaitingScope =
  | { kind: 'none' }
  | { kind: 'all' }
  | { kind: 'some'; askedTo: string; branches: string[] };
export function waitingScopeOf(viewer: ApprovalViewer | null | undefined): WaitingScope {
  if (!viewer || !approver(viewer)) return { kind: 'none' };
  if (givesAccountingApproval(viewer) || givesAnySecondApproval(viewer)) return { kind: 'all' };
  const branches = givesBranchSecondApproval(viewer)
    ? [...new Set([viewer.location, ...(viewer.assignedLocations || [])].map((l) => String(l ?? '').trim().toLowerCase()).filter((l) => l && l !== '*'))]
    : [];
  return { kind: 'some', askedTo: String(viewer.id), branches };
}
export function waitingScopeAdmits(scope: WaitingScope, s: Pick<ApprovalState, 'ask' | 'location'>): boolean {
  if (scope.kind === 'none') return false;
  if (scope.kind === 'all') return true;
  if (s.ask && String(s.ask.to) === scope.askedTo) return true;
  return scope.branches.includes(String(s.location ?? '').trim().toLowerCase());
}

/** Who still has to act on a waiting receipt (for reminders and the chips). */
export function stillNeeded(s: ApprovalState): { accounting: boolean; second: boolean; askedId: string } {
  if (!live(s)) return { accounting: false, second: false, askedId: '' };
  if (askOpen(s)) return { accounting: false, second: false, askedId: String(s.ask!.to) };
  return { accounting: !s.approval, second: secondNeeded(s) && !s.secondApproval, askedId: '' };
}

/** The approvals a receipt shows as chips: "Accounting ✓ Maria" · "Manager or Admin — waiting". */
export function approvalChips(s: ApprovalState): { key: Slot; label: string; by: string; done: boolean }[] {
  const chips: { key: Slot; label: string; by: string; done: boolean }[] = [
    { key: 'accounting', label: 'Accounting', by: s.approval?.byName || '', done: Boolean(s.approval) }
  ];
  if (secondNeeded(s)) {
    chips.push({
      key: 'second', label: s.holderKind === 'staff' ? 'Manager or Admin' : 'Admin',
      by: s.secondApproval?.byName || '', done: Boolean(s.secondApproval)
    });
  }
  return chips;
}

/** What stops an approval when the receipt has no category (owner, 2026-12-11: every row needs one, a statement refund or fee too). */
export const CATEGORY_BEFORE_APPROVING = 'Pick a category before approving.';

/** Approving needs a category on every receipt, and a comment for a lost receipt (an Admin's own receipt needs no receipt or comment). */
export function approveProblem(s: ApprovalState & { lostReason?: string; receiptUrl?: string; category?: string }, comment: string) {
  if (s.voided) return 'This expense was voided.';
  if (s.status !== 'waiting') return s.status === 'approved' ? 'It’s already approved.' : 'It isn’t waiting for approval.';
  if (askOpen(s)) return 'A question about this receipt is still open.';
  if (!s.category) return CATEGORY_BEFORE_APPROVING;
  if (s.holderKind === 'admin') return '';
  if (s.lostReason && !s.receiptUrl && !comment.trim()) return 'A lost receipt needs your comment to approve it.';
  return '';
}

/**
 * Send back's quick reasons (owner, 2026-11-26): pick one and/or write a comment. A pick with no comment is
 * enough ("Wrong category"); with one it reads "Wrong category: it was for the Kent job"; "Other" needs the comment.
 * The result is stored as the send-back's comment, so every screen, history line and push already says it.
 */
export const SEND_BACK_REASONS = [
  { key: 'category', label: 'Wrong category' },
  { key: 'note', label: 'Missing note' },
  { key: 'customer', label: 'Missing customer' },
  { key: 'photo', label: 'Unreadable photo' },
  { key: 'card', label: 'Wrong card' },
  { key: 'other', label: 'Other' }
] as const;
export type SendBackReason = typeof SEND_BACK_REASONS[number]['key'];
export const SEND_BACK_COMMENT_MAX = 500;

export function sendBackText(reason: unknown, comment: unknown): { text: string; problem: string } {
  const label = SEND_BACK_REASONS.find((r) => r.key === String(reason ?? ''))?.label ?? '';
  const note = String(comment ?? '').trim();
  const picked = label && String(reason) !== 'other' ? label : '';
  const text = picked ? (note ? `${picked}: ${note}` : picked) : note;
  if (!text) return { text: '', problem: 'Pick a reason or say why it’s going back' };
  if (text.length > SEND_BACK_COMMENT_MAX) return { text: '', problem: `Keep it to ${SEND_BACK_COMMENT_MAX} characters` };
  return { text, problem: '' };
}

const DAY_MS = 86_400_000;
/** Whole days a question has been open (0 = under a day). */
export function askAgeDays(at: string | Date | null | undefined, now: Date | number = Date.now()) {
  const t = at ? new Date(at).getTime() : NaN;
  const n = typeof now === 'number' ? now : now.getTime();
  return Number.isFinite(t) ? Math.max(0, Math.floor((n - t) / DAY_MS)) : 0;
}
/** "3 days" / "1 day" while it has waited a day or more, else '' (nothing to flag). */
export function askAgeText(at: string | Date | null | undefined, now: Date | number = Date.now()) {
  const d = askAgeDays(at, now);
  return d >= 1 ? `${d} ${d === 1 ? 'day' : 'days'}` : '';
}
