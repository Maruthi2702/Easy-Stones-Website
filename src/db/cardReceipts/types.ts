import type { WaitingScope } from '../../utils/receiptApproval.ts';
/** One line of an expense's history (what the route pushes on every change). */
export interface ExpenseHistoryEntry {
  at: Date;
  by: string;
  action: 'added' | 'edited' | 'approved' | 'sent back' | 'voided' | 'asked' | 'answered' | 'question withdrawn' | 'reopened';
  changes?: string;
  /**
   * The `updatedAt` of the expense the caller read and decided on. If the row has moved on by the time the
   * write runs (inside the same lock / transaction), the write is refused with a StaleExpenseError instead of
   * overwriting a change the caller never saw. Never stored in the history.
   */
  expectedUpdatedAt?: Date | string | null;
  /**
   * An edit that must not move a statement-matched receipt's day or total: under the row lock, if a statement line now answers
   * this expense and the write would change either, it is refused with a StaleExpenseError (review 2026-11-30: a match made
   * between the route's check and the write used to be overwritten). Postgres only — statements live there. Never stored.
   */
  keepsMatch?: boolean;
  /**
   * A change that is refused once a statement line answers this expense (a void, in the routes). Checked under the same row lock as
   * the write, so a match committed after the route's own look still stops it (review 2026-12-12, R1): a match only adds a history
   * line and leaves `updatedAt` alone, so `expectedUpdatedAt` can't see it. `'unlessMissing'` lets a Missing receipt row through
   * (Void any receipt removes one on purpose). Postgres only. Never stored.
   */
  refusesLinked?: 'always' | 'unlessMissing';
}

/** Another live receipt for the same holder, day and amount was saved first (found under the lock). */
export class RepeatExpenseError extends Error {
  readonly existing: Record<string, unknown>;
  constructor(existing: Record<string, unknown>) {
    super('This receipt looks already uploaded.');
    this.name = 'RepeatExpenseError';
    this.existing = existing;
  }
}

/** The expense changed between the caller reading it and the write: nothing was written. */
export class StaleExpenseError extends Error {
  constructor(message = 'This receipt just changed. Open it again, then retry.') {
    super(message);
    this.name = 'StaleExpenseError';
  }
}

/** A statement charge was matched to the receipt (possibly a moment ago): the change is refused and nothing was written. A 409 like a stale one. */
export class MatchedExpenseError extends StaleExpenseError {
  constructor(message = 'A charge on a bank statement now answers this receipt, so it can’t be changed that way. Open it again.') {
    super(message);
    this.name = 'MatchedExpenseError';
  }
}

/** The most expenses one list answers with. A month never gets near it; if one does, the answer says `truncated`. */
export const EXPENSE_LIST_CAP = 20_000;
/** A bank / accounting export reads further than the screen's list does (review 2026-11-30: it must not quietly stop at the list's cap). */
export const EXPENSE_EXPORT_CAP = 200_000;
/** What a cardholder still has to finish (the To-do list): a Missing receipt, a Draft, one Sent back — and any receipt whose charge changed (`chargeChange`, src/utils/chargeChange.ts). */
export const TODO_STATUSES = ['missing', 'draft', 'sent_back'] as const;

/**
 * A statement charge's stand-in row an upload may still replace: a Missing receipt row, or an Admin's own
 * charge that waits for Accounting with nothing on it yet (no receipt, no lost-receipt reason, no approval).
 */
export const isChargePlaceholder = (e: { status?: unknown; receiptUrl?: unknown; lostReason?: unknown; approval?: unknown; secondApproval?: unknown; noReceipt?: unknown; voidedAt?: unknown }) =>
  !e.voidedAt && (e.status === 'missing'
    || (e.status === 'waiting' && !e.receiptUrl && !e.lostReason && !e.approval && !e.secondApproval && !e.noReceipt));

/** What the Expenses list asks for: a month (the caller's, or everyone's), or what is waiting for approval. */
import type { StatementScope } from '../../utils/statementScope.ts';

export type ExpenseFilter =
  /**
   * Every waiting, not voided receipt (the route keeps those waiting for the caller: receiptApproval.ts's waitingReason).
   * `scope` (receiptApproval.ts's waitingScopeOf) is a hint that only skips rows the caller could never be asked about; Postgres
   * applies it, MongoDB (a stale copy) ignores it, and the route's own check decides either way.
   */
  | { kind: 'waiting'; statement?: StatementScope; scope?: WaitingScope }
  /** One person's receipts still to finish, any month (review B1): Missing receipt, Draft, Sent back; not voided. */
  | { kind: 'todo'; userId: string }
  /** `userIds`: only these people's (a team); an empty list matches nobody. */
  | { kind: 'month'; month: string; userId?: string; userIds?: readonly string[] }
  /** A custom From–To (both days included, 'YYYY-MM-DD'), the same people rules as 'month'. */
  | { kind: 'range'; from: string; to: string; userId?: string; userIds?: readonly string[] }
  /**
   * One bank's statement month (2026-12-11, src/utils/statementScope.ts): the receipts a statement line of that month answers, whatever
   * their own day; month 'none' = the bank's receipts from its start day no line answers. The same people rules as 'month'. Postgres only.
   */
  | { kind: 'statement'; statement: StatementScope; userId?: string; userIds?: readonly string[] }
  /** Every month (Export all): the same people rules as 'month', newest first, capped like it. */
  | { kind: 'all'; userId?: string; userIds?: readonly string[] };
