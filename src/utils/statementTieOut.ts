/**
 * Does a statement month tie out to its expenses? (2026-12-11, owner: when accounting closes the month the counts must match the
 * bank's statement on Expenses, Waiting for me and Statements.) Statement lines and expenses are different lists: a card payment
 * is a line that is never an expense, and a charge on a card nobody holds yet has no row to make. So the strip says it in three
 * numbers: the statement's lines for the P&L, how many of them have an expense in the list, and the rest with the reason for each
 * group. Card payments are counted apart (not in the P&L, owner's option 1). Nothing here reads a database; the server hands
 * it the month's lines (the Statements view's, with their status) and the screens show what comes back.
 */
import { isCardPayment, type Tally } from './statementMonth.ts';
import { missingFromFor, lineStatusLabel, type Issuer } from './amexStatement.ts';

export type TieLine = { cents: number; description: string; amexCategory?: string; expenseId: string | null; status: string };

/** One group of lines that have no expense, with why. `status` is the Statements tab's status filter for these lines. */
export type LeftOutReason = { status: string; count: number; cents: number; text: string };

export type TieOut = {
  /** Every line of the statement month. */
  lines: number;
  /** The lines the P&L counts: everything but card payments. */
  statement: Tally;
  /** Of those, the ones an expense answers (an upload matched to it, or its Missing / statement row). */
  inList: Tally;
  /** The rest, no expense. */
  leftOut: Tally;
  reasons: LeftOutReason[];
  /** Card payments: lines with no expense by design, never in the P&L. */
  payments: Tally;
  /** Nothing left over. */
  ties: boolean;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayWords = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''} ${Number(iso.slice(8, 10))}`;

/** Why a line has no expense, from its status. */
export function reasonText(status: string, issuer: Issuer): string {
  switch (status) {
    // A charge on a card nobody holds yet reads Missing receipt (the card identifies the charge) but has no row to make until the card has a holder.
    case 'missing':
    case 'unassigned': return 'On a card nobody holds yet, so no Missing receipt row was made';
    case 'no_card': return 'On a card that isn’t set up yet';
    case 'before_start': return `Dated before the check began (${dayWords(missingFromFor(issuer))}), so no Missing receipt row was made`;
    case 'dismissed': return 'Removed by Accounting (a Missing row that was voided or deleted)';
    default: return `No expense (${lineStatusLabel(status).toLowerCase()})`;
  }
}

export function tieOutOf(list: readonly TieLine[], issuer: Issuer): TieOut {
  const t = (): Tally => ({ count: 0, cents: 0 });
  const out: TieOut = { lines: list.length, statement: t(), inList: t(), leftOut: t(), reasons: [], payments: t(), ties: true };
  const reasons = new Map<string, LeftOutReason>();
  const add = (x: Tally, cents: number) => { x.count += 1; x.cents += cents; };
  for (const l of list) {
    if (isCardPayment(l)) { add(out.payments, l.cents); continue; }
    add(out.statement, l.cents);
    // A removed Missing row keeps its link (so it isn't made again) but is no expense in the list.
    if (l.expenseId && l.status !== 'dismissed') { add(out.inList, l.cents); continue; }
    add(out.leftOut, l.cents);
    const r = reasons.get(l.status) ?? { status: l.status, count: 0, cents: 0, text: reasonText(l.status, issuer) };
    r.count += 1; r.cents += l.cents;
    reasons.set(l.status, r);
  }
  out.reasons = [...reasons.values()].sort((a, b) => b.count - a.count || a.status.localeCompare(b.status));
  out.ties = out.leftOut.count === 0;
  return out;
}
