import type { CategoryFields, SubcategoryLike } from '../../utils/cardReceipts';
import type { ChargeChange } from '../../utils/chargeChange';
import type { HolderKind } from '../../utils/receiptApproval';

/** A user as the shell hands it down. */
export type ReceiptsUser = { id?: string; _id?: string; displayName?: string; username?: string; role?: string; permissions?: string[]; location?: string; assignedLocations?: string[] };

/** A type under a category (Gas → Truck): `name` is what expenses store, one shown type is the default. */
export type Subcategory = SubcategoryLike & { name: string; label: string; active: boolean; isDefault: boolean; fields: CategoryFields };
export type Category = { _id: string; name: string; label: string; order: number; active: boolean; fields: CategoryFields; subcategories: Subcategory[] };
export type Card = { _id: string; userId: string; label: string; issuer: 'amex' | 'encore' | 'other'; lastDigits: string; active: boolean;
  /** The name Amex prints for this card, as kept on it ('' until typed). */ amexName?: string;
  /** The Card Member name on the uploaded Amex statements ('' until one has a charge on this card). */ statementName?: string;
  /** The branch kept on the card, for one with no holder yet ('' until set). */ location?: string };
export type Person = { id: string; name: string; role: string; location: string; active: boolean };
/** Which approval a decision gave (src/utils/receiptApproval.ts). */
export type ApproverAs = 'accounting' | 'admin' | 'manager';
export type Decision = { by: string; byName: string; at: string; comment: string; as?: ApproverAs | null };
/** A question Accounting / an Admin sent about the receipt; open while `answeredAt` is empty. */
export type Ask = { to: string; toName: string; by: string; byName: string; at: string; question: string; answer: string; answeredAt: string | null;
  /** Answered without approving (Return to Accounting): it waits for Accounting again. */
  declined?: boolean };
/** "Accounting ✓ Maria" · "Manager or Admin — waiting" (approvalChips). */
export type ApprovalChip = { key: 'accounting' | 'second'; label: string; by: string; done: boolean };
/** Why the receipt is in the viewer's Waiting for me. */
export type WaitingReason = 'asked' | 'accounting' | 'second';
/** What the viewer may do to it (the server works it out from receiptApproval.ts). */
export type ExpenseActions = {
  approve: 'accounting' | 'second' | null; sendBack: boolean; ask: boolean; withdrawAsk: boolean;
  answer: boolean; reopen: boolean; fillDetails: boolean;
  /** "No receipt needed" — Accounting's decision (the `mark_no_receipt` switch): mark it, or take the mark back before anyone approves. */
  markNoReceipt?: boolean; unmarkNoReceipt?: boolean;
  /** "Charge changed, please verify": accept the bank's figures or say it isn't this charge — the cardholder, or anyone who may edit any receipt. */
  verifyChange?: boolean;
};
/** Accounting's "No receipt needed" decision on an expense (src/utils/noReceipt.ts). */
export type NoReceiptMark = { reason: string; label: string; detail: string; by: string; byName: string; at: string | null };
/** A reason on the editable list (Admin → Receipt Categories → No-receipt reasons). */
export type NoReceiptReasonItem = { id: string; name: string; label: string; order: number; active: boolean; needsDetail: boolean };
/** Reminders sent about it: the automatic day-2 / day-3 ones, and the last one sent by hand. */
export type Reminders = { missing2At?: string | null; missing3At?: string | null; lastDay?: string | null; lastAt?: string | null; lastByName?: string | null };

