import type { SpokenVisit } from '../../utils/assistantVisit';
import { TURN_TEXT_MAX } from '../../utils/assistantContract';
import type { LocationReading } from '../../utils/visitLocation';

/**
 * EASY'S OUTBOX (2026-12-20, docs/VOICE_ASSISTANT_EASY_ARCHITECTURE.md §5): what a rep said with no signal, kept as TEXT on their own
 * phone until the card can be filled. Never audio. Never a second copy of a visit: an entry is words waiting to become a card, and only
 * the rep's own Save (with the entry's id, so a repeat answers "already saved") makes a visit.
 *
 *   waiting ──lease──▶ sending ──answer──▶ ready ──rep saves──▶ removed
 *      ▲                  │ no signal (backoff)        │ rep discards ─▶ removed
 *      └──────────────────┘ lease ran out (app closed mid-send)
 *
 * Pure functions over a list (each returns a new list), plus `readOutbox` / `writeOutbox` for this phone's storage. Tested in
 * easyOutbox.test.ts, including corrupt storage, a full outbox, another person's entries and an app killed mid-send.
 */

export const OUTBOX_MAX = 20;
/** An entry being sent is someone's for this long; after that (the app was closed mid-send) it is sent again. */
export const LEASE_MS = 60_000;
/** Waits between tries after no signal: 1 minute, doubling, at most 30 minutes. */
export const RETRY_FIRST_MS = 60_000;
export const RETRY_MAX_MS = 30 * 60_000;
export const outboxKey = (userId: string | null) => `easy.outbox.${userId || 'anon'}`;

export type OutboxCustomer = { id: string; label: string; city: string };
export type OutboxEntry = {
  /** The visit's own id, chosen when the visit started: the one the save uses, so nothing is ever saved twice. */
  id: string;
  userId: string;
  createdAt: number;
  /** The rep's day when they said it (the visit's day unless they said another). */
  day: string;
  said: string[];
  customer: OutboxCustomer | null;
  typeName: string;
  /** The card once filled (state `ready`), or what was understood before the signal went. */
  draft: SpokenVisit | null;
  reading: LocationReading | null;
  state: 'waiting' | 'sending' | 'ready';
  attempts: number;
  nextTryAt: number;
  leaseUntil: number;
};

const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const STATES = new Set(['waiting', 'sending', 'ready']);

/** One stored entry, checked; anything malformed is null (dropped on its own, never the whole outbox). */
export function validEntry(raw: unknown, userId: string): OutboxEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  if (!isStr(e.id) || !/^[0-9a-f]{24}$/.test(e.id) || e.userId !== userId || !isStr(e.day) || !/^\d{4}-\d{2}-\d{2}$/.test(e.day)) return null;
  if (!Array.isArray(e.said) || !e.said.every(isStr) || !isNum(e.createdAt) || !STATES.has(String(e.state))) return null;
  const c = e.customer as Record<string, unknown> | null;
  const customer = c && typeof c === 'object' && isStr(c.id) && isStr(c.label) ? { id: c.id, label: c.label, city: isStr(c.city) ? c.city : '' } : null;
  return {
    id: e.id, userId, createdAt: e.createdAt, day: e.day, said: (e.said as string[]).map((w) => w.slice(0, TURN_TEXT_MAX)),
    customer, typeName: isStr(e.typeName) ? e.typeName : '',
    draft: e.draft && typeof e.draft === 'object' ? (e.draft as SpokenVisit) : null,
    reading: e.reading && typeof e.reading === 'object' ? (e.reading as LocationReading) : null,
    state: e.state as OutboxEntry['state'], attempts: isNum(e.attempts) ? e.attempts : 0,
    nextTryAt: isNum(e.nextTryAt) ? e.nextTryAt : 0, leaseUntil: isNum(e.leaseUntil) ? e.leaseUntil : 0
  };
}

