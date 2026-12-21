/**
 * One live ticket per number on the Delivery Schedule (2026-12-21, owner's calls).
 *
 * The number is the **SO / invoice #** a delivery, will call or return carries (the SO
 * when there is one, else the invoice number) and the **Transfer #** a transfer carries
 * (both are stored in `soNumber`). Two number spaces:
 *   - `transfer`: unique company-wide, whichever branch logged it;
 *   - `order`: jobsite and will call share one space;
 *   - `return`: its own space (owner, 2026-12-21: a return may reuse its order's number, so a
 *     return of 48213 can sit beside delivery 48213; two live returns of 48213 still can't,
 *     the second says 48213/2).
 * "Live" is anything not cancelled: pending, scheduled, delayed and completed all count.
 *
 * A split delivery is told apart by a suffix the user types (`48213-1`, `48213/2`):
 * the suffix is part of the number, so `48213`, `48213-1` and `48213-2` are three
 * numbers, and `48213/1` is the same number as `48213-1`.
 *
 * The server's check, the forms' lookup, the clean-up script and the database's unique
 * index (drizzle/0058) all follow this file. The index can only do the steps SQL can, so
 * `numberKey` does **exactly those steps first** and only then adds the ones SQL can't
 * (Unicode spacing and dashes): whatever the index calls equal, this calls equal too,
 * and a number the index refuses has always been caught here first.
 */

export type NumberSpace = 'transfer' | 'order' | 'return';

/** Typed as a number but meaning "none yet": never checked, never unique. Kept in step with drizzle/0058 (a test reads it). */
export const NUMBER_PLACEHOLDERS = ['0', '-', '?', 'n/a', 'na', 'none', 'tba', 'tbd', 'unknown'] as const;

export const numberSpaceOf = (deliveryType: unknown): NumberSpace =>
  (deliveryType === 'transfer' ? 'transfer' : deliveryType === 'return' ? 'return' : 'order');

/** A ticket is live unless it is cancelled (a missing status is a new, pending ticket). */
export const isLive = (status: unknown): boolean => status !== 'cancelled';

const UNICODE_DASHES = /[\u2010-\u2015\u2212]/g;
const SPACES = /\s+/g;
/** "48213 / 1", "48213-1", "48213/1" → "48213-1": a trailing digit group after / or - is the part number. */
const TRAILING_PART = /\s*[/-]\s*(\d+)$/;

/**
 * What two numbers are compared by: trimmed, case-folded, inner spacing collapsed, and a
 * trailing /N the same as -N. '' for no number or a placeholder (those are never checked).
 */
export function numberKey(value: unknown): string {
  const raw = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : '';
  // The steps the index runs (btrim, whitespace collapse, trailing part, lower)…
  let key = raw.trim().replace(SPACES, ' ').replace(TRAILING_PART, '-$1').toLowerCase();
  // …then the ones only this side can: Unicode dashes become "-", and the part is re-read.
  key = key.replace(UNICODE_DASHES, '-').replace(TRAILING_PART, '-$1');
  if (!key || (NUMBER_PLACEHOLDERS as readonly string[]).includes(key)) return '';
  return key;
}

type NumberFields = { soNumber?: unknown; invoiceNumber?: unknown; deliveryType?: unknown; status?: unknown };

/** The number a ticket is checked by: its SO / transfer #, else its invoice number. '' = none, nothing to check. */
export function ticketNumberKey(t: NumberFields | null | undefined): string {
  if (!t) return '';
  // An SO / transfer # wins; the invoice number counts only when there is no SO at all.
  return String(t.soNumber ?? '').trim() ? numberKey(t.soNumber) : numberKey(t.invoiceNumber);
}

/** The number as the person typed it (for the banner), not the comparison key. */
export function ticketNumberText(t: NumberFields | null | undefined): string {
  if (!t) return '';
  const so = String(t.soNumber ?? '').trim();
  return so || String(t.invoiceNumber ?? '').trim();
}

/** The longest letters-and-digits run of a key: what a loose database search looks for before the exact test. */
export function searchTokenOf(key: string): string {
  const runs = key.split(/[^a-z0-9]+/).filter(Boolean);
  return runs.sort((a, b) => b.length - a.length)[0] || key;
}

