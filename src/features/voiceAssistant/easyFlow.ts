import { normalizeName, rankBySound } from '../../utils/soundAlike';
import type { SpokenType } from '../../utils/assistantVisit';
import type { LineDraft } from './assistantLines';
import { placeOf } from './assistantLines';
import type { NearbyCustomer } from '../../utils/assistantContract';

/**
 * EASY'S CONVERSATION RULES (2026-12-20, docs/VOICE_ASSISTANT_EASY_PLAN.md, architecture docs/VOICE_ASSISTANT_EASY_ARCHITECTURE.md §3).
 * Everything Easy says before the story and how it reads the rep's words there — written by code, instant, the same every time, no
 * network. Pure: the machine (assistantMachine.ts) calls these, the hook only feeds in what the phone knows. Tested in easyFlow.test.ts.
 *
 * Nothing here names a visit type, a customer or a product: types come from Admin → Visit Types, customers from the shared list and the
 * nearby answer. The one list that lives in code is EASY_ACTIONS, the actions registry, because an action is code: adding Add a resource
 * means building it, then adding its row here.
 */

// ─── The actions registry ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type EasyActionId = 'log_visit';
export type EasyAction = {
  id: EasyActionId;
  /** On the button. */
  label: string;
  /** In a sentence: "Do you want to log a visit today?". */
  say: string;
  /** Words that ask for it ("log a visit", "a visit", "visit"). Matched as whole words after the text is normalised. */
  words: RegExp;
};
export const EASY_ACTIONS: readonly EasyAction[] = Object.freeze([
  { id: 'log_visit', label: 'Log a visit', say: 'log a visit', words: /\b(log|add|record|enter|new|make|do)\b.*\bvisits?\b|^(a )?visits?$|\bvisits?\b/ }
]);
/** The actions this person may use, in the registry's order (the host says which it allows). */
export const actionsFor = (allowed: (id: EasyActionId) => boolean): EasyAction[] => EASY_ACTIONS.filter((a) => allowed(a.id));

// ─── Greeting ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The first word of the person's name ("Krish" from "Krish Patel", "krish.p" → "Krish"), or '' when there is none. */
export function firstNameOf(name: string | null | undefined): string {
  const first = String(name ?? '').trim().split(/[\s._@-]+/)[0] || '';
  if (!/^\p{L}/u.test(first)) return '';
  return first[0].toUpperCase() + first.slice(1);
}

export type GreetingKind = 'full' | 'short';
/** The full greeting once a day per person; a short one on every later open that day, so a rep logging back to back isn't slowed. */
export const greetingKind = (lastGreetedDay: string | null, today: string): GreetingKind => (lastGreetedDay === today ? 'short' : 'full');
export const GREETED_KEY = (userId: string | null) => `easy.greeted.${userId || 'anon'}`;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** What Easy says on opening. Waiting visits (kept with no signal) come first, so they are never forgotten. */
export function greetingLine(firstName: string, kind: GreetingKind, waiting = 0): LineDraft {
  const name = firstName ? ` ${firstName}` : '';
  const ask = kind === 'full' ? `Hey${name}, how’s your day going?` : `Hi${name}, what’s next?`;
  const waitingText = waiting > 0 ? `You have ${plural(waiting, 'visit', 'visits')} waiting for you to check.` : '';
  const text = waitingText;
  return { text, q: ask, say: [waitingText, ask].filter(Boolean).join(' ') };
}

