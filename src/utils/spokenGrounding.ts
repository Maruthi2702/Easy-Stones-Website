/**
 * Keeps the voice assistant's short fields to what the rep actually said (2026-12-20, after Krish's test on build 23: "follow up on
 * what's going on on the par for the 27th" came back as "Follow up on the color palette for 2027 · Mon, Dec 28").
 *
 * Claude tidies the outcome and the follow-up into a few words. That is useful while it only re-orders and trims the rep's own words,
 * and wrong the moment it fills a mis-heard word with a guess ("par" → "color palette", taking "color" from another sentence) or turns
 * a day of the month into something else. So Claude also hands back the exact words each field came from (`outcomeSaid`,
 * `followUpSaid`), and code checks, without asking Claude again:
 *
 *   - the quoted words really are in what was said (a quote Claude made up counts as no quote);
 *   - every word of the tidied field is in those words (allowing "call" / "calling", "price" / "pricing");
 *   - if not, the rep's own words are used instead, lightly tidied. A field that can't be traced to anything said is left empty.
 *
 * And a day of the month said with the follow-up ("on the 27th", "January 5th") is its date: it wins over a date Claude worked out
 * from "next week". Pure and tested (spokenGrounding.test.ts). No other place re-implements these rules.
 */

/** Words that carry no meaning of their own: a tidied field may add or drop them freely. Language, not settings. */
const FUNCTION_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'to', 'of', 'on', 'in', 'at', 'for', 'with', 'about', 'from', 'by', 'up', 'out', 'off', 'over',
  'into', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'it', 'its', 'this', 'that', 'these', 'those', 'them', 'they', 'their',
  'theyre', 'him', 'her', 'his', 'she', 'he', 'we', 'us', 'our', 'you', 'your', 'i', 'me', 'my', 'will', 'would', 'should', 'can',
  'could', 'do', 'does', 'did', 'have', 'has', 'had', 'get', 'got', 'go', 'going', 'need', 'needs', 'then', 'so', 'also', 'any',
  'some', 'all', 'again', 'just', 'there', 'here', 'what', 'whats', 'which', 'who', 'very', 'really', 'yeah', 'ok', 'okay'
]);

/** Lower case, apostrophes dropped ("what's" → "whats"), everything else that isn't a letter or digit a space. */
export const plainWords = (text: string): string[] =>
  String(text || '').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);

/** Two words are the same word when equal, or when both are 4+ letters and share their first four ("call" / "calling"). Digits must match exactly. */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (/\d/.test(a) || /\d/.test(b)) return false;
  return a.length >= 4 && b.length >= 4 && a.slice(0, 4) === b.slice(0, 4);
}

/** True when the quote, word for word, is part of what was said (punctuation and case aside). A quote of no words is not. */
export function quotedFrom(quote: string, said: string): boolean {
  const q = plainWords(quote);
  if (!q.length) return false;
  return ` ${plainWords(said).join(' ')} `.includes(` ${q.join(' ')} `);
}

/** The words of `value` that mean something and are not in `source`: what Claude added. Empty when the field is all the rep's own. */
export function addedWords(value: string, source: string): string[] {
  const from = plainWords(source);
  return plainWords(value).filter((w) => !FUNCTION_WORDS.has(w) && !from.some((s) => sameWord(w, s)));
}

/** How a spoken follow-up often starts, dropped so the field reads as a task ("I need to call them" → "Call them"). */
const LEADS = /^(?:(?:and|so|also|then|um|uh|yeah|ok|okay)\s+)*(?:(?:i|we)\s+(?:need|have|want|got)\s+to|(?:i|we)\s+(?:will|shall|ll|should|must)|(?:i|we)ll|(?:need|have|going|got)\s+to|gonna)\s+/i;