/** `48213-1` → { base: '48213', part: '1' }. A base with no digit ("so" of SO-48213) isn't an order's base. */
export function splitPart(key: string): { base: string; part: string } {
  const m = /^(.*\S)-(\d+)$/.exec(key);
  return m && /\d/.test(m[1]) ? { base: m[1], part: m[2] } : { base: key, part: '' };
}

/** Does this ticket's number equal the key (same space, live, not the ticket being edited)? */
export function sameNumber(
  t: NumberFields & { id?: string }, key: string, space: NumberSpace, excludeId?: string
): boolean {
  if (!key || !isLive(t.status) || numberSpaceOf(t.deliveryType) !== space) return false;
  if (excludeId && t.id === excludeId) return false;
  return ticketNumberKey(t) === key;
}

/**
 * Tickets that are the same order as the key without being the same number: `48213` when
 * `48213-1` is typed (and the other way round), and its other parts. A hint, never a block.
 */
export function relatedNumber(
  t: NumberFields & { id?: string }, key: string, space: NumberSpace, excludeId?: string
): boolean {
  if (!key || !isLive(t.status) || numberSpaceOf(t.deliveryType) !== space) return false;
  if (excludeId && t.id === excludeId) return false;
  const other = ticketNumberKey(t);
  if (!other || other === key) return false;
  const mine = splitPart(key);
  const theirs = splitPart(other);
  if (!/\d/.test(mine.base)) return false;
  return mine.base === theirs.base;
}

/** What a ticket's number space and key are once a write is applied (the write's body over what's stored). */
export function resultingNumber(
  stored: NumberFields | null | undefined, change: NumberFields
): { space: NumberSpace; key: string; live: boolean } {
  const merged = { ...(stored || {}), ...Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined)) };
  return { space: numberSpaceOf(merged.deliveryType), key: ticketNumberKey(merged), live: isLive(merged.status) };
}

/**
 * Does this write need the number check? Only when it makes the ticket take a number it
 * didn't hold as a live ticket: a new ticket, a changed number or space, or a cancelled one
 * coming back. An ordinary edit of a ticket that already holds its number is never
 * questioned, so an old duplicate can still get its ePOD or a new date.
 */
export function needsNumberCheck(
  stored: NumberFields | null | undefined, change: NumberFields
): { space: NumberSpace; key: string } | null {
  const after = resultingNumber(stored, change);
  if (!after.key || !after.live) return null;
  const need = { space: after.space, key: after.key };
  if (!stored) return need;
  const before = resultingNumber(stored, {});
  return before.live && before.key === after.key && before.space === after.space ? null : need;
}

const DAY_WORDS = (day: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || '');
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
};

const STATUS_WORDS: Record<string, string> = {
  pending: 'pending', scheduled: 'scheduled', delayed: 'delayed', completed: 'completed'
};

/** What the 409 and the form's banner say, e.g. "Already on the schedule: Seattle, Dec 22, scheduled." */
export function takenMessage(
  twin: { location?: string; transferDestination?: string; date?: string; expectedArrivalDate?: string; status?: string; deliveryType?: string },
  { number, canSee }: { number: string; canSee: boolean }
): string {
  const label = twin.deliveryType === 'transfer' ? 'Transfer #' : 'SO / invoice #';
  const where = twin.location || 'another branch';
  const status = STATUS_WORDS[twin.status || ''] || '';
  if (!canSee) return `${label} ${number} is already on the schedule at ${where}${status ? ` (${status})` : ''}.`;
  const day = DAY_WORDS(twin.deliveryType === 'transfer' ? (twin.expectedArrivalDate || twin.date || '') : (twin.date || ''));
  const parts = [where, day || (twin.status === 'pending' ? 'no day yet' : ''), status].filter(Boolean);
  const hint = twin.deliveryType === 'transfer'
    ? ''
    : ` Delivering the rest of this order? Add /2 to the number (for example ${number.replace(TRAILING_PART, '')}/2).`;
  return `Already on the schedule: ${parts.join(', ')}.${hint}`;
}