/** An expense as /api/card-receipts sends it (src/routes/cardReceipts.ts's `expenseView`). */
export type Expense = {
  id: string; userId: string; holderName: string; cardId: string; cardLabel: string; location: string;
  /** What the cardholder is to the approval rules now, from their role's switches (never a role name). */ holderKind?: HolderKind;
  /** The bank of the card it's on ('amex' | 'encore' | 'other'). */ issuer: string;
  date: string; merchant: string; cents: number; subtotalCents: number | null; feesCents: number | null; taxCents: number | null; tipCents: number | null;
  category: string; subcategory: string; customerId: string; customerName: string; attendees: string[]; purpose: string; note: string; recurring: boolean;
  receiptUrl: string; lostReason: string; status: string;
  /** The payment's other files after `receiptUrl` (a second invoice, the back of a receipt); at most 4. */
  moreReceipts?: string[];
  /** '' for a receipt; refund / fee / refunded_charge for a row made from a bank statement line (no receipt needed). */
  statementKind?: string;
  /** Accounting marked it "No receipt needed" (no file is asked); null / missing otherwise. */
  noReceipt?: NoReceiptMark | null;
  /** A later bank upload changed the charge this receipt answers (what it was, what it is now); it waits for its cardholder to accept or release it. */
  chargeChange?: ChargeChange | null;
  /** The Accounting approval. */ approval: Decision | null;
  /** The second approval (from the receipt's limit up). */ secondApproval?: Decision | null;
  ask?: Ask | null;
  needsSecond?: boolean;
  /** The second-approval limit it is judged by, in cents (saved on it when sent, else its cardholder's role's now). */
  secondLimitCents?: number | null;
  chips?: ApprovalChip[];
  waitingReason?: WaitingReason | null;
  actions?: ExpenseActions;
  reminders?: Reminders;
  sentBack: Decision | null;
  voided: { at: string; by: string; reason: string } | null;
  createdAt: string; updatedAt: string; /** A list answer leaves the history out (audit R-07): `history` is [] and this is true until GET /expenses/:id fills it. */ historyOmitted?: boolean; history: { at: string; by: string; action: string; changes: string }[];
  mine: boolean;
  /** A line on a bank statement answers it (true), none does yet (false), or that isn't known (null / missing). */
  onStatement?: boolean | null;
  /** Export only, for a login that may use statements: the statement month ('YYYY-MM') its line is on, '' when none answers it. */
  statementMonth?: string;
  /** Added on the cardholder's behalf: who typed it (empty otherwise). They can't approve it. */
  addedByName?: string; addedById?: string;
  /** actions.approve != null || actions.answer. */ canDecide: boolean;
};

export type Me = { user: { id: string; name: string; location: string }; card: Card | null;
  /** Every active card they hold (one per bank), Amex first; a card choice shows only with two or more. */ cards?: Card[]; categories: Category[]; role?: string; today: string };

/** Someone a question may go to (GET /expenses/:id/ask-targets). */
export type AskTarget = { id: string; name: string; role: string; branch: string };

/** Send reminder… (POST /expenses/remind). */
export type RemindGroups = { holder: boolean; managers: boolean; accounting: boolean; admins: boolean; approvers: boolean };
export type RemindBody = { ids: string[]; to: RemindGroups; email: boolean; push: boolean; message?: string;
  /** People (user ids) taken out of the groups ticked. */ exclude?: string[];
  /** People (user ids) added by hand beyond the groups. */ extra?: string[] };
/** Someone who may be added to a reminder by hand (GET /expenses/remind/people), with how they can be reached. */
export type RemindPerson = { id: string; name: string; role: string; branch: string; email: boolean; phone: boolean };
export type RemindResult = {
  sent: { people: number; receipts: number };
  skipped: { id: string; merchant: string; reason: string }[];
  noPhone: string[]; noEmail: string[];
  /** People with neither an email address nor a phone with the app. */ noContact?: string[];
  /** Who got it and how (an email, a phone message, or both), with what to call them. */ reached?: { id: string; name: string; label: string; email: boolean; phone: boolean }[];
  /** The sender was copied on the email. */ copied?: boolean;
};

/** Who each Send reminder group means for the receipts ticked (POST /expenses/remind/preview). */
export type RemindPreview = { groups: Record<keyof RemindGroups, { names: string[]; ids?: string[]; self: boolean }>; contact?: Record<string, { email: boolean; phone: boolean }>; skipped?: { id: string; merchant: string; reason: string }[];
  /** The one branch every receipt belongs to ('' for several), and whether every cardholder is an Admin (no managers row then). */ meta?: { branch: string; adminHolder: boolean } };

/** Someone a receipt can be added for, with their active cards (GET /add-for-holders). */
export type AddableHolder = { id: string; name: string; cards: Card[] };
