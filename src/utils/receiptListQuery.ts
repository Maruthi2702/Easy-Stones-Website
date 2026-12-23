import { FILTER_STATUSES, BANK_FILTERS, onBank, statusTotals, subLabel } from './cardReceipts.ts';

/**
 * What narrows the Expenses / Waiting for me list (the Filters panel, the search box, the status tiles) — one rule for the
 * screen and the server (2026-12-23, speed plan phase 3): `visibleExpenses` in `cardReceiptsView.ts` is these functions, and
 * `GET /api/card-receipts/expenses/page` answers with them, so a page cut on the server holds exactly what the browser would
 * have shown. Never write a second copy of a filter.
 */
export type ReceiptFilters = { search: string; status: string; people: string[]; category: string; bank: string; statement: string };
export const NO_FILTERS: ReceiptFilters = { search: '', status: 'all', people: [], category: '', bank: '', statement: '' };

type CategoryLike = { name: string; label: string; subcategories?: readonly { name: string; label: string }[] };
/** The fields a filter reads off a row (the list's view of an expense). */
export type QueryRow = {
  id: string; userId: string; status: string; cents: number; category: string; subcategory?: string; issuer?: string;
  onStatement?: boolean | null; voided?: unknown; merchant?: string; holderName?: string; cardLabel?: string; note?: string;
  purpose?: string; customerName?: string; location?: string;
};

export const categoryLabel = (categories: readonly CategoryLike[], name: string) =>
  categories.find((c) => c.name === name)?.label || (name ? name.replace(/_/g, ' ') : '');

/** "Gas · Truck": the category and, when it has one, the type. */
export const categoryText = (categories: readonly CategoryLike[], e: { category: string; subcategory?: string }) => {
  const sub = e.subcategory ? subLabel(categories.find((c) => c.name === e.category), e.subcategory) : '';
  return [categoryLabel(categories, e.category), sub].filter(Boolean).join(' · ');
};

/** 'on' for an expense a bank report line answers — a matched receipt, or a Missing receipt row made from the line (the green row) — else 'off'. */
export const statementState = (e: { onStatement?: boolean | null }) => (e.onStatement === true ? 'on' : 'off');

/**
 * `base` is the list before the status tile and search (what the tiles count), `rows` what's shown. Voided ones stay out.
 */
export function visibleExpenses<T extends QueryRow>(list: readonly T[], f: ReceiptFilters, categories: readonly CategoryLike[]) {
  const base = list.filter((e) => !e.voided
    && (!f.people.length || f.people.includes(e.userId))
    && (!f.category || e.category === f.category)
    && (!f.statement || statementState(e) === f.statement)
    && onBank(e, f.bank));
  const q = f.search.trim().toLowerCase();
  const rows = base.filter((e) => (f.status === 'all' || e.status === f.status)
    && (!q || [e.merchant, e.holderName, e.cardLabel, e.note, e.purpose, e.customerName, categoryText(categories, e), e.location]
      .some((v) => String(v || '').toLowerCase().includes(q))));
  return { base, rows, totals: statusTotals(base), shown: statusTotals(rows) };
}

/** What each Filters choice would show with the others as they are now: the number beside it (the panel's counts). */
export function facetCounts<T extends QueryRow>(list: readonly T[], f: ReceiptFilters, categories: readonly CategoryLike[]) {
  const n = (patch: Partial<ReceiptFilters>) => visibleExpenses(list, { ...f, ...patch }, categories).rows.length;
  return {
    status: Object.fromEntries([['all', n({ status: 'all' })], ...FILTER_STATUSES.map((s) => [s.key, n({ status: s.key })])]) as Record<string, number>,
    bank: Object.fromEntries([['', n({ bank: '' })], ...BANK_FILTERS.map((b) => [b.key, n({ bank: b.key })])]) as Record<string, number>,
    statement: Object.fromEntries([['', n({ statement: '' })], ...(['on', 'off'] as const).map((s) => [s, n({ statement: s })])]) as Record<string, number>,
    category: Object.fromEntries([['', n({ category: '' })], ...categories.map((c) => [c.name, n({ category: c.name })])]) as Record<string, number>
  };
}

export const PAGE_SIZES: readonly number[] = [25, 50, 100];
/** A page number and size as the list may be asked for them (anything else → page 1 of 50). */
export const pageParams = (page: unknown, limit: unknown) => {
  const size = PAGE_SIZES.includes(Number(limit)) ? Number(limit) : 50;
  const p = Number.isInteger(Number(page)) && Number(page) >= 1 ? Number(page) : 1;
  return { page: p, size };
};

/** A filter as it travels in a query string (`people` a comma list); unknown shapes fall back to "no filter". */
export function filtersFromQuery(q: Record<string, unknown>): ReceiptFilters {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    search: s(q.q).slice(0, 200),
    status: s(q.status) || 'all',
    people: s(q.people).split(',').map((x) => x.trim()).filter(Boolean).slice(0, 500),
    category: s(q.category),
    bank: s(q.cardBank),
    statement: s(q.statementState) === 'on' || s(q.statementState) === 'off' ? s(q.statementState) : ''
  };
}

/** One page of the filtered list with the numbers the screen shows beside it. */
export function receiptPage<T extends QueryRow>(list: readonly T[], f: ReceiptFilters, categories: readonly CategoryLike[], page: unknown, limit: unknown) {
  const { page: want, size } = pageParams(page, limit);
  const { rows, totals, shown } = visibleExpenses(list, f, categories);
  // The list keeps the order the database gave it (day, then entered, then id — newest first): a total order, so a page never repeats or skips a row.
  const sorted = rows;
  const pages = Math.max(1, Math.ceil(sorted.length / size));
  const at = Math.min(want, pages);
  return {
    rows: sorted.slice((at - 1) * size, at * size),
    page: at, pages, rowsPerPage: size, total: sorted.length,
    totals, shown,
    counts: facetCounts(list, f, categories),
    /** Every matching id in order, so Select all and the arrows can reach past the page without the rows. */
    ids: sorted.map((e) => e.id)
  };
}

/** Waiting for me's queue counts: All · Needs Accounting · Needs second approval · Asked of me (voided ones aren't counted). */
export function waitingCounts(list: readonly (Pick<QueryRow, 'voided'> & { waitingReason?: string | null; canDecide?: boolean })[]) {
  const n: Record<'all' | 'accounting' | 'second' | 'asked', number> = { all: 0, accounting: 0, second: 0, asked: 0 };
  for (const e of list) {
    if (e.voided) continue;
    n.all += 1;
    // An older answer without `waitingReason` counts a decidable one as the Accounting kind.
    const r = e.waitingReason ?? (e.canDecide ? 'accounting' : null);
    if (r === 'accounting' || r === 'second' || r === 'asked') n[r] += 1;
  }
  return n;
}
