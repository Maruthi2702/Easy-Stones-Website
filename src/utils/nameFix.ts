import { nameTokens, normalizeName, phoneticKey, rankBySound } from './soundAlike.ts';

/**
 * EASY'S NAME CLEANUP (2026-12-20, docs/VOICE_ASSISTANT_EASY_ARCHITECTURE.md §6). The phone writes what it thinks it heard ("Calcutta
 * gold"); before Claude sorts the story, a phrase that sounds like exactly ONE known name (the product catalog, the rep's customers) is
 * replaced by that name. Never a guess: below the bar, or two names that close, and the words are left as said. A phrase the admins put
 * on Admin → Voice Assistant → Words (`heard`) is theirs and left alone (Claude applies their list). Pure; tested in nameFix.test.ts.
 *
 * Fast with thousands of names: names are indexed once by the sound of their first word and of the whole name run together, so each
 * phrase is scored only against the few names that share a sound with it, never the whole catalog.
 */

/** The longest phrase tried, in words. A product or customer name is rarely longer. */
export const MAX_PHRASE_WORDS = 4;
/** How sure a multi-word phrase must be to be replaced… */
export const FIX_SCORE = 0.86;
/** …and a one-word name, which collides with ordinary words far more often. */
export const FIX_SCORE_ONE_WORD = 0.95;
/** A one-word name shorter than this is never fixed ("Onyx" against every "on its"). */
export const ONE_WORD_MIN_LETTERS = 6;
/** A phrase shorter than a name of more words is that name run together only with at least this share of its letters. */
export const RUN_TOGETHER_LETTERS = 0.8;

type Entry = { value: string; label: string; size: number; joined: string; letters: number };
export type NameIndex = { byFirst: Map<string, Entry[]>; byJoined: Map<string, Entry[]>; sizes: Set<number> };

const push = (m: Map<string, Entry[]>, k: string, e: Entry) => { if (!k) return; const list = m.get(k); if (list) list.push(e); else m.set(k, [e]); };

/** Builds the index once per list of names (the server keeps it with its word snapshot). Duplicates (any case) count once. */
export function indexNames(names: readonly string[]): NameIndex {
  const index: NameIndex = { byFirst: new Map(), byJoined: new Map(), sizes: new Set() };
  const seen = new Set<string>();
  for (const raw of names) {
    const label = String(raw ?? '').replace(/\s+/g, ' ').trim();
    const key = normalizeName(label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const tokens = nameTokens(label);
    if (tokens.length === 1 && tokens[0].length < ONE_WORD_MIN_LETTERS) continue;
    const e: Entry = { value: key, label, size: tokens.length, joined: phoneticKey(tokens.join('')), letters: tokens.join('').length };
    push(index.byFirst, phoneticKey(tokens[0]), e);
    push(index.byJoined, e.joined, e);
    index.sizes.add(tokens.length);
  }
  return index;
}

/** The words of a text with where each sits, so a fix replaces exactly those characters and nothing around them. */
const wordsOf = (text: string) => [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’&-]*/gu)].map((m) => ({ word: m[0], start: m.index!, end: m.index! + m[0].length }));

/**
 * The text with mis-heard names fixed. `protect`: normalised phrases never to touch (the admins' `heard` words). Longest phrases first,
 * left to right, never overlapping. Several indexes (the catalog, kept; the rep's customers, per turn) are searched as one. Returns the text and how many names it fixed (logged as a count, never the words).
 */
export function fixNames(text: string, indexes: NameIndex | readonly NameIndex[], protect: ReadonlySet<string> = new Set()): { text: string; fixed: number } {
  const all = (Array.isArray(indexes) ? indexes : [indexes]) as readonly NameIndex[];
  if (!text || !all.some((x) => x.byFirst.size)) return { text, fixed: 0 };
  const words = wordsOf(text);
  const parts: string[] = [];
  let cursor = 0, fixed = 0, i = 0;
  while (i < words.length) {
    let took = 0;
    for (let n = Math.min(MAX_PHRASE_WORDS, words.length - i); n >= 1 && !took; n -= 1) {
      const span = words.slice(i, i + n);
      const phrase = text.slice(span[0].start, span[n - 1].end);
      const norm = normalizeName(phrase);
      if (protect.has(norm)) break;
      // A name never runs across a comma or a full stop: "Calacatta Venato, I need to…" must not swallow the ", I" (2026-12-31).
      if (/[,.;:!?]/.test(phrase.replace(/[.,]$/, ''))) continue;
      const tokens = nameTokens(phrase);
      // A phrase never starts or ends on a filler word ("…gold and"): those are dropped from the tokens, so the edges would differ.
      if (!tokens.length || tokens[0] !== normalizeName(span[0].word) || tokens[tokens.length - 1] !== normalizeName(span[n - 1].word)) continue;
      const first = phoneticKey(tokens[0]), joined = phoneticKey(tokens.join(''));
      // A name with more words than the phrase is only a candidate when it is the same name run together ("carraraprima"), not when its
      // extra word is merely silent in the sound key: "kalakata" alone is not "Calacatta Wow" (2026-12-31, story tests). Longer names had
      // their chance first (longest phrases are tried first), so "Calacatta Mia" said is not held back by "Calacatta Mia Gold".
      const letters = tokens.join('').length;
      const fits = (e: Entry) => e.size <= tokens.length || (e.joined === joined && letters >= RUN_TOGETHER_LETTERS * e.letters);
      const pool = new Set(all.flatMap((x) => [...(x.byFirst.get(first) ?? []), ...(x.byJoined.get(joined) ?? [])]).filter(fits));
      if (!pool.size) continue;
      const result = rankBySound([...pool], phrase);
      if (result.verdict !== 'clear') continue;
      const best = result.candidates[0];
      const one = best.option.size === 1;
      if (best.exact && phrase === best.option.label) { took = n; continue; } // already right: leave it as said
      // A one-word name that is also an everyday word ("shadow", "crystal clear", "olympic size") is left as said: changing only its
      // capitals tells Claude a product was named when it may not have been.
      if (best.exact && one) { took = n; continue; }
      if (!best.exact && best.score < (one ? FIX_SCORE_ONE_WORD : FIX_SCORE)) continue;
      // More words than the name only when they are the name split up ("smith grant it"), never a name and a word after it ("venato i").
      // The sound key drops vowels and merges t/d, so "smith grant it today" sounds like "Smith Granite": the letters must be about as many too.
      if (!best.exact && tokens.length > best.option.size
        && (joined !== best.option.joined || tokens.some((t) => t.length < 2) || letters > best.option.letters / RUN_TOGETHER_LETTERS)) continue;
      // The phrase must be about as long as the name: "gold" alone is not "Calacatta Gold".
      if (!best.exact && tokens.length < best.option.size && phoneticKey(tokens.join('')) !== phoneticKey(nameTokens(best.option.label).join(''))) continue;
      parts.push(text.slice(cursor, span[0].start), best.option.label);
      cursor = span[n - 1].end;
      fixed += 1;
      took = n;
    }
    i += took || 1;
  }
  parts.push(text.slice(cursor));
  return { text: parts.join(''), fixed };
}
