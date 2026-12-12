import { LINE_STATUSES, type Issuer, type LineStatus } from '../../../utils/amexStatement';
import { FILTER_STATUSES } from '../../../utils/cardReceipts';
import { holderPeople } from '../cardReceiptsView';
import type { Expense } from '../types';
import type { Loose } from '../../../types/records';
import type { StatementTotals } from '../../../utils/statementMonth';
import type { StaffPerson, StatementLine } from './statementsApi';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const shortDay = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;

/** "Sep 29 – Oct 29, 2026", "Nov 1–7, 2026", "Dec 28, 2026 – Jan 3, 2027". */
export function periodLabel(from: string | null | undefined, to: string | null | undefined) {
  if (!from || !to) return '';
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${shortDay(from)}, ${from.slice(0, 4)} – ${shortDay(to)}, ${to.slice(0, 4)}`;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${shortDay(from)}–${Number(to.slice(8, 10))}, ${to.slice(0, 4)}`;
  return `${shortDay(from)} – ${shortDay(to)}, ${to.slice(0, 4)}`;
}

/** "Oct 26 – 29", "Oct 26", "Oct 30 – Nov 2" (no year: the statement's own line says it). */
export function shortDayRange(from: string, to: string) {
  if (!from) return '';
  if (!to || to === from) return shortDay(from);
  return from.slice(0, 7) === to.slice(0, 7) ? `${shortDay(from)} – ${Number(to.slice(8, 10))}` : `${shortDay(from)} – ${shortDay(to)}`;
}

/** A statement's period from its uploads: the earliest first day and the latest last day (null with none). */
export function statementPeriodOf(uploads: readonly { periodFrom: string | null; periodTo: string | null }[]) {
  const from = uploads.map((u) => u.periodFrom).filter((d): d is string => Boolean(d)).sort()[0];
  const to = uploads.map((u) => u.periodTo).filter((d): d is string => Boolean(d)).sort().at(-1);
  return from && to ? { from, to } : null;
}

export const BANK_NAMES: Record<Issuer, string> = { amex: 'Amex', encore: 'Encore' };
export const BANK_KEYS: readonly Issuer[] = ['amex', 'encore'];

/** The Statements tab shows one bank at a time (2026-11-23): its lines only. */
export const linesOfBank = <T extends { issuer: Issuer }>(rows: readonly T[], bank: Issuer) => rows.filter((r) => r.issuer === bank);

/** "2 Encore cards not set up", "1 Amex card not set up". */
export const unsetCardsNote = (count: number, bank: Issuer) => `${count} ${BANK_NAMES[bank]} ${count === 1 ? 'card' : 'cards'} not set up`;

/** Who a line belongs to on screen: the holder we know, else the name the bank printed. */
export const holderOfLine = (l: StatementLine) => l.holderName || l.cardMember || '';

/**
 * The Statement filter's choices on this tab (owner, 2026-12-11: the Expenses panel's Statement field, turned around):
 * Matched = the line has a row in the Expenses tab (a receipt, or the Missing receipt row made from it; a row a person
 * removed doesn't count), Not matched = it has none (payments, cards not set up, lines before the check began).
 */
export const MATCH_FILTERS = [{ key: 'on', label: 'Matched' }, { key: 'off', label: 'Not matched' }] as const;
export type MatchFilter = '' | 'on' | 'off';
/**
 * The Status filter's values (owner, 2026-12-11: the same as Expenses'): Missing receipt, Draft, Waiting for approval, Sent back
 * and Approved, then the kinds of line that have no receipt to track (No receipt needed, Refunded, Card not set up, …), which
 * Expenses has no word for. Every line is exactly one of them, so the counts add up. A line a person's receipt answers takes its
 * expense's status; a line with no expense keeps the check's own (`LineStatus`).
 */
export type StatusFilter = 'all' | LineStatus | 'draft' | 'waiting' | 'sent_back' | 'approved';
const EXPENSE_STATUSES = ['draft', 'waiting', 'sent_back', 'approved'] as const;
export const statusKeyOf = (l: Pick<StatementLine, 'status' | 'expenseStatus'>): Exclude<StatusFilter, 'all'> => {
  if (l.status !== 'matched' && l.status !== 'awaiting') return l.status;
  return (EXPENSE_STATUSES as readonly string[]).includes(l.expenseStatus ?? '') ? l.expenseStatus as typeof EXPENSE_STATUSES[number] : l.status === 'awaiting' ? 'waiting' : l.status;
};
/** The Status choices in order: Expenses' four always (no Draft), then each other kind that has lines. */
export function statusChoicesOf(counts: Partial<Record<string, { count: number; cents: number }>>) {
  const extra = LINE_STATUSES.filter((s) => !['missing', 'matched', 'awaiting'].includes(s.key) && (counts[s.key]?.count ?? 0) > 0)
    .map((s) => ({ key: s.key as StatusFilter, label: s.label }));
  return [...FILTER_STATUSES.map((s) => ({ key: s.key as StatusFilter, label: s.label })), ...extra];
}

export const lineInExpenses = (l: Pick<StatementLine, 'expenseId' | 'status'>) => Boolean(l.expenseId) && l.status !== 'dismissed';

/** How many lines, and how much money, each Status choice holds (every line counted once). */
export function statusCountsOf(list: readonly Pick<StatementLine, 'status' | 'expenseStatus' | 'cents'>[]) {
  const by: Partial<Record<string, { count: number; cents: number }>> = {};
  for (const l of list) { const k = statusKeyOf(l); const c = by[k] ?? (by[k] = { count: 0, cents: 0 }); c.count += 1; c.cents += l.cents; }
  return by;
}

