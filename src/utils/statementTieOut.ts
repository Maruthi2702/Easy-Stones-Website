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

export type TieLine = {
  cents: number; description: string; amexCategory?: string; expenseId: string | null; status: string;
  /** For the list of left-out lines (2026-12-11): which line it is, the card and whether anyone holds it. */
  reference?: string; date?: string; cardId?: string | null; cardLabel?: string; holderId?: string;
};

/**
 * What accounting can do about a left-out line from the strip (owner, 2026-12-11: "flag it so accounting can assign it"):
 * **assign** — its card exists but nobody holds it, so Cards → Assign to a person makes the Missing receipt row;
 * **setup** — no card is set up for its digits (Cards → Set up); **show** — look at it in Statements.
 */
export type LeftOutAction = 'assign' | 'setup' | 'show';
export type LeftOutLine = { reference: string; date: string; cents: number; description: string; status: string; cardId: string; cardLabel: string; action: LeftOutAction };
/** How many left-out lines the strip lists (the rest are in Statements). */
export const LEFT_OUT_LISTED = 50;

/** One group of lines that have no expense, with why. `status` is the Statements tab's status filter for these lines. */
export type LeftOutReason = { status: string; count: number; cents: number; text: string; /** Every line in this group has a card nobody holds. */ noHolder?: boolean };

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
  /** The lines left out, oldest first, up to LEFT_OUT_LISTED, each with what to do about it. */
  leftOutLines: LeftOutLine[];
  /** Card payments: lines with no expense by design, never in the P&L. */
  payments: Tally;
  /** Nothing left over. */
  ties: boolean;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayWords = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''} ${Number(iso.slice(8, 10))}`;

/** Why a line has no expense, from its status. */
export function reasonText(status: string, issuer: Issuer, noHolder = true): string {
  switch (status) {
    // A charge on a card nobody holds yet reads Missing receipt (the card identifies the charge) but has no row to make until the card has a holder.
    case 'missing':
    case 'unassigned': return noHolder ? 'On a card nobody holds yet, so no Missing receipt row was made' : 'Its card has a holder, but no Missing receipt row was made for it yet';
    case 'no_card': return 'On a card that isn’t set up yet';
    case 'before_start': return `Dated before the check began (${dayWords(missingFromFor(issuer))}), so no Missing receipt row was made`;
    case 'dismissed': return 'Removed by Accounting (a Missing row that was voided or deleted)';
    default: return `No expense (${lineStatusLabel(status).toLowerCase()})`;
  }
}

/** What to do about a left-out line. A card nobody holds is the one accounting can fix from here. */
export const actionFor = (l: Pick<TieLine, 'status' | 'cardId' | 'holderId'>): LeftOutAction =>
  l.status === 'no_card' ? 'setup' : (l.status === 'missing' || l.status === 'unassigned') && l.cardId && !l.holderId ? 'assign' : 'show';

export function tieOutOf(list: readonly TieLine[], issuer: Issuer): TieOut {
  const t = (): Tally => ({ count: 0, cents: 0 });
  const out: TieOut = { lines: list.length, statement: t(), inList: t(), leftOut: t(), reasons: [], leftOutLines: [], payments: t(), ties: true };
  const reasons = new Map<string, LeftOutReason>();
  const add = (x: Tally, cents: number) => { x.count += 1; x.cents += cents; };
  for (const l of list) {
    if (isCardPayment(l)) { add(out.payments, l.cents); continue; }
    add(out.statement, l.cents);
    // A removed Missing row keeps its link (so it isn't made again) but is no expense in the list.
    if (l.expenseId && l.status !== 'dismissed') { add(out.inList, l.cents); continue; }
    add(out.leftOut, l.cents);
    // A charge on a card with a holder and one on a card nobody holds are different reasons (and only the second is Cards' to fix).
    const noHolder = actionFor(l) === 'assign';
    const key = `${l.status}:${noHolder ? 'nobody' : 'held'}`;
    const r = reasons.get(key) ?? { status: l.status, count: 0, cents: 0, text: reasonText(l.status, issuer, noHolder), noHolder };
    r.count += 1; r.cents += l.cents;
    reasons.set(key, r);
    out.leftOutLines.push({ reference: l.reference ?? '', date: l.date ?? '', cents: l.cents, description: l.description, status: l.status, cardId: l.cardId ?? '', cardLabel: l.cardLabel ?? '', action: actionFor(l) });
  }
  out.reasons = [...reasons.values()].sort((a, b) => b.count - a.count || a.status.localeCompare(b.status));
  out.leftOutLines = out.leftOutLines.sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference)).slice(0, LEFT_OUT_LISTED);
  out.ties = out.leftOut.count === 0;
  return out;
}