// ─── Reading the rep's first words ───────────────────────────────────────────────────────────────────────────────────────────────────────
const norm = (t: string) => String(t || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const GOOD = /\b(good|great|well|fine|awesome|fantastic|excellent|busy|okay|ok|not bad|alright|all right|pretty good|wonderful|amazing)\b/;
const SLOW = /\b(slow|bad|tired|rough|long|hard|tough|meh|quiet|not great|not good|terrible|stressful|so so)\b/;
const YES = /^(yes|yeah|yep|yup|sure|ok|okay|please|yes please|lets do it|go ahead|do it|sounds good)$/;
/** At this many words or more, without small talk in them, the rep is already telling the visit. */
export const STORY_MIN_WORDS = 6;

export type Opening =
  | { kind: 'action'; id: EasyActionId }
  /** The rep is already telling the visit ("log a visit at Summit, we dropped samples"): the words go to the server as the first turn. */
  | { kind: 'story' }
  | { kind: 'chat'; mood: 'good' | 'slow' | 'other' }
  | { kind: 'unclear' };

/**
 * What the rep's words at the greeting or the menu mean. An action named with more said after it is a story (Easy skips the small talk
 * and the menu); an action alone is that action; "yes" picks the only action there is; small talk gets one line back.
 */
export function readOpening(text: string, actions: readonly EasyAction[], afterMenu = false): Opening {
  const t = norm(text);
  if (!t) return { kind: 'unclear' };
  const count = t.split(' ').length;
  const named = actions.find((a) => a.words.test(t));
  const mood: 'good' | 'slow' | 'other' = SLOW.test(t) ? 'slow' : GOOD.test(t) ? 'good' : 'other';
  if (named) {
    const rest = t.replace(/\b(i|id|would|like|want|wanna|to|please|can|you|lets|let|me|us|log|add|record|enter|new|make|do|a|an|the|today|visits?|hey|hi|easy|yes|yeah|ok|okay|sure)\b/g, ' ').trim();
    return rest.split(' ').filter(Boolean).length >= 2 ? { kind: 'story' } : { kind: 'action', id: named.id };
  }
  if (YES.test(t) && afterMenu && actions.length === 1) return { kind: 'action', id: actions[0].id };
  if (mood !== 'other' && count < STORY_MIN_WORDS + 2) return { kind: 'chat', mood };
  if (count >= STORY_MIN_WORDS) return { kind: 'story' };
  return afterMenu ? { kind: 'unclear' } : { kind: 'chat', mood };
}

/** One short line back to small talk, then the menu. */
export function chatReply(mood: 'good' | 'slow' | 'other'): string {
  return mood === 'good' ? 'Glad to hear it.' : mood === 'slow' ? 'Hope it picks up.' : 'Okay.';
}

/** "How can I help? Do you want to log a visit today?" — the top two actions named, "or something else?" when there are more. */
export function menuLine(actions: readonly EasyAction[], lead = ''): LineDraft {
  const named = actions.slice(0, 2).map((a) => a.say);
  const choice = !named.length ? 'What can I do for you?'
    : actions.length === 1 ? `Do you want to ${named[0]} today?`
    : `Do you want to ${named.join(' or ')}${actions.length > 2 ? ', or something else' : ''}?`;
  return { text: lead, q: choice, say: [lead, choice].filter(Boolean).join(' ') };
}
export const MENU_AGAIN: LineDraft = { text: 'Sorry, I didn’t get that.', q: 'Tap what you want to do.', say: 'Sorry, I didn’t get that. Tap what you want to do.' };

// ─── Which customer ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** How many of the list Easy reads aloud (the screen shows them all). */
export const CUSTOMERS_SPOKEN = 3;

const miles = (m: number) => (m < 0.1 ? 'right here' : `${m.toFixed(1)} miles`);
/** A nearby answer as cards: an unlogged stop says so (with its time on the rep's clock); a near one says how far. */
export function nearbyCards(list: readonly NearbyCustomer[], timeOf: (iso: string) => string): { id: string; label: string; city: string; note: string }[] {
  return list.map((c) => ({
    id: c.id, label: c.label, city: c.city,
    note: c.stoppedAt ? `Stopped here at ${timeOf(c.stoppedAt)}, not logged` : c.miles > 0 ? miles(c.miles) : ''
  }));
}

/** "Which customer?" with the list read out: the stop first, then the nearest, numbered as the screen numbers them. */
export function customersLine(cards: readonly { id: string; label: string; city: string; note?: string }[], opts: { rough?: boolean; loading?: boolean } = {}): LineDraft {
  if (!cards.length) {
    return opts.loading
      ? { text: 'Finding customers near you…', q: 'Which customer?', say: 'Which customer?' }
      : { text: '', q: 'Which customer?', say: 'Which customer? Say the name, or tap Someone else.' };
  }
  const lead = opts.rough ? 'Customers around here:' : 'Customers near you:';
  const read = cards.slice(0, CUSTOMERS_SPOKEN).map((c, i) => `${i + 1}, ${placeOf(c)}`).join('. ');
  return { text: lead, q: 'Which customer?', say: `Which customer? ${read}. Or say another name.` };
}

// ─── What kind of visit ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** How many type labels Easy says aloud (the chips show more). */
export const TYPES_SPOKEN = 3;
/** "What kind of visit do you want to log today? Quick note, follow-up, or in-person meeting?" — the managers' labels, their order. */
export function typeAskLine(types: readonly SpokenType[], justPicked: string): LineDraft {
  const labels = types.filter((t) => t.active !== false).slice(0, TYPES_SPOKEN).map((t) => (t.label || t.name).toLowerCase());
  const options = labels.length > 1 ? `${labels.slice(0, -1).join(', ')}, or ${labels[labels.length - 1]}?` : labels[0] ? `${labels[0]}?` : '';
  const text = justPicked ? `Got it, ${justPicked}.` : '';
  const q = 'What kind of visit do you want to log today?';
  return { text, q, say: [text, q, options].filter(Boolean).join(' ') };
}

/** Which shown type a spoken answer names: its label or name said outright, else the one type it clearly sounds like; '' otherwise. */
export function matchTypeWords(text: string, types: readonly SpokenType[]): string {
  const shown = types.filter((t) => t.active !== false);
  const t = ` ${normalizeName(text)} `;
  if (!t.trim() || !shown.length) return '';
  const said = shown.filter((x) => [x.label, x.name].some((n) => n && t.includes(` ${normalizeName(n)} `)));
  if (said.length) return said.sort((a, b) => (b.label || b.name).length - (a.label || a.name).length)[0].name;
  const ranked = rankBySound(shown.map((x) => ({ value: x.name, label: x.label || x.name })), text);
  return ranked.verdict === 'clear' ? ranked.candidates[0].option.value : '';
}

// ─── The story, the read-back, the next one ──────────────────────────────────────────────────────────────────────────────────────────────
export const STORY_LINE: LineDraft = { text: '', q: 'Go ahead, tell me how it went.', say: 'Go ahead, tell me how it went.' };
export const NEXT_NEARBY: LineDraft = { text: 'Saved.', q: 'Log another one nearby?', say: 'Saved. Log another one nearby?' };

/** Said when there is no signal: the words are kept on the phone and the card is filled once it's back. Fixed words, never the AI's. */
export const KEPT_OFFLINE: LineDraft = {
  text: 'No signal right now. I’ve kept what you said on this phone.',
  q: 'I’ll fill in the card when you’re back online, for you to check and save.',
  say: 'No signal right now. I’ve kept what you said, and I’ll fill in the card when you’re back online.'
};
