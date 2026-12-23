import { describe, expect, it } from 'vitest';
import { NO_FILTERS, categoryText, facetCounts, filtersFromQuery, pageParams, receiptPage, visibleExpenses, waitingCounts, type QueryRow } from './receiptListQuery.ts';
import { statusTotals } from './cardReceipts.ts';

const CATS = [
  { name: 'fuel', label: 'Fuel', subcategories: [{ name: 'truck', label: 'Truck' }] },
  { name: 'parking', label: 'Parking', subcategories: [] }
];
// A small deterministic generator, so a failure names its seed.
const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const rows = (seed: number, n: number): QueryRow[] => {
  const r = rng(seed);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!;
  return Array.from({ length: n }, (_, i) => ({
    id: `id${i}`, userId: pick(['u1', 'u2', 'u3']), status: pick(['missing', 'draft', 'waiting', 'approved', 'sent_back']), cents: Math.floor(r() * 50000),
    category: pick(['fuel', 'parking', 'other']), subcategory: pick(['', 'truck']), issuer: pick(['amex', 'encore', undefined]),
    onStatement: pick([true, false, null]), voided: r() < 0.1 ? { at: 'x' } : null, merchant: pick(['Shell', 'Home Depot', 'Cafe']), holderName: pick(['Ann', 'Bo']), location: pick(['Kent', 'Seattle'])
  }));
};

describe('receiptPage', () => {
  it('cuts pages that join back into the filtered list, with totals and counts of the whole filter', () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const list = rows(seed, 130);
      const f = { ...NO_FILTERS, ...(seed % 2 ? { category: 'fuel' } : {}), ...(seed % 3 === 0 ? { search: 'shell' } : {}), ...(seed % 5 === 0 ? { people: ['u1', 'u2'] } : {}) };
      const want = visibleExpenses(list, f, CATS);
      const joined: string[] = [];
      let pages = 1;
      for (let p = 1; p <= pages; p += 1) {
        const page = receiptPage(list, f, CATS, p, 25);
        pages = page.pages;
        joined.push(...page.rows.map((e) => e.id));
        expect(page.total).toBe(want.rows.length);
        expect(page.totals).toEqual(statusTotals(want.base));
        expect(page.shown).toEqual(statusTotals(want.rows));
        expect(page.counts).toEqual(facetCounts(list, f, CATS));
      }
      expect(joined).toEqual(want.rows.map((e) => e.id));
      expect(new Set(joined).size).toBe(joined.length);
    }
  });

  it('keeps the list order, clamps a page past the end and is one empty page for no match', () => {
    const list = rows(7, 60);
    expect(receiptPage(list, NO_FILTERS, CATS, 99, 25).page).toBe(receiptPage(list, NO_FILTERS, CATS, 99, 25).pages);
    const none = receiptPage(list, { ...NO_FILTERS, search: 'zzzz' }, CATS, 1, 25);
    expect(none).toMatchObject({ rows: [], total: 0, pages: 1, page: 1, ids: [] });
  });

  it('counts a voided row nowhere', () => {
    const list = rows(3, 80);
    const page = receiptPage(list, NO_FILTERS, CATS, 1, 100);
    expect(page.ids.every((id) => !list.find((e) => e.id === id)!.voided)).toBe(true);
  });
});

describe('query parts', () => {
  it('reads sizes and pages safely', () => {
    expect(pageParams('2', '100')).toEqual({ page: 2, size: 100 });
    expect(pageParams('x', '7')).toEqual({ page: 1, size: 50 });
    expect(pageParams('-3', undefined)).toEqual({ page: 1, size: 50 });
    expect(pageParams('1.5', '25')).toEqual({ page: 1, size: 25 });
  });
  it('reads filters from a query and ignores what it does not know', () => {
    expect(filtersFromQuery({ q: ' Shell ', status: 'waiting', people: 'a, b,,c', category: 'fuel', cardBank: 'encore', statementState: 'on' }))
      .toEqual({ search: ' Shell ', status: 'waiting', people: ['a', 'b', 'c'], category: 'fuel', bank: 'encore', statement: 'on' });
    expect(filtersFromQuery({ statementState: 'bogus' })).toEqual(NO_FILTERS);
  });
  it('words a category with its type', () => {
    expect(categoryText(CATS, { category: 'fuel', subcategory: 'truck' })).toBe('Fuel · Truck');
    expect(categoryText(CATS, { category: 'gone_one' })).toBe('gone one');
  });
  it('counts the Waiting queue, treating a decidable row without a reason as Accounting', () => {
    expect(waitingCounts([{ waitingReason: 'second' }, { waitingReason: 'asked' }, { canDecide: true }, { voided: { at: 'x' }, waitingReason: 'second' }, {}]))
      .toEqual({ all: 4, accounting: 1, second: 1, asked: 1 });
  });
});