/** This person's entries from what storage held: someone else's, malformed or repeated ones are left out. */
export function parseOutbox(raw: string | null, userId: string): OutboxEntry[] {
  let list: unknown;
  try { list = JSON.parse(raw || '[]'); } catch { return []; }
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: OutboxEntry[] = [];
  for (const item of list) {
    const e = validEntry(item, userId);
    if (e && !seen.has(e.id)) { seen.add(e.id); out.push(e); }
  }
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

/** Keeps a new entry (or replaces one with the same id). Refused when OUTBOX_MAX are already waiting. */
export function addEntry(list: readonly OutboxEntry[], entry: OutboxEntry): { list: OutboxEntry[]; ok: boolean } {
  const rest = list.filter((e) => e.id !== entry.id);
  if (rest.length >= OUTBOX_MAX) return { list: [...list], ok: false };
  return { list: [...rest, entry].sort((a, b) => a.createdAt - b.createdAt), ok: true };
}

/**
 * The next entry to send, oldest first: a waiting one whose wait is over, or one whose sender's lease ran out. `ignoreWait` when the
 * phone has just said it is online again (or Easy was opened): the waits are for not knowing, and now there is a reason to try.
 */
export function nextToSend(list: readonly OutboxEntry[], now: number, ignoreWait = false): OutboxEntry | null {
  return list.find((e) => (e.state === 'waiting' && (ignoreWait || e.nextTryAt <= now)) || (e.state === 'sending' && e.leaseUntil <= now)) ?? null;
}

const update = (list: readonly OutboxEntry[], id: string, change: (e: OutboxEntry) => OutboxEntry) => list.map((e) => (e.id === id ? change(e) : e));
export const lease = (list: readonly OutboxEntry[], id: string, now: number) =>
  update(list, id, (e) => ({ ...e, state: 'sending', leaseUntil: now + LEASE_MS, attempts: e.attempts + 1 }));
/** The card was filled: ready for the rep to check and save. */
export const markReady = (list: readonly OutboxEntry[], id: string, draft: SpokenVisit) =>
  update(list, id, (e) => ({ ...e, state: 'ready', draft, leaseUntil: 0 }));
/** Still no signal: wait longer each time. */
export const retryDelay = (attempts: number) => Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** Math.max(0, attempts - 1));
export const markRetry = (list: readonly OutboxEntry[], id: string, now: number) =>
  update(list, id, (e) => ({ ...e, state: 'waiting', leaseUntil: 0, nextTryAt: now + retryDelay(e.attempts) }));
export const removeEntry = (list: readonly OutboxEntry[], id: string) => list.filter((e) => e.id !== id);
export const readyEntries = (list: readonly OutboxEntry[]) => list.filter((e) => e.state === 'ready');

/** What the turn that fills the card is sent with: all that was said, and what was already picked. */
export function turnFor(e: OutboxEntry): { text: string; today: string; draft?: SpokenVisit; asking: 'story' | null } {
  const text = e.said.join(' ').replace(/\s+/g, ' ').trim().slice(0, TURN_TEXT_MAX);
  const known = e.customer || e.typeName;
  const draft = known ? { ...(e.draft ?? emptyDraft()), customerQuery: e.customer?.label ?? e.draft?.customerQuery ?? '', visitType: e.typeName || e.draft?.visitType || '' } : undefined;
  return { text, today: e.day, ...(draft ? { draft } : {}), asking: e.typeName ? 'story' : null };
}
const emptyDraft = (): SpokenVisit => ({ customerQuery: '', cityHint: '', visitType: '', visitDate: '', notes: '', outcome: '', followUp: '', followUpDate: '' });

// ─── This phone's storage ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function readOutbox(userId: string | null, storage: Pick<Storage, 'getItem'> | null = safeStorage()): OutboxEntry[] {
  if (!userId || !storage) return [];
  try { return parseOutbox(storage.getItem(outboxKey(userId)), userId); } catch { return []; }
}
export function writeOutbox(userId: string | null, list: readonly OutboxEntry[], storage: Pick<Storage, 'setItem' | 'removeItem'> | null = safeStorage()): boolean {
  if (!userId || !storage) return false;
  try {
    if (list.length) storage.setItem(outboxKey(userId), JSON.stringify(list));
    else storage.removeItem(outboxKey(userId));
    return true;
  } catch { return false; }
}
function safeStorage(): Storage | null {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
}