/**
 * What the filters count and what's listed. Every filter's choices say how many lines they would show given the others
 * (the Expenses panel's "Label · 3" format): `base` is the search and every filter but Status, `rows` is every filter,
 * `counts` are by status over `base`, and `categories` and `matches` leave out their own filter. `people` are the cardholders
 * ticked in the People field (user ids; none = everyone).
 */
export function visibleLines(lines: readonly StatementLine[], { search, status, people = [], category = '', matched = '' }: { search: string; status: StatusFilter; people?: readonly string[]; category?: string; matched?: MatchFilter }) {
  const q = search.trim().toLowerCase();
  const searched = q ? lines.filter((l) => [l.description, l.cardMember, l.holderName, l.cardLabel, l.digits, l.reference, l.cityState, l.issuer]
    .some((v) => String(v || '').toLowerCase().includes(q))) : [...lines];
  const without = (skip: 'status' | 'holder' | 'category' | 'matched' | '') => searched.filter((l) =>
    (skip === 'holder' || !people.length || people.includes(l.holderId))
    && (skip === 'category' || !category || categoryParts(l.amexCategory).main === category)
    && (skip === 'matched' || !matched || lineInExpenses(l) === (matched === 'on'))
    && (skip === 'status' || status === 'all' || statusKeyOf(l) === status));
  const base = without('status');
  const forMatches = without('matched');
  return {
    base, rows: without(''), counts: statusCountsOf(base),
    categories: categoryCounts(without('category')), categoryAll: without('category').length,
    matches: { '': forMatches.length, on: forMatches.filter(lineInExpenses).length, off: forMatches.filter((l) => !lineInExpenses(l)).length } as Record<MatchFilter, number>
  };
}

/** Each category on the lines as the bank prints it ("Merchandise", "Restaurant"), A–Z, with how many lines it has; blank ones are left out. */
export function categoryCounts(lines: readonly StatementLine[]) {
  const by = new Map<string, number>();
  for (const l of lines) { const c = categoryParts(l.amexCategory).main; if (c) by.set(c, (by.get(c) ?? 0) + 1); }
  return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count }));
}

/**
 * The statement's ledger, as the bank's own summary page reads (owner's pick, option B of "Statements by statement month",
 * 2026-12-11): Charges, + Interest, = Total (what the bank's Charges and Interest add up to), then Refunds & credits and
 * Card payments, which are not in the P&L.
 */
export function ledgerOf(t: StatementTotals) {
  return {
    charges: t.charges, interest: t.interest, credits: t.credits, payments: t.payments,
    total: { count: t.charges.count + t.interest.count, cents: t.charges.cents + t.interest.cents }
  };
}

/** Where the "Dated before Oct 30" band goes: the index of the first row dated before the statement's first day (-1: none, or no period). */
export const bandIndex = (days: readonly string[], periodFrom: string) => (periodFrom ? days.findIndex((d) => d < periodFrom) : -1);

/**
 * The People field's options on this tab: the holders of the lines, shaped as Expenses' are (`holderPeople`, so the branch
 * headings, "(you)" and deactivated people read the same). A line on a card nobody holds has no person to tick.
 */
export const linePeople = (lines: readonly StatementLine[], staff: readonly Loose[], viewer: Loose | null | undefined) =>
  holderPeople(lines.filter((l) => l.holderId).map((l) => ({ userId: l.holderId, holderName: l.holderName, cardLabel: l.cardLabel, location: l.branch ?? '' }) as unknown as Expense), staff, viewer);

/** Each cardholder on the lines, A–Z, with how many lines they have. */
export function holderCounts(lines: readonly StatementLine[]) {
  const by = new Map<string, number>();
  for (const l of lines) { const h = holderOfLine(l); if (h) by.set(h, (by.get(h) ?? 0) + 1); }
  return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count }));
}

/**
 * The words the Status filter uses (2026-11-24, "Statement row colours" board C): a matched
 * line says Matched; the rest keep the statuses' own words.
 */
export const STATUS_WORDS: Partial<Record<LineStatus, string>> = { matched: 'Matched', missing: 'Waiting for receipt' };
export const statusWord = (s: LineStatus, fallback: string) => STATUS_WORDS[s] ?? fallback;

/** "Transportation-Fuel" → the category and its kind, as the bank prints them. */
export function categoryParts(amexCategory: string) {
  const [main = '', ...rest] = String(amexCategory || '').split('-');
  return { main: main.trim(), sub: rest.join('-').trim() };
}

/** The branch pill's colour: the four branches the Customers tab colours (PartnersSheet.css), else neutral. */
export const branchClass = (branch: string) => {
  const k = branch.trim().toLowerCase().replace(/\s+/g, '-');
  return ['seattle', 'spokane', 'salt-lake-city', 'dallas'].includes(k) ? `is-${k}` : '';
};

/**
 * Who a new card can go to: active staff with no card at that bank yet (one card per person per bank),
 * A–Z, after "Leave it for now".
 */
export const personOptions = (people: readonly StaffPerson[], issuer: Issuer = 'amex') => [
  { value: '', label: 'Leave it for now', description: 'Its charges wait under Cards not set up', keywords: '' },
  ...people
    .filter((p) => p.active)
    .map((p) => ({ value: p.id, label: p.name, description: (issuer === 'encore' ? p.encoreCard : p.card) ? `Has card ${issuer === 'encore' ? p.encoreCard : p.card}: it is replaced` : [p.role.replace(/_/g, ' '), p.location].filter(Boolean).join(' · '), keywords: `${p.name} ${p.location}` }))
    .sort((a, b) => a.label.localeCompare(b.label))
];
