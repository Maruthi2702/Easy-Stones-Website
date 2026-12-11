/**
 * "No receipt needed" (2026-12-11, owner's ask): Accounting (or an Admin) decides that a charge — a recurring subscription,
 * an auto-pay, a bank draft — needs no receipt. It is their decision, not the cardholder's excuse (that is a lost
 * receipt, which makes the approver comment). Only a login holding the `mark_no_receipt` switch sees or may do it.
 *
 * The rules are here, shared by the server and the screens. The reasons are an editable list (Admin → Receipt
 * Categories → No-receipt reasons), seeded once from `STARTING_NO_RECEIPT_REASONS`; `name` is what an expense stores and
 * never changes, `label` is what people read.
 */
import { categoryKey } from './cardReceipts.ts';

export const NO_RECEIPT_DETAIL_MIN = 5;
export const NO_RECEIPT_DETAIL_MAX = 300;
export const MAX_NO_RECEIPT_REASONS = 40;

export type NoReceiptReason = { name: string; label: string; active: boolean; needsDetail: boolean };

export const STARTING_NO_RECEIPT_REASONS = Object.freeze([
  { label: 'Recurring subscription', needsDetail: false },
  { label: 'Auto-pay / bank draft', needsDetail: false },
  { label: 'Bank or card fee', needsDetail: false },
  { label: 'Other', needsDetail: true }
]);

/** What an expense stores when Accounting marks it. */
export type NoReceiptMark = { reason: string; label: string; detail: string; by: string; byName: string; at: Date | string | null };

/** The key a reason is stored under, from its label. */
export const reasonKey = (label: string) => categoryKey(label) || 'reason';

/** A reason a manager typed in the Admin list, cleaned. */
export function cleanReason(body: Record<string, unknown>, others: readonly { label: string; _id?: unknown }[], id?: string) {
  const label = String(body.label ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const problems: Record<string, string> = {};
  if (!label) problems.label = 'Enter a name';
  else if (others.some((o) => String(o._id) !== String(id) && o.label.toLowerCase() === label.toLowerCase())) problems.label = 'That name is already on the list';
  return Object.keys(problems).length ? { problems } : { value: { label, needsDetail: body.needsDetail === true }, problems };
}

/** What a mark needs: a reason that is on the list and shown (the one it already has may stay), and its detail when that reason asks. */
export function noReceiptProblems(body: { reason?: unknown; detail?: unknown }, reasons: readonly NoReceiptReason[], current = '') {
  const problems: Record<string, string> = {};
  const name = String(body.reason ?? '').trim();
  const detail = String(body.detail ?? '').trim();
  const reason = reasons.find((r) => r.name === name && (r.active || r.name === current));
  if (!reason) problems.reason = 'Choose a reason';
  else if (reason.needsDetail && detail.length < NO_RECEIPT_DETAIL_MIN) problems.detail = `Say a little more (at least ${NO_RECEIPT_DETAIL_MIN} characters)`;
  if (detail.length > NO_RECEIPT_DETAIL_MAX) problems.detail = `Keep it to ${NO_RECEIPT_DETAIL_MAX} characters`;
  return { problems, reason, detail };
}

/** The stored mark, whichever database answered, or null. */
export function markOf(raw: unknown): NoReceiptMark | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  const reason = String(m.reason ?? '');
  if (!reason) return null;
  return { reason, label: String(m.label ?? reason), detail: String(m.detail ?? ''), by: String(m.by ?? ''), byName: String(m.byName ?? ''), at: (m.at as Date | string | null) ?? null };
}

/** "Recurring subscription" or "Other: gate opener rent" — what the receipt's line and the Excel say. */
export const markText = (m: Pick<NoReceiptMark, 'label' | 'detail'> | null | undefined) =>
  m ? (m.detail ? `${m.label}: ${m.detail}` : m.label) : '';

/** The facts about a receipt, besides who and what it is, that decide whether it can be marked. */
export type MarkFacts = { status?: string; voided?: unknown; receiptUrl?: unknown; lostReason?: unknown; noReceipt?: unknown; statementKind?: unknown };

/**
 * Whether a receipt can be marked: it is open (Missing, Draft, Sent back, or Waiting with nothing attached), not voided, not
 * a bank statement row (those need no receipt anyway), has no file or lost reason and isn't marked already. Who may — the
 * switch, and never the cardholder — is `canMarkNoReceipt` in receiptApproval.ts.
 */
export function markableState(e: MarkFacts) {
  if (e.voided) return false;
  if (e.statementKind || e.receiptUrl || e.lostReason || markOf(e.noReceipt)) return false;
  return e.status === 'missing' || e.status === 'draft' || e.status === 'sent_back' || e.status === 'waiting';
}

/** Undo ("Require a receipt again") is open while nobody has approved it. */
export const mayUnmark = (e: { status?: string; voided?: unknown; noReceipt?: unknown; approval?: unknown; secondApproval?: unknown }) =>
  Boolean(markOf(e.noReceipt)) && !e.voided && e.status === 'waiting' && !e.approval && !e.secondApproval;

/** Where an unmarked row goes back to: a charge the statement made is Missing again; anything else waits for its receipt as a draft. */
export const statusAfterUnmark = (e: { createdBy?: unknown; history?: readonly { action?: string; changes?: string }[] }) => {
  const first = (e.history || []).find((h) => h.action === 'added');
  return /missing receipt/i.test(String(first?.changes ?? '')) ? 'missing' : 'draft';
};

/** The history line for a mark. */
export const markHistoryText = (m: Pick<NoReceiptMark, 'label' | 'detail'>) => `Marked no receipt needed · ${markText(m)}`;