/** The rep's quoted words as a field: filler and "I need to" off the front, a capital first letter, no trailing full stop. */
export function tidyQuote(quote: string): string {
  const t = String(quote || '').replace(/\s+/g, ' ').trim().replace(/[’]/g, '\'').replace(/^[^\p{L}\p{N}]+|[\s.,;:!?]+$/gu, '');
  const plain = t.replace(/'/g, '');
  const lead = LEADS.exec(plain);
  // The lead was matched on the text without apostrophes ("I'll" = "Ill"): cut the same number of words from the real text.
  const body = lead ? t.split(' ').slice(lead[0].trim().split(/\s+/).length).join(' ') : t;
  return body ? body.charAt(0).toUpperCase() + body.slice(1) : '';
}

/**
 * The field as it may be shown: Claude's tidy when every meaningful word is in the words it came from, else those words themselves,
 * else "". With no usable quote the whole of what was said is the check (a field with a word nobody said is dropped, never guessed).
 */
export function groundField(value: string, quote: string, said: string): string {
  const v = String(value || '').trim();
  if (!v || saysNothing(v)) return '';
  const q = quotedFrom(quote, said) ? String(quote) : '';
  // A tidy that dropped the rep's "not" / "won't" says the opposite of what they said (2026-12-31: "they are not interested" came back
  // as "Interested"): their own words are used instead. Every added word is caught below; a dropped negative has to be looked for.
  if (q && hasNegative(q) && !hasNegative(v)) return saysNothing(q) ? '' : tidyQuote(q);
  if (!addedWords(v, q || said).length) return v;
  return q && !saysNothing(q) ? tidyQuote(q) : '';
}

/** Words that turn a sentence round ("not interested", "won't order"), apostrophes dropped as plainWords drops them. */
const NEGATIVES = new Set([
  'not', 'no', 'never', 'nobody', 'nothing', 'none', 'nor', 'neither', 'cannot', 'cant', 'dont', 'doesnt', 'didnt', 'wont', 'wouldnt',
  'isnt', 'arent', 'wasnt', 'werent', 'havent', 'hasnt', 'hadnt', 'shouldnt', 'couldnt', 'without'
]);
/** "no wait", "no actually", "no sorry": the rep correcting themselves, not saying no. */
const SELF_CORRECTION = /\bno (?:wait|actually|sorry|i mean|make (?:that|it)|scratch that|hold on)\b/g;
export const hasNegative = (text: string): boolean =>
  plainWords(plainWords(text).join(' ').replace(SELF_CORRECTION, ' ')).some((w) => NEGATIVES.has(w));

/**
 * True when a field's whole text only says there is nothing to record ("None", "No follow-up needed", "N/A"): the field is then empty,
 * not a follow-up or an outcome that reads "None" (2026-12-31, story tests). "Not interested" is an outcome and is not this.
 */
export function saysNothing(text: string): boolean {
  const t = plainWords(text).join(' ');
  return /^(?:none|nothing|n a|na|nil|no|nope|no (?:outcome|result|results)(?: yet)?|nothing (?:yet|needed|to do|to report|for now)|not (?:needed|required|necessary|applicable)|no (?:next steps?|action|action needed)|no (?:follow ?ups?|followups?)(?: (?:is |was )?(?:needed|required|necessary|planned|for now|yet))?|(?:there is |theres )?no need(?: to follow ?up)?|(?:i |we )?(?:dont|do not) need (?:a |to )?follow ?up)$/.test(t);
}

// ─── A day of the month said with the follow-up ─────────────────────────────────────────────────────────────────────────────────────────

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_AT = new Map<string, number>(MONTHS.flatMap((m, i) => [[m, i], [m.slice(0, 3), i]] as [string, number][]).concat([['sept', 8]]));
const MONTH = `(${[...MONTH_AT.keys()].sort((a, b) => b.length - a.length).join('|')})`;
// "the 27th", "27th", "December 27th", "Dec 27", "the 27th of December". A bare number ("27 slabs") is never a day.
const DAY_RE = new RegExp(`\\b(?:${MONTH}\\.?\\s+(?:the\\s+)?(\\d{1,2})(st|nd|rd|th)?|(?:the\\s+)?(\\d{1,2})(st|nd|rd|th)(?:\\s+of\\s+${MONTH})?)\\b`, 'gi');
/** Months that are also everyday words ("we may 2 of them"): a number after them is a day only with st / nd / rd / th. */
const WORD_MONTHS = new Set(['may', 'march', 'mar']);

export type SaidDay = { day: number; month: number | null };

/** Words that may follow a day said on its own ("on the 27th to check", "the 5th in the morning", "the 9th, Friday"). */
const AFTER_A_DAY = new Set([
  'of', 'at', 'to', 'and', 'or', 'then', 'so', 'for', 'about', 'with', 'in', 'on', 'by', 'if', 'when', 'before', 'after', 'around', 'ish',
  'next', 'this', 'please', 'too', 'as', 'morning', 'afternoon', 'evening', 'night', 'is', 'works', 'maybe', 'latest', 'sunday',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'i', 'we', 'he', 'she', 'they', 'it', 'see', 'call', 'check',
  'send', 'follow', 'that', 'which', 'just', 'again', 'okay', 'ok', 'thanks', 'um', 'uh', 'also', 'first', 'thing', 'end'
]);
/** True when the words right after an ordinal start with an ordinary word that isn't one a day is followed by: "2nd kitchen". */
function countsAThing(rest: string): boolean {
  const next = /^\s+([\p{L}'’]+)/u.exec(rest);
  if (!next) return false;
  return !AFTER_A_DAY.has(next[1].toLowerCase().replace(/['’]/g, ''));
}

/** The one day of the month said in these words, or null (none, or two different ones: then it isn't clear which is meant). */
export function dayOfMonthSaid(text: string): SaidDay | null {
  const found: SaidDay[] = [];
  for (const m of String(text || '').matchAll(DAY_RE)) {
    const [, monthA, dayA, suffixA, dayB, , monthB] = m;
    if (monthA && !suffixA && WORD_MONTHS.has(monthA.toLowerCase())) continue;
    // "the 2nd kitchen", "the 3rd floor": an ordinal with a thing after it counts something, it isn't a day (2026-12-31, story tests).
    if (!monthA && !monthB && countsAThing(String(text).slice(m.index! + m[0].length))) continue;
    const day = Number(dayA ?? dayB);
    const name = (monthA ?? monthB)?.toLowerCase().replace('.', '');
    if (day >= 1 && day <= 31) found.push({ day, month: name ? MONTH_AT.get(name)! : null });
  }
  const days = new Set(found.map((f) => f.day));
  if (days.size !== 1) return null;
  const month = found.find((f) => f.month !== null)?.month ?? null;
  return { day: found[0].day, month };
}

const ymd = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** The first real day on or after `today` (YYYY-MM-DD) with that day of the month (and month, when said); '' when none in a year. */
export function nextDayOfMonth(said: SaidDay, today: string): string {
  const [y, m, d] = today.split('-').map(Number);
  if (!y || !m || !d) return '';
  for (let k = 0; k <= 12; k++) {
    const month = (m - 1 + k) % 12;
    const year = y + Math.floor((m - 1 + k) / 12);
    if (said.month !== null && month !== said.month) continue;
    if (said.day > daysIn(year, month)) continue;
    if (k === 0 && said.day < d) continue;
    return ymd(year, month, said.day);
  }
  return '';
}

/** The follow-up's date: a day of the month the rep said with it wins; otherwise Claude's own date stands. */
export function followUpDayFrom(claudeDay: string, quote: string, said: string, today: string): string {
  if (!quotedFrom(quote, said)) return claudeDay;
  const day = dayOfMonthSaid(quote);
  if (!day) return claudeDay;
  return nextDayOfMonth(day, today) || claudeDay;
}
