/**
 * The card-receipt second-approval limit, set per role (owner, 2026-12-23: "What if like we can change the limit depending on
 * the access level?"; design: claude.ai doc "Receipt second-approval limit per role: design").
 *
 *   - Each role holds `secondApprovalCents` (Roles & Permissions → Credit Card Receipts → Second approval limit). Every role
 *     starts at $150.00, the amount the code had before, so nobody's rules changed the day it shipped.
 *   - The **cardholder's** role decides (the receipt is theirs, and whether it needs a second approval must be known before
 *     anyone approves it). The approvers' switches still decide who may give it (receiptApproval.ts).
 *   - The limit is **saved on the receipt** (`card_expenses.second_limit_cents`) the first time it is sent for approval, so a
 *     later change to the role, or the person moving roles, never changes a receipt already waiting or approved. Receipts
 *     sent before this change were given $150.00 by the migration. Until a receipt is sent it follows the role as it is now.
 *   - Roles only, no per-person limit (owner, 2026-12-23): someone who needs another limit gets their own role (Duplicate role).
 *   - Whole dollars, $0 to $100,000. $0 means every receipt needs a second approval.
 *
 * No imports, so the screens, the server and the data layer all read the same rule.
 */

/** $150.00 — what every role starts with, and what a receipt sent before limits were per role was judged by. */
export const DEFAULT_SECOND_APPROVAL_CENTS = 15_000;
/** $100,000.00, the most a role may be set to. */
export const MAX_SECOND_APPROVAL_CENTS = 10_000_000;

const isWholeDollars = (cents: number) => Number.isSafeInteger(cents) && cents >= 0 && cents <= MAX_SECOND_APPROVAL_CENTS && cents % 100 === 0;

/** A stored limit (a role's or a receipt's) as a number of cents; anything missing or out of range reads as $150.00. */
export function limitCentsOf(stored: unknown): number {
  const n = typeof stored === 'number' ? stored : typeof stored === 'string' && stored.trim() !== '' ? Number(stored) : Number.NaN;
  return isWholeDollars(n) ? n : DEFAULT_SECOND_APPROVAL_CENTS;
}

/** The limit a receipt is judged by: its own saved one, else (not yet sent) the cardholder's role's limit now. */
export const effectiveLimitCents = (saved: unknown, holderRoleLimit: unknown) =>
  saved != null && saved !== '' ? limitCentsOf(saved) : limitCentsOf(holderRoleLimit);

export type LimitCheck = { cents: number; problem?: undefined } | { cents?: undefined; problem: string };

const TOO_BIG = 'Use $100,000 or less.';
const WHOLE = 'Use whole dollars, like 150.';

/**
 * What the server takes for a role (`secondApprovalCents` in the role save): a whole number of cents that is a whole number of
 * dollars, from 0 to 10,000,000. Anything else is refused with the reason, never rounded.
 */
export function cleanSecondApprovalCents(input: unknown): LimitCheck {
  if (typeof input !== 'number' || !Number.isFinite(input)) return { problem: 'Enter the limit in dollars.' };
  if (input < 0) return { problem: 'The limit can’t be below $0.' };
  if (!Number.isInteger(input) || input % 100 !== 0) return { problem: WHOLE };
  if (input > MAX_SECOND_APPROVAL_CENTS) return { problem: TOO_BIG };
  return { cents: input };
}

/** What the Roles screen takes: dollars as typed ("150", "$1,500"). Empty, cents, signs and text are refused. */
export function parseLimitDollars(typed: unknown): LimitCheck {
  const raw = typeof typed === 'string' ? typed.trim() : typeof typed === 'number' ? String(typed) : '';
  if (!raw) return { problem: 'Enter the limit in dollars.' };
  if (raw.startsWith('-') || raw.startsWith('−')) return { problem: 'The limit can’t be below $0.' };
  if (/^\$?\s*(\d{1,3}(,\d{3})+|\d+)\.\d*[1-9]\d*$/.test(raw)) return { problem: WHOLE };
  if (!/^\$?\s*(\d{1,3}(,\d{3})+|\d+)(\.0*)?$/.test(raw)) return { problem: 'Enter the limit in dollars, like 150.' };
  const dollars = Number(raw.replace(/[$,\s]/g, ''));
  if (!Number.isSafeInteger(dollars) || dollars * 100 > MAX_SECOND_APPROVAL_CENTS) return { problem: TOO_BIG };
  return { cents: dollars * 100 };
}

/** "$150", "$1,500", "$0": how the limit is written on the screens (whole dollars, no cents). */
export const limitLabel = (cents: unknown) => `$${(limitCentsOf(cents) / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;

/** The dollars the Roles screen's field starts with ("150"). */
export const limitDollarsText = (cents: unknown) => String(limitCentsOf(cents) / 100);

/** A receipt this big needs the second approval under this limit (at or above it; $0 means every receipt). */
export const meetsLimit = (cents: number | null | undefined, limitCents: unknown) => (cents ?? 0) >= limitCentsOf(limitCents);

/** The line the screens show for a receipt that needs it, in the words they used before: "Over $150 also needs a second approval". */
export const secondApprovalLine = (limitCents: unknown) =>
  limitCentsOf(limitCents) === 0 ? 'Every receipt also needs a second approval' : `Over ${limitLabel(limitCents)} also needs a second approval`;

/**
 * A receipt being written that is now waiting for approval and has no limit saved yet must have one saved: its
 * cardholder's role's limit at that moment (src/db/cardReceipts' add and change do this, so every way a receipt is sent —
 * the form, a statement match, Accounting's edit — saves it the same way). Once saved it never changes.
 */
export const needsFrozenLimit = (next: { status?: unknown; secondLimitCents?: unknown }) =>
  next.status === 'waiting' && (next.secondLimitCents == null || next.secondLimitCents === '');

/**
 * A role save's `secondApprovalCents` (Roles & Permissions: POST and PUT /api/admin/roles). Left out of the body: nothing
 * to set (a new role then starts at $150, and an edit keeps the limit it has). Otherwise either the reason it is refused
 * (the route answers 400 with it, naming the field) or the value to save.
 */
export type RoleLimitPatch =
  | { refusal: { message: string; problems: { secondApprovalCents: string } }; set?: undefined }
  | { refusal?: undefined; set: { secondApprovalCents?: number } };

export function roleLimitPatch(body: unknown): RoleLimitPatch {
  const input = body && typeof body === 'object' ? (body as { secondApprovalCents?: unknown }).secondApprovalCents : undefined;
  if (input === undefined) return { set: {} };
  const check = cleanSecondApprovalCents(input);
  if (check.problem !== undefined) return { refusal: { message: check.problem, problems: { secondApprovalCents: check.problem } } };
  return { set: { secondApprovalCents: check.cents } };
}
