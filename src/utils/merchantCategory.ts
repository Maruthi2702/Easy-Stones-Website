/**
 * A merchant's usual category (2026-12-18): what a person filed their earlier receipts from a merchant under, offered as the starting
 * category on their next one. A suggestion only: the form fills it while the category is still empty, the person can change it, and
 * nothing here is ever saved on its own. Per person (their own receipts), so it never reads anyone else's, an Admin's included.
 * Shared by the server (which tallies) and the form (which looks the typed merchant up).
 */

export type UsualRow = { merchant?: unknown; category?: unknown; subcategory?: unknown; day?: unknown };
export type UsualCategory = { key: string; category: string; subcategory: string; count: number };

/** How many different merchants the answer carries (a person's own history is far smaller). */
export const USUAL_MERCHANT_CAP = 500;

/**
 * One merchant however it was typed: "SHELL #1234", "Shell", "shell, inc." read the same. Case and punctuation go, and so do store
 * numbers (a word of three or more digits); "7-Eleven" keeps its 7. Under two letters or digits there is nothing to match on.
 */
export function merchantKey(name: unknown): string {
  const words = String(name ?? '').toLowerCase().replace(/#\s*\d+/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
    .filter((w) => w && !/^\d{3,}$/.test(w));
  const key = words.join(' ');
  return key.replace(/ /g, '').length >= 2 ? key : '';
}

/** Each merchant's winning category: the one used most, the newest of those on a tie (and its newest sub-category). */
export function usualCategories(rows: readonly UsualRow[]): UsualCategory[] {
  type Tally = { count: number; newest: string; sub: string; subDay: string };
  const byKey = new Map<string, Map<string, Tally>>();
  for (const r of rows) {
    const key = merchantKey(r.merchant);
    const category = typeof r.category === 'string' ? r.category : '';
    if (!key || !category) continue;
    const day = typeof r.day === 'string' ? r.day : '';
    const sub = typeof r.subcategory === 'string' ? r.subcategory : '';
    const tallies = byKey.get(key) ?? new Map<string, Tally>();
    const t = tallies.get(category) ?? { count: 0, newest: '', sub: '', subDay: '' };
    t.count += 1;
    if (day >= t.newest) t.newest = day;
    if (day >= t.subDay) { t.subDay = day; t.sub = sub; }
    tallies.set(category, t);
    byKey.set(key, tallies);
  }
  const out: UsualCategory[] = [];
  for (const [key, tallies] of byKey) {
    let best: [string, Tally] | null = null;
    for (const entry of tallies) if (!best || entry[1].count > best[1].count || (entry[1].count === best[1].count && entry[1].newest > best[1].newest)) best = entry;
    if (best) out.push({ key, category: best[0], subcategory: best[1].sub, count: [...tallies.values()].reduce((n, t) => n + t.count, 0) });
  }
  return out.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)).slice(0, USUAL_MERCHANT_CAP);
}

type OfferedCategory = { name: string; active: boolean; subcategories?: { name: string; active: boolean }[] };

/** The category to start a typed merchant on: only one still on the list and shown, with its sub-category only if that is shown too. */
export function suggestCategory(usual: readonly UsualCategory[], merchant: unknown, categories: readonly OfferedCategory[]): { category: string; subcategory: string } | null {
  const key = merchantKey(merchant);
  if (!key) return null;
  const hit = usual.find((u) => u.key === key);
  const category = hit && categories.find((c) => c.name === hit.category && c.active);
  if (!hit || !category) return null;
  const subOk = hit.subcategory && (category.subcategories ?? []).some((s) => s.name === hit.subcategory && s.active);
  return { category: category.name, subcategory: subOk ? hit.subcategory : '' };
}
