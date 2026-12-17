/**
 * "Charge changed, please verify" (2026-12-17, owner's ask: "while updating old expenses it needs to request the user to
 * verify and get their approval").
 *
 * A bank file uploaded again can change a charge a receipt already answers: another amount, another day. Until now that
 * link was let go without a word and the charge got a new Missing receipt row beside the old receipt. Now the receipt
 * **stays linked** and carries this flag instead — what the charge was, what the bank says now — and its cardholder
 * (or Accounting, who may edit any receipt) decides:
 *
 *  - **Accept the change**: the receipt takes the bank's day and total (a matched receipt always keeps the bank's, see
 *    `matchedChangeProblem`). A changed total takes back the approvals already given, so an Approved receipt waits for
 *    Accounting again; a change of day alone keeps them.
 *  - **Not this charge**: the receipt is let go, the charge is a Missing receipt again and the receipt is an ordinary one
 *    (the way the "This is my receipt" near match works in reverse).
 *
 * Every rule is here, shared by the server (src/db/cardStatements) and the screens. Nothing in this file reads a database.
 */
import { MATCH_DAYS, daysApart, issuerLabel } from './amexStatement.ts';
import { formatMoney, usDate } from './cardReceipts.ts';

/** The day and amount of a charge, or of the receipt that answers it. */
export type DayAndTotal = { date: string; cents: number };

/** What a receipt stores while its charge's change is waiting to be verified (`card_expenses.charge_change`). */
export type ChargeChange = {
  /** The bank's own reference for the charge. */
  reference: string;
  issuer: string;
  /** When the upload that changed it ran (ISO). */
  at: string;
  /** Who uploaded that file. */
  by: string;
  /** The charge as it stood when the receipt was matched to it (never moved by a later change, so "was" stays what the holder saw). */
  was: DayAndTotal;
  /** The charge as the bank says it now (the latest upload's word wins). */
  now: DayAndTotal;
};

/** Whether a receipt still answers a charge: the exact amount, and days no further apart than `MATCH_DAYS` (the check's own rule). */
export const receiptFitsCharge = (receipt: DayAndTotal, charge: DayAndTotal) =>
  receipt.cents === charge.cents && daysApart(receipt.date, charge.date) <= MATCH_DAYS;

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const dayAndTotalOf = (v: unknown): DayAndTotal | null => {
  const o = v as { date?: unknown; cents?: unknown } | null;
  return o && typeof o === 'object' && isDay(o.date) && Number.isInteger(o.cents) ? { date: o.date, cents: o.cents as number } : null;
};

/** A stored flag read safely (either database may hand back null, 'null', or an older shape); null when there is no usable flag. */
export function readChargeChange(raw: unknown): ChargeChange | null {
  const o = (typeof raw === 'string' ? safeJson(raw) : raw) as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') return null;
  const was = dayAndTotalOf(o.was);
  const now = dayAndTotalOf(o.now);
  if (!was || !now) return null;
  const at = o.at instanceof Date ? o.at.toISOString() : String(o.at ?? '');
  return { reference: String(o.reference ?? ''), issuer: String(o.issuer ?? 'amex'), at, by: String(o.by ?? ''), was, now };
}
const safeJson = (s: string) => { try { return JSON.parse(s) as unknown; } catch { return null; } };

/**
 * What a re-uploaded charge means for the receipt it answered:
 *  - `fits`: still the same purchase (a flag it had clears itself);
 *  - `flag`: the amount or day moved too far — keep the match, ask the holder (`change`);
 *  - `release`: the charge is now on another card, so it can't stay with this receipt's holder's card.
 */
export type ChargeVerdict = { kind: 'fits' } | { kind: 'flag'; change: ChargeChange } | { kind: 'release' };

export function judgeCharge(input: {
  receipt: DayAndTotal;
  /** The line as the file now says it. */
  charge: DayAndTotal;
  /** The line as it was stored before this upload. */
  before: DayAndTotal;
  sameCard: boolean;
  held: ChargeChange | null;
  reference: string;
  issuer: string;
  at: Date;
  by: string;
}): ChargeVerdict {
  if (!input.sameCard) return { kind: 'release' };
  if (receiptFitsCharge(input.receipt, input.charge)) return { kind: 'fits' };
  return {
    kind: 'flag',
    change: { reference: input.reference, issuer: input.issuer, at: input.at.toISOString(), by: input.by, was: input.held?.was ?? input.before, now: input.charge }
  };
}

const moneyDay = (v: DayAndTotal) => `${formatMoney(v.cents)} on ${usDate(v.date)}`;

/** The history line a flag writes ("Amex charge R changed in a later upload: $45.00 on 12-03-2026 → $48.50 on 12-04-2026 — please verify"). */
export const chargeChangedWords = (c: ChargeChange) =>
  `${issuerLabel(c.issuer)} charge ${c.reference} changed in a later upload: ${moneyDay(c.was)} → ${moneyDay(c.now)} — please verify`;

/** What the screens say, short: "The bank now has $48.50 on 12-04-2026; your receipt has $45.00 on 12-03-2026." */
export const chargeChangeLine = (c: ChargeChange, receipt: DayAndTotal) =>
  `The ${issuerLabel(c.issuer)} statement now has ${moneyDay(c.now)}; this receipt has ${moneyDay(receipt)}.`;

/** What changed, as short phrases for a list row or a notice ("total $45.00 → $48.50", "day 12-03-2026 → 12-04-2026"). */
export function chargeChangeParts(receipt: DayAndTotal, charge: DayAndTotal): string[] {
  return [
    receipt.cents !== charge.cents ? `total ${formatMoney(receipt.cents)} → ${formatMoney(charge.cents)}` : '',
    daysApart(receipt.date, charge.date) > MATCH_DAYS ? `day ${usDate(receipt.date)} → ${usDate(charge.date)}` : ''
  ].filter(Boolean);
}

/** What the receipt as it stands is, for the one decision. */
export type VerifiableReceipt = DayAndTotal & { status: string; hasApproval: boolean };

/**
 * Accepting the change: the receipt takes the bank's day and total. A changed total takes back every approval (an Approved
 * receipt waits again); a day alone doesn't. Mirrors "This is my receipt" (`matchReceiptToCharge`).
 */
export function acceptedPatch(receipt: VerifiableReceipt, charge: DayAndTotal) {
  const totalChanged = receipt.cents !== charge.cents;
  const clears = totalChanged && receipt.hasApproval;
  return {
    clears,
    totalChanged,
    set: {
      date: charge.date, month: charge.date.slice(0, 7), cents: charge.cents, chargeChange: null as null,
      ...(clears ? { approval: null, secondApproval: null, ...(receipt.status === 'approved' ? { status: 'waiting' } : {}) } : {})
    },
    words: [
      'Accepted the bank’s change',
      totalChanged ? `total ${formatMoney(receipt.cents)} → ${formatMoney(charge.cents)}` : '',
      receipt.date !== charge.date ? `date ${usDate(receipt.date)} → ${usDate(charge.date)}` : '',
      clears ? 'approvals cleared' : ''
    ].filter(Boolean).join(' · ')
  };
}

/** Who may decide: the receipt's cardholder (with My receipts) or anyone who may edit any receipt (Accounting, Admin); never on a voided one. */
export function mayVerifyChange(viewer: { id: string; canUse: boolean; canEditAny: boolean }, receipt: { userId: string; voided: unknown; chargeChange: unknown }): boolean {
  if (receipt.voided || !readChargeChange(receipt.chargeChange)) return false;
  return viewer.canEditAny || (viewer.canUse && String(receipt.userId) === String(viewer.id));
}
