import { EMPTY_SPOKEN_VISIT, nextQuestion, QUESTION_TEXT } from '../../utils/assistantVisit';
import type { Asking, Question, SpokenType, SpokenVisit } from '../../utils/assistantVisit';
import { visitFieldsOf } from '../../utils/typeLists';
import { visitValuesToSave } from '../../utils/visitForm';
import type { LocationReading } from '../../utils/visitLocation';
import type { SoundVerdict } from '../../utils/soundAlike';
import {
  addLine, CHANGE_AGAIN, NO_CHANGE, OPENING, PHOTO_TAP, PICK_AGAIN, PICK_TAP, pickLine, placeOf, questionLine, readBackLine, repLine, SAVED, typeLabelOf, WAIT_LOCATION
} from './assistantLines';
import type { LineDraft, LogLine } from './assistantLines';
import { photoValues } from './visitPhotos';
import {
  chatReply, customersLine, greetingLine, KEPT_OFFLINE, matchTypeWords, MENU_AGAIN, menuLine, NEXT_NEARBY, readOpening, STORY_LINE, typeAskLine
} from './easyFlow';
import type { EasyAction, EasyActionId, GreetingKind } from './easyFlow';
import type { PhotoTarget, VisitPhoto } from './visitPhotos';

/**
 * The voice assistant's conversation as a PURE state machine (plan: docs/VOICE_ASSISTANT_PLAN.md, "The conversation" and
 * "Failure ladder"). No React, no network, no speech: the hook (useAssistant.ts) feeds it events and does what its state
 * asks (start the mic, call the server, save). Tested in assistantMachine.test.ts — every transition and every failure.
 *
 *   idle → permission → listening → thinking → pick | ask | confirm → saving → saved
 *                          └─ error (permission denied · nothing heard · turn failed) · typing · search
 *   Cancel works from every state. Nothing is saved without Save on the confirm card.
 *
 * Code decides, Claude only extracts: the customer is ranked by the hook (soundAlike) and handed in with the turn; what
 * to ask next is `nextQuestion`. A tap (customer, type, an edited field) always wins over what was heard.
 */

export type Phase =
  | 'idle' | 'permission' | 'listening' | 'thinking' | 'pick' | 'ask' | 'confirm' | 'search' | 'typing' | 'saving' | 'saved' | 'error'
  /** Easy (2026-12-20): the greeting, the action menu, the nearby customer list, and the words kept with no signal. */
  | 'greeting' | 'menu' | 'customers' | 'kept';

export type ErrorKind = 'permission-denied' | 'nothing-heard' | 'turn-failed';
/** Why a turn failed (the server's `reason`, plus what the client adds). */
export type FailureWhy = 'empty' | 'refused' | 'unreadable' | 'failed' | 'busy' | 'limit' | 'unavailable' | 'forbidden' | 'network';

/** A customer as the assistant shows one: the name, the city, and a line of who it belongs to / which branch (for "Which one?"). */
export type Candidate = { id: string; label: string; city: string; note?: string };
export type RankLite = { verdict: SoundVerdict; candidates: Candidate[] };

export type EditableField = 'visitType' | 'visitDate' | 'notes' | 'outcome' | 'followUp' | 'followUpDate';

export interface AssistantState {
  phase: Phase;
  /** Where Back from typing / search returns to. */
  from: Phase | null;
  draft: SpokenVisit;
  /** The customer, once picked (a clear match, a tap on a card, or a search). */
  customer: Candidate | null;
  /** "Which one?" cards. */
  candidates: Candidate[];
  /** The shown visit types, in the managers' order (useVisitTypes().active). */
  types: SpokenType[];
  /** The question the mic is open for; null for the first sentence; `change` while a correction said at the read-back is worked out. */
  asking: Asking | null;
  skipped: Question[];
  /** The words of the turn in flight / last. */
  heard: string;
  /** Every turn's words, in order — they go into the form's Notes if the assistant gives up. */
  said: string[];
  /** The live words while listening. */
  partial: string;
  mic: 'off' | 'on';
  /** What was heard when no customer fitted ('' when no name was said). */
  customerMiss: string;
  /** "Didn't catch that" retries used. */
  retries: number;
  /** `code`: what the phone's recognizer reported when the microphone failed (shown small, so a problem can be told apart). */
  error: { kind: ErrorKind; why?: FailureWhy; code?: string } | null;
  /** The visit just saved; `image` is what it holds as stored (the server's links), so photos added after saving go on the end. */
  saved: { visitId: string; customerId: string; undoUntil: number; image: string[] } | null;
  /** Photos and PDFs on the visit being logged (visitPhotos.ts). */
  photos: VisitPhoto[];
  /** The Add photos sheet is open, for the visit being logged or the one just saved. The mic is shut while it is. */
  picking: PhotoTarget | null;
  /** The rep asked for a photo by voice: the Add photos button is lit until they use it. */
  photoHint: boolean;
  /** Why a picked file wasn't added (too big, not a photo or PDF); '' when nothing was refused. */
  photoNote: string;
  /** Photos added to the visit just saved: how many are going up, how many landed, and whether the last try failed. */
  afterPhotos: { adding: number; added: number; failed: boolean };
  undo: 'ready' | 'working' | 'failed' | 'expired';
  lastResult: 'saved' | 'undone' | 'save-failed' | 'cancelled' | null;
  today: string;
  /** Turns sent this session (for the limit message and the tests). */
  turns: number;
  /** The conversation (two-way voice): the assistant's lines and the rep's words, oldest first. The hook says each new assistant line. */
  log: LogLine[];
  /** The mic is resting at "Which one?" or the read-back (nothing said for a while, or a command was heard); a tap on the mic opens it. */
  micPaused: boolean;
  /** Spoken choices at "Which one?" that matched no card. */
  misses: number;
  /** Bumped to open the mic again in the same state (a tap on the mic, a choice to say again). */
  listenSeq: number;
  /** Easy's flow (greeting → menu → nearby customers → type → story): who to greet and the actions this person may use. null = the
   *  first sentence opens straight away, as before Easy. */
  easy: { firstName: string; greeting: GreetingKind; actions: EasyAction[] } | null;
  /** The visit's own id, chosen when it starts: every save of it uses this id, so a retry or a replay never makes two visits. */
  visitId: string;
  /** The nearby list (stops not logged, then the nearest), loaded while Easy says hello. */
  nearby: { cards: Candidate[]; rough: boolean; loading: boolean };
  /** "Tell me how it went" was asked: it isn't asked again, and after it only a required field is asked. */
  storyAsked: boolean;
  /** Visits kept with no signal that are waiting (said in the greeting). */
  waiting: number;
  /** This visit is one kept with no signal, being checked before it is saved. */
  reviewing: boolean;
}

export const MAX_RETRIES = 2;
export const UNDO_WINDOW_MS = 10_000;
export const TYPE_CHOICES_SHOWN = 4;
/** An answer to "What kind of visit?" this long is a story, not a type (a type is a few words: "sales meeting", "drop-off"). */
export const STORY_MIN_WORDS = 8;
const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

export const initialState: AssistantState = Object.freeze({
  phase: 'idle', from: null, draft: { ...EMPTY_SPOKEN_VISIT }, customer: null, candidates: [], types: [], asking: null, skipped: [],
  heard: '', said: [], partial: '', mic: 'off', customerMiss: '', retries: 0, error: null, saved: null, undo: 'ready', lastResult: null,
  today: '', turns: 0, log: [], micPaused: false, misses: 0, listenSeq: 0,
  photos: [], picking: null, photoHint: false, photoNote: '', afterPhotos: { adding: 0, added: 0, failed: false },
  easy: null, visitId: '', nearby: { cards: [], rough: false, loading: true }, storyAsked: false, waiting: 0, reviewing: false
}) as AssistantState;

/** A visit kept with no signal, handed back to be checked (easyOutbox.ts). */
export type ReviewVisit = { id: string; customer: Candidate | null; draft: SpokenVisit; said: string[]; day: string };

export type AssistantEvent =
  | { type: 'OPEN'; today: string; types: SpokenType[]; available: boolean; permission: 'granted' | 'denied' | 'undetermined';
      /** Easy's flow; absent = the first sentence opens straight away. */
      easy?: { firstName: string; greeting: GreetingKind; actions: EasyAction[]; waiting: number }; visitId?: string }
  /** The nearby list arrived (or the recent customers, without a location). */
  | { type: 'NEARBY'; cards: Candidate[]; rough: boolean }
  /** The visit types arrived or changed (Admin → Visit Types) while the sheet is open: a first open can come before the list loads. */
  | { type: 'TYPES'; types: SpokenType[] }
  | { type: 'PICK_ACTION'; id: EasyActionId }
  /** Words said at the customer list, with how they rank against the whole customer list (the hook ranks them, on the phone). */
  | { type: 'CUSTOMER_HEARD'; text: string; rank: RankLite }
  /** Check a visit kept with no signal. */
  | { type: 'REVIEW'; visit: ReviewVisit }
  | { type: 'PERMISSION_RESULT'; granted: boolean }
  | { type: 'MIC'; on: boolean }
  /** The recognizer failed while listening: `denied` = the microphone / speech permission is off. */
  | { type: 'MIC_FAILED'; denied: boolean; code?: string }
  | { type: 'PARTIAL'; text: string }
  | { type: 'DONE'; text: string }
  /** A command was heard at the read-back ("yes, save it"): the rep's words go in the conversation and the mic rests while the hook acts. */
  | { type: 'HEARD'; text: string }
  /** The assistant says a fixed line the hook decided on (the location isn't in yet). */
  | { type: 'SAY'; line: 'wait-location' }
  /** A tap on the resting mic: listen again. */
  | { type: 'MIC_RESUME' }
  /** Rest the mic at "Which one?" / the read-back (the rep opened a line to fix it by hand). */
  | { type: 'MIC_REST' }
  | { type: 'TYPE_INSTEAD' }
  | { type: 'SUBMIT_TYPED'; text: string }
  | { type: 'BACK' }
  | { type: 'TURN_OK'; draft: SpokenVisit; rank: RankLite | null; /** The server's own words for the recording, when it heard one. */ heard?: string }
  | { type: 'TURN_FAILED'; why: FailureWhy; heard?: string }
  | { type: 'PICK_CUSTOMER'; customer: Candidate }
  | { type: 'OPEN_SEARCH' }
  | { type: 'PICK_TYPE'; name: string }
  | { type: 'EDIT'; field: EditableField; value: string }
  | { type: 'SKIP' }
  | { type: 'RETRY' }
  | { type: 'SAVE'; ready: boolean }
  | { type: 'SAVE_OK'; visitId: string; customerId: string; now: number; image?: string[] }
  /** The Add photos sheet opens (for the visit being logged, or the one just saved) / closes. */
  | { type: 'PHOTOS_OPEN'; target: PhotoTarget }
  | { type: 'PHOTOS_CLOSE' }
  | { type: 'PHOTOS_ADD'; photos: VisitPhoto[]; refused?: string }
  | { type: 'PHOTO_READY'; id: string; url: string | null }
  | { type: 'PHOTO_REMOVE'; id: string }
  /** "Add a photo" was said: the iPhone needs a tap, so the assistant points at the button. */
  | { type: 'PHOTO_WORDS'; text: string }
  /** Photos going onto the visit just saved: started (count), landed (the stored list), or failed. */
  | { type: 'AFTER_PHOTOS'; stage: 'start'; count: number }
  | { type: 'AFTER_PHOTOS'; stage: 'trim'; by: number; refused: string }
  | { type: 'AFTER_PHOTOS'; stage: 'done'; count: number; image: string[] }
  | { type: 'AFTER_PHOTOS'; stage: 'failed' }
  | { type: 'SAVE_FAILED' }
  | { type: 'UNDO' }
  | { type: 'UNDO_OK' }
  | { type: 'UNDO_FAILED' }
  | { type: 'UNDO_EXPIRED' }
  | { type: 'ADD_ANOTHER'; today?: string; visitId?: string }
  | { type: 'CANCEL' };

/** Said instead of an answer: "skip", "none", "nothing", "no"… — no server turn needed. */
export function isSkipWords(text: string): boolean {
  const t = String(text || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return false;
  return /^(skip( it| that| this)?|none|nothing|no|nope|nah|not (really|applicable)|n a|no outcome|no follow ?up|no notes?|pass|never ?mind|thats all|nothing else)$/.test(t)
    || /^(no|none|nothing)( thanks| thank you)?$/.test(t);
}

const norm = (text: string) => String(text || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Said at the read-back to save: "yes", "save it", "yep that's right", "looks good"… (a whole answer, not a word inside a correction). */
export function isSaveWords(text: string): boolean {
  const t = norm(text);
  if (!t || /\b(no|not|change|wrong|but|except|actually|wait)\b/.test(t)) return false;
  // A lone "ok", "sure", "good" or "right" is not enough: said to someone nearby it would save the visit. "yes" answers "Save it?".
  return /^(yes|yeah|yep|yup|correct|looks good|sounds good|thats (right|correct)|save|save it|save that|save this|save the visit|go ahead)( (please|thanks|thank you|save it|thats (right|correct)|go ahead|looks good))*$/.test(t)
    || /^(yes|yeah|yep|ok|okay) (save|go ahead)( it| that)?( please| thanks)?$/.test(t);
}

/** Said at the read-back to stop without saving. */
export function isCancelWords(text: string): boolean {
  return /^(cancel|cancel it|cancel that|stop|forget it|never ?mind|dont save( it)?|do not save( it)?|close|discard( it)?|delete( it)?)( please| thanks)?$/.test(norm(text));
}

const ORDINALS: [RegExp, number | 'last'][] = [
  [/\b(first|1|1st|top)\b/, 0], [/\b(second|two|2|2nd)\b/, 1], [/\b(third|three|3|3rd)\b/, 2],
  [/\b(fourth|four|4|4th)\b/, 3], [/\b(fifth|five|5|5th)\b/, 4], [/\b(last|bottom)\b/, 'last']
];
const STOP = new Set(['the', 'one', 'in', 'at', 'a', 'an', 'of', 'and', 'inc', 'llc', 'co', 'company', 'its', 'it', 'is', 'that', 'this']);
/**
 * Which "Which one?" card a spoken answer means, or -1: by place ("the one in Kent", "Bellingham") or by order ("the first one",
 * "number two"). Only an answer that fits exactly one card counts, so a muddle never picks the wrong customer.
 */
export function matchCandidate(text: string, candidates: Candidate[]): number {
  const t = norm(text);
  if (!t || !candidates.length) return -1;
  const words = new Set(t.split(' ').filter((w) => !STOP.has(w)));
  const tokens = (v: string) => norm(v).split(' ').filter((w) => w && !STOP.has(w));
  const fits = (v: string) => { const k = tokens(v); return k.length > 0 && k.every((w) => words.has(w)); };
  const byCity = candidates.map((c, i) => (c.city && fits(c.city) ? i : -1)).filter((i) => i >= 0);
  if (byCity.length === 1) return byCity[0];
  // A name part only one card has ("the Seattle Granite one").
  const unique = candidates.map((c, i) => {
    const mine = tokens(c.label).filter((w) => !candidates.some((o, j) => j !== i && tokens(o.label).includes(w)));
    return mine.length && mine.some((w) => words.has(w)) ? i : -1;
  }).filter((i) => i >= 0);
  if (byCity.length === 0 && unique.length === 1) return unique[0];
  if (byCity.length > 1 || unique.length > 1) return -1;
  // "one" is usually filler ("the second one"); it means the first card only when no other order word was said ("number one").
  let hits = ORDINALS.filter(([re]) => re.test(t));
  if (!hits.length && /\bone\b/.test(t)) hits = [ORDINALS[0]];
  if (hits.length !== 1) return -1;
  const at = hits[0][1] === 'last' ? candidates.length - 1 : (hits[0][1] as number);
  return at < candidates.length ? at : -1;
}

const typeOf = (s: AssistantState): SpokenType | undefined => s.types.find((t) => t.name === s.draft.visitType);
/** The same list, fields included (a manager may change what a type records): a few small records, so compared whole. */
const sameTypes = (a: SpokenType[], b: SpokenType[]) => a === b || JSON.stringify(a) === JSON.stringify(b);
const sameDraft = (a: SpokenVisit, b: SpokenVisit) => (Object.keys(a) as (keyof SpokenVisit)[]).every((k) => (a[k] || '') === (b[k] || ''));
const isQuestion = (a: Asking | null): a is Question => !!a && a !== 'change' && a !== 'story';
const UNRESOLVED: Question[] = ['notes', 'outcome', 'followUp'];

/** Easy asks for the story (not notes, then outcome, then follow-up) once a customer and a type are in and nothing of it was said. */
function wantsStory(s: AssistantState, q: Question | null): boolean {
  if (!s.easy || s.storyAsked || !q || q === 'customer' || q === 'type') return false;
  const t = typeOf(s);
  const f = t ? visitFieldsOf(t) : null;
  if (!f || !(f.notes || f.outcome || f.followUp !== 'none')) return false;
  const d = s.draft;
  return !(d.notes || d.outcome || d.followUp || d.followUpDate);
}

/** What the draft still lacks, after a customer / type / answer changed: ask it, or go to the confirm card. */
function advance(s: AssistantState): AssistantState {
  const q = nextQuestion(
    { customerId: s.customer?.id, visitType: s.draft.visitType, notes: s.draft.notes, outcome: s.draft.outcome, followUp: s.draft.followUp, followUpDate: s.draft.followUpDate },
    typeOf(s),
    s.skipped
  );
  const asking: Asking | null = wantsStory(s, q) ? 'story' : q;
  return {
    ...s, partial: '', mic: 'off', candidates: [], from: null, error: null, micPaused: false, misses: 0,
    phase: asking ? 'ask' : 'confirm', asking
  };
}

/** The customer step: the nearby list (or, while it loads, a moment's wait), and the mic open for a name or a number. */
const toCustomers = (s: AssistantState): AssistantState =>
  ({ ...s, phase: 'customers', asking: null, candidates: s.nearby.cards, partial: '', mic: 'off', error: null, from: null, micPaused: false, misses: 0 });

/** After a story only a REQUIRED field is asked (Admin → Visit Types: a follow-up that is 'always'); notes keep the rep's own words. */
function afterStory(s: AssistantState): AssistantState {
  const t = typeOf(s);
  const notes = t && visitFieldsOf(t).notes && !s.draft.notes.trim() ? s.heard : s.draft.notes;
  return { ...s, storyAsked: true, draft: { ...s.draft, notes }, skipped: [...new Set([...s.skipped, 'notes' as Question, 'outcome' as Question])] };
}

const listening = (s: AssistantState, asking: Question | null): AssistantState =>
  ({ ...s, phase: asking ? 'ask' : 'listening', asking, partial: '', mic: 'off', error: null, from: null, micPaused: false });

/** The turn is sent: the words go to the server, the card shows as a skeleton. */
function sendTurn(s: AssistantState, text: string): AssistantState {
  const words = text.trim();
  return {
    ...s, phase: 'thinking', heard: words, said: [...s.said, words], partial: '', mic: 'off', turns: s.turns + 1, error: null, from: null,
    log: addLine(s.log, 'rep', repLine(words))
  };
}

const isAnswering = (s: AssistantState) => s.phase === 'listening' || s.phase === 'ask' || s.phase === 'greeting' || s.phase === 'menu' || s.phase === 'customers';
/** The mic may be open: answering, or (two-way voice) choosing a card or answering the read-back by voice. */
const isHearing = (s: AssistantState) => isAnswering(s) || s.phase === 'pick' || s.phase === 'confirm';
const resting = (s: AssistantState): AssistantState => ({ ...s, mic: 'off', partial: '', micPaused: true });
/** Where the Add photos sheet can open for the visit being logged: anywhere the visit is still being told or checked. */
const PHOTO_PHASES = new Set<Phase>(['listening', 'ask', 'thinking', 'pick', 'confirm']);

/**
 * The server heard the recording itself (its speech-to-text knows the customer and stone names): its words replace the phone's for this
 * turn, in the quote and in what goes to Notes if the form has to open. Without them the phone's words stay.
 */
function withServerWords(s: AssistantState, heard: string | undefined): AssistantState {
  const words = String(heard ?? '').replace(/\s+/g, ' ').trim();
  if (!words || words === s.heard) return s;
  const last = s.log[s.log.length - 1];
  const log = last?.who === 'rep' ? [...s.log.slice(0, -1), { ...last, text: words, say: words }] : s.log;
  return { ...s, heard: words, said: s.said.length ? [...s.said.slice(0, -1), words] : [words], log };
}

/** Easy greets and listens for small talk or what the rep wants; without Easy the first sentence is listened for straight away. */
const opening = (s: AssistantState): AssistantState => (s.easy ? { ...s, phase: 'greeting', asking: null, partial: '', mic: 'off', error: null, from: null, micPaused: false } : listening(s, null));

function step(s: AssistantState, e: AssistantEvent): AssistantState {
  // Cancel works from every state.
  if (e.type === 'CANCEL') return { ...initialState, lastResult: 'cancelled' };

  switch (e.type) {
    case 'OPEN': {
      if (s.phase !== 'idle') return s;
      const base: AssistantState = {
        ...initialState, types: e.types, today: e.today, visitId: e.visitId || '',
        easy: e.easy ? { firstName: e.easy.firstName, greeting: e.easy.greeting, actions: e.easy.actions } : null, waiting: e.easy?.waiting ?? 0
      };
      // No speech plugin (a browser, an old app): the ordinary form is the only way — the screen opens it.
      if (!e.available) return { ...base, phase: 'error', error: { kind: 'turn-failed', why: 'unavailable' } };
      if (e.permission === 'denied') return { ...base, phase: 'error', error: { kind: 'permission-denied' } };
      if (e.permission === 'undetermined') return { ...base, phase: 'permission' };
      return opening(base);
    }
    case 'PERMISSION_RESULT': {
      if (s.phase !== 'permission') return s;
      return e.granted ? opening(s) : { ...s, phase: 'error', error: { kind: 'permission-denied' } };
    }
    case 'NEARBY': {
      if (s.phase === 'idle') return s;
      const nearby = { cards: e.cards, rough: e.rough, loading: false };
      return s.phase === 'customers' ? { ...s, nearby, candidates: e.cards } : { ...s, nearby };
    }
    case 'TYPES': {
      if (s.phase === 'idle' || sameTypes(s.types, e.types)) return s;
      const next = { ...s, types: e.types };
      // Waiting on "What kind of visit?" for a type the turn already found (the list wasn't in yet): the card can move on now.
      return s.phase === 'ask' && s.asking === 'type' && typeOf(next) ? advance(next) : next;
    }
    case 'PICK_ACTION': {
      if (!(s.phase === 'greeting' || s.phase === 'menu') || !s.easy?.actions.some((a) => a.id === e.id)) return s;
      const label = s.easy.actions.find((a) => a.id === e.id)!.label;
      return toCustomers({ ...s, log: addLine(s.log, 'rep', repLine(label)) });
    }
    case 'CUSTOMER_HEARD': {
      if (s.phase !== 'customers') return s;
      const words = e.text.trim();
      if (!words) return resting(s);
      const heard = { ...s, log: addLine(s.log, 'rep', repLine(words)) };
      // "the second one", "the one in Kent": a card on the list. Else the name, ranked against every customer the rep has.
      const at = matchCandidate(words, s.candidates);
      if (at >= 0) return advance({ ...heard, customer: s.candidates[at], customerMiss: '' });
      if (e.rank.verdict === 'clear' && e.rank.candidates[0]) return advance({ ...heard, customer: e.rank.candidates[0], customerMiss: '' });
      if (e.rank.verdict === 'ambiguous' && e.rank.candidates.length) {
        return { ...heard, phase: 'pick', candidates: e.rank.candidates, draft: { ...s.draft, customerQuery: words }, mic: 'off', partial: '' };
      }
      // Nothing on the phone fits: the server reads the words (it may hear the name better, or a city with it).
      return sendTurn({ ...s, asking: 'customer' }, words);
    }
    case 'REVIEW': {
      if (!(s.phase === 'greeting' || s.phase === 'menu')) return s;
      const v = e.visit;
      return advance({
        ...s, visitId: v.id, reviewing: true, storyAsked: true, customer: v.customer, draft: { ...v.draft }, said: v.said, heard: v.said.join(' '),
        today: v.day, skipped: ['notes', 'outcome'], log: addLine(s.log, 'rep', repLine('Check a waiting visit'))
      });
    }
    case 'MIC':
      return isHearing(s) ? { ...s, mic: e.on ? 'on' : 'off' } : s;
    case 'MIC_RESUME':
      return isHearing(s) ? { ...s, micPaused: false, mic: 'off', partial: '', misses: s.phase === 'pick' ? 0 : s.misses, listenSeq: s.listenSeq + 1 } : s;
    case 'MIC_REST':
      return isHearing(s) && !isAnswering(s) && !s.micPaused ? resting(s) : s;
    case 'MIC_FAILED': {
      if (!isHearing(s)) return s;
      if (e.denied) return { ...s, phase: 'error', mic: 'off', partial: '', error: { kind: 'permission-denied' } };
      // At "Which one?", the read-back, or Easy's greeting, menu and customer list the buttons are still there: the mic just rests.
      if (!isAnswering(s) || s.phase === 'greeting' || s.phase === 'menu' || s.phase === 'customers') return resting(s);
      return { ...s, phase: 'error', mic: 'off', partial: '', retries: s.retries + 1, error: { kind: 'nothing-heard', code: e.code || undefined } };
    }
    case 'PARTIAL':
      return isHearing(s) && !s.micPaused ? { ...s, partial: e.text } : s;

    case 'HEARD': {
      if (s.phase !== 'confirm') return s;
      const words = e.text.trim();
      return resting(words ? { ...s, log: addLine(s.log, 'rep', repLine(words)) } : s);
    }
    case 'SAY': {
      if (s.phase !== 'confirm') return s;
      return resting({ ...s, log: addLine(s.log, 'ai', WAIT_LOCATION) });
    }

    case 'DONE':
    case 'SUBMIT_TYPED': {
      const typing = s.phase === 'typing';
      const allowed = isAnswering(s) || typing || (e.type === 'SUBMIT_TYPED' && (s.phase === 'error' || s.phase === 'pick' || s.phase === 'permission'))
        || (e.type === 'DONE' && (s.phase === 'pick' || s.phase === 'confirm'));
      if (!allowed) return s;
      const words = e.text.trim();
      // Easy: the greeting and the menu. Small talk gets one line back and the menu; an action goes to it; a story goes to the server.
      if ((s.phase === 'greeting' || s.phase === 'menu') && s.easy) {
        if (!words) return resting(s);
        const o = readOpening(words, s.easy.actions, s.phase === 'menu');
        if (o.kind === 'story') return sendTurn({ ...s, asking: null }, words);
        const heard = { ...s, log: addLine(s.log, 'rep', repLine(words)) };
        if (o.kind === 'action') return toCustomers(heard);
        if (o.kind === 'chat') return { ...heard, phase: 'menu', partial: '', mic: 'off', listenSeq: s.listenSeq + 1, log: addLine(heard.log, 'ai', menuLine(s.easy.actions, chatReply(o.mood))) };
        if (s.misses < 1) return { ...heard, phase: 'menu', misses: s.misses + 1, partial: '', mic: 'off', listenSeq: s.listenSeq + 1, log: addLine(heard.log, 'ai', menuLine(s.easy.actions, 'Sorry, I didn’t get that.')) };
        return resting({ ...heard, phase: 'menu', misses: s.misses + 1, log: addLine(heard.log, 'ai', MENU_AGAIN) });
      }
      // A spoken type is matched here, on the phone: the managers' labels, said outright or sounding like exactly one.
      if (s.phase === 'ask' && s.asking === 'type' && words) {
        const name = matchTypeWords(words, s.types);
        if (name) return advance({ ...s, draft: { ...s.draft, visitType: name }, log: addLine(s.log, 'rep', repLine(words)) });
        // Easy: the whole story told instead of a type ("Met the customer, …"). It is sorted as the story, so notes, outcome and the
        // follow-up land where they belong; the server may find the type in it too, and if not the type is asked after.
        if (s.easy && !s.storyAsked && wordCount(words) >= STORY_MIN_WORDS) return sendTurn({ ...s, asking: 'story' }, words);
      }
      // "Tell me how it went" answered with "nothing" / "skip": the card opens as it is.
      if (s.phase === 'ask' && s.asking === 'story' && isSkipWords(words)) {
        return advance({ ...s, storyAsked: true, skipped: [...new Set([...s.skipped, 'notes' as Question, 'outcome' as Question])], log: addLine(s.log, 'rep', repLine(words)) });
      }
      // Two-way voice: an answer at "Which one?" picks a card by its place or order; at the read-back it is a correction.
      if (s.phase === 'pick' && e.type === 'DONE') {
        if (!words) return resting(s);
        const at = matchCandidate(words, s.candidates);
        const heard = { ...s, log: addLine(s.log, 'rep', repLine(words)) };
        if (at >= 0) return advance({ ...heard, customer: s.candidates[at], customerMiss: '' });
        if (s.misses < 1) return { ...heard, misses: s.misses + 1, partial: '', mic: 'off', listenSeq: s.listenSeq + 1, log: addLine(heard.log, 'ai', PICK_AGAIN) };
        return resting({ ...heard, misses: s.misses + 1, log: addLine(heard.log, 'ai', PICK_TAP) });
      }
      if (s.phase === 'confirm') {
        if (!words) return resting(s);
        return sendTurn({ ...s, asking: 'change', micPaused: false }, words);
      }
      if (!words) {
        // Nothing heard: retry twice, then the ladder offers typing / the form. An empty typed box just stays.
        if (typing) return s;
        return { ...s, phase: 'error', mic: 'off', partial: '', retries: s.retries + 1, error: { kind: 'nothing-heard' } };
      }
      // "skip" / "none" to a notes / outcome / follow-up question needs no server turn.
      if (isQuestion(s.asking) && UNRESOLVED.includes(s.asking) && isSkipWords(words)) {
        return advance({ ...s, skipped: [...s.skipped, s.asking], log: addLine(s.log, 'rep', repLine(words)) });
      }
      return sendTurn(s, words);
    }

    case 'TYPE_INSTEAD': {
      if (!(isAnswering(s) || s.phase === 'error' || s.phase === 'pick' || s.phase === 'permission')) return s;
      return { ...s, phase: 'typing', from: s.phase, mic: 'off', partial: '' };
    }
    case 'OPEN_SEARCH': {
      if (!(isAnswering(s) || s.phase === 'pick' || s.phase === 'confirm' || s.phase === 'error' || s.phase === 'permission')) return s;
      return { ...s, phase: 'search', from: s.phase, mic: 'off', partial: '' };
    }
    case 'BACK': {
      if (s.phase !== 'typing' && s.phase !== 'search') return s;
      const back = s.from;
      if (back === 'confirm' || back === 'pick' || back === 'error' || back === 'permission') return { ...s, phase: back, from: null };
      if (back === 'customers' || back === 'greeting' || back === 'menu') return { ...s, phase: back, from: null, micPaused: false, listenSeq: s.listenSeq + 1 };
      return listening(s, back === 'ask' && isQuestion(s.asking) ? s.asking : null);
    }

    case 'TURN_OK': {
      if (s.phase !== 'thinking') return s;
      let next: AssistantState = { ...withServerWords(s, e.heard), draft: e.draft, error: null, retries: 0 };
      // A correction that changed nothing (often words said to someone else): no second read-back, the mic rests until tapped.
      if (s.asking === 'change' && !e.rank && sameDraft(s.draft, e.draft)) {
        return resting({ ...next, phase: 'confirm', asking: null, log: addLine(next.log, 'ai', NO_CHANGE) });
      }
      // A correction that named another customer: the old pick no longer stands, the new name is ranked like the first one.
      if (s.asking === 'change' && e.rank) next = { ...next, customer: null };
      // A correction that took a field off ("no outcome"): it is not asked for again, the rep just said there is none.
      if (s.asking === 'change') {
        const gone = (['notes', 'outcome', 'followUp'] as const).filter((f) => String(s.draft[f] || '').trim() && !String(e.draft[f] || '').trim());
        if (gone.length) next = { ...next, skipped: [...new Set([...s.skipped, ...gone])] };
      }
      if (s.asking === 'story') next = afterStory(next);
      // A question the answer left empty is not asked twice (notes, outcome, follow-up): the person can still fill it on the card.
      if (isQuestion(s.asking) && UNRESOLVED.includes(s.asking)) {
        const got = s.asking === 'followUp' ? (e.draft.followUp || e.draft.followUpDate) : e.draft[s.asking as 'notes' | 'outcome'];
        if (!String(got || '').trim()) next = { ...next, skipped: [...s.skipped, s.asking] };
      }
      if (!next.customer) {
        const rank = e.rank;
        if (rank?.verdict === 'clear' && rank.candidates[0]) next = { ...next, customer: rank.candidates[0], customerMiss: '' };
        else if (rank?.verdict === 'ambiguous' && rank.candidates.length) {
          return { ...next, phase: 'pick', candidates: rank.candidates, asking: null, customerMiss: '', mic: 'off', partial: '' };
        } else {
          return { ...next, phase: 'ask', asking: 'customer', candidates: [], customerMiss: e.draft.customerQuery, mic: 'off', partial: '' };
        }
      }
      return advance(next);
    }
    case 'TURN_FAILED': {
      if (s.phase !== 'thinking') return s;
      const t = withServerWords(s, e.heard);
      // Easy with no signal: the words are kept on the phone (the hook writes them to the outbox) and the card is filled later.
      if (e.why === 'network' && s.easy) return { ...t, phase: 'kept', mic: 'off', partial: '', error: null, log: addLine(t.log, 'ai', KEPT_OFFLINE) };
      // A correction that couldn't be read leaves the visit as it was: back to the card, to say it again or tap the line.
      if (s.asking === 'change' && (e.why === 'empty' || e.why === 'unreadable' || e.why === 'refused')) {
        const back: AssistantState = { ...t, phase: 'confirm', asking: null, error: null, misses: s.misses + 1, log: addLine(t.log, 'ai', CHANGE_AGAIN) };
        // Twice in a row (a noisy room): stop listening rather than loop, until the mic is tapped.
        return s.misses >= 1 ? resting(back) : { ...back, micPaused: false, listenSeq: s.listenSeq + 1 };
      }
      if (e.why === 'empty' || e.why === 'unreadable') {
        return { ...t, phase: 'error', retries: s.retries + 1, error: { kind: 'nothing-heard', why: e.why } };
      }
      // The assistant can't help: the ordinary form opens with the words in Notes.
      return { ...t, phase: 'error', error: { kind: 'turn-failed', why: e.why } };
    }
    case 'RETRY': {
      if (s.phase !== 'error' || s.error?.kind === 'turn-failed' || s.error?.kind === 'permission-denied') return s;
      if (s.retries > MAX_RETRIES) return s;
      return listening(s, isQuestion(s.asking) ? s.asking : null);
    }

    case 'PICK_CUSTOMER': {
      if (!(s.phase === 'pick' || s.phase === 'search' || s.phase === 'confirm' || s.phase === 'ask' || s.phase === 'customers')) return s;
      const said = [e.customer.label, e.customer.city].filter(Boolean).join(' · ');
      return advance({ ...s, customer: e.customer, customerMiss: '', log: addLine(s.log, 'rep', repLine(said)) });
    }
    case 'PICK_TYPE': {
      if (!s.types.some((t) => t.name === e.name)) return s;
      if (!(s.phase === 'ask' || s.phase === 'confirm')) return s;
      const log = s.phase === 'ask' ? addLine(s.log, 'rep', repLine(typeLabelOf(s.types, e.name))) : s.log;
      return advance({ ...s, draft: { ...s.draft, visitType: e.name }, log });
    }
    case 'EDIT': {
      if (s.phase !== 'confirm') return s;
      if (e.field === 'visitType') {
        if (!s.types.some((t) => t.name === e.value)) return s;
        return advance({ ...s, draft: { ...s.draft, visitType: e.value } });
      }
      const draft = { ...s.draft, [e.field]: e.value.trim() } as SpokenVisit;
      // An edited follow-up needs no more asking; one cleared on the card is the person's choice.
      return { ...s, draft, skipped: e.field === 'followUp' || e.field === 'followUpDate' ? [...new Set([...s.skipped, 'followUp' as Question])] : s.skipped };
    }
    case 'SKIP': {
      if (s.phase !== 'ask' || !isQuestion(s.asking) || !UNRESOLVED.includes(s.asking)) return s;
      return advance({ ...s, skipped: [...s.skipped, s.asking], log: addLine(s.log, 'rep', repLine('Skip')) });
    }

    case 'PHOTOS_OPEN': {
      if (e.target === 'saved' ? s.phase !== 'saved' || !s.saved : !PHOTO_PHASES.has(s.phase)) return s;
      return { ...s, picking: e.target, mic: 'off', partial: '', photoHint: false, photoNote: '' };
    }
    case 'PHOTOS_CLOSE': {
      if (!s.picking) return s;
      // Back from the picker: an open question listens again; a resting mic stays resting.
      return { ...s, picking: null, listenSeq: isHearing(s) && !s.micPaused ? s.listenSeq + 1 : s.listenSeq };
    }
    case 'PHOTOS_ADD': {
      if (s.phase === 'idle' || s.phase === 'saved') return s;
      return { ...s, photos: [...s.photos, ...e.photos], photoHint: false, photoNote: e.refused || '' };
    }
    case 'PHOTO_READY': {
      if (!s.photos.some((p) => p.id === e.id)) return s;
      return { ...s, photos: s.photos.map((p) => (p.id === e.id ? { ...p, status: 'ready' as const, url: e.url } : p)) };
    }
    case 'PHOTO_REMOVE': {
      if (s.phase === 'saving' || !s.photos.some((p) => p.id === e.id)) return s;
      return { ...s, photos: s.photos.filter((p) => p.id !== e.id), photoNote: '' };
    }
    case 'PHOTO_WORDS': {
      if (!isHearing(s)) return s;
      const words = e.text.trim();
      const log = addLine(words ? addLine(s.log, 'rep', repLine(words)) : s.log, 'ai', PHOTO_TAP);
      const next = { ...s, log, photoHint: true, partial: '', mic: 'off' as const };
      // A question still waiting listens again after the line; "Which one?" and the read-back rest.
      return isAnswering(s) ? { ...next, listenSeq: s.listenSeq + 1 } : resting(next);
    }
    case 'AFTER_PHOTOS': {
      if (s.phase !== 'saved' || !s.saved) return s;
      const a = s.afterPhotos;
      if (e.stage === 'start') return { ...s, afterPhotos: { ...a, adding: a.adding + e.count, failed: false }, photoNote: '' };
      if (e.stage === 'trim') return { ...s, afterPhotos: { ...a, adding: Math.max(0, a.adding - e.by) }, photoNote: e.refused };
      if (e.stage === 'done') {
        return { ...s, saved: { ...s.saved, image: e.image }, afterPhotos: { adding: Math.max(0, a.adding - e.count), added: a.added + e.count, failed: false } };
      }
      return { ...s, afterPhotos: { ...a, adding: 0, failed: true } };
    }

    case 'SAVE': {
      if (s.phase !== 'confirm' || !e.ready || !s.customer || !s.draft.visitType) return s;
      return { ...s, phase: 'saving', mic: 'off', partial: '', micPaused: true };
    }
    case 'SAVE_OK': {
      if (s.phase !== 'saving') return s;
      return { ...s, phase: 'saved', picking: null, saved: { visitId: e.visitId, customerId: e.customerId, undoUntil: e.now + UNDO_WINDOW_MS, image: e.image ?? photoValues(s.photos) }, undo: 'ready', lastResult: 'saved' };
    }
    case 'SAVE_FAILED': {
      // The page's own save puts the entries back in the ordinary form (its retry / reopen rule), so the sheet closes.
      if (s.phase !== 'saving') return s;
      return { ...initialState, lastResult: 'save-failed' };
    }
    case 'UNDO': {
      if (s.phase !== 'saved' || s.undo !== 'ready') return s;
      return { ...s, undo: 'working' };
    }
    case 'UNDO_OK': {
      if (s.phase !== 'saved' || s.undo !== 'working') return s;
      return { ...initialState, lastResult: 'undone' };
    }
    case 'UNDO_FAILED': {
      if (s.phase !== 'saved' || s.undo !== 'working') return s;
      return { ...s, undo: 'failed' };
    }
    case 'UNDO_EXPIRED': {
      if (s.phase !== 'saved' || s.undo !== 'ready') return s;
      return { ...s, undo: 'expired' };
    }
    case 'ADD_ANOTHER': {
      if (s.phase !== 'saved') return s;
      // The conversation carries on (its line numbers too, so the voice never mistakes a new line for one already said).
      const fresh: AssistantState = { ...initialState, types: s.types, today: e.today || s.today, lastResult: 'saved', log: s.log, visitId: e.visitId || '' };
      if (!s.easy) return listening(fresh, null);
      // Easy: straight to the nearby list, without the customer just logged (the hook reads the list again behind).
      const gone = s.saved?.customerId;
      const cards = s.nearby.cards.filter((c) => c.id !== gone);
      return toCustomers({ ...fresh, easy: s.easy, nearby: { ...s.nearby, cards } });
    }
    default:
      return s;
  }
}

/**
 * The assistant's side of the conversation: when the sheet moves to a new question, "Which one?", the read-back or Saved, its line
 * goes in the log (assistantLines.ts writes the words; the hook says them). A state the assistant already spoke for adds nothing.
 */
function narrate(prev: AssistantState, next: AssistantState): AssistantState {
  if (next === prev || next.phase === 'idle') return next;
  const moved = prev.phase !== next.phase || prev.asking !== next.asking || prev.customerMiss !== next.customerMiss || prev.candidates !== next.candidates;
  if (!moved) return next;
  // The step already said what fits (a correction that couldn't be read, a choice to say again): nothing more.
  const newest = next.log[next.log.length - 1];
  if (newest && newest.who === 'ai' && newest !== prev.log[prev.log.length - 1]) return next;
  let line: LineDraft | null = null;
  if (next.phase === 'greeting' && next.easy) line = greetingLine(next.easy.firstName, next.easy.greeting, next.waiting);
  else if (next.phase === 'menu' && next.easy) line = menuLine(next.easy.actions);
  else if (next.phase === 'customers') line = customersLine(next.candidates, { rough: next.nearby.rough, loading: next.nearby.loading });
  else if (next.phase === 'ask' && next.asking === 'story') line = STORY_LINE;
  else if (next.phase === 'ask' && next.asking === 'type' && next.easy) {
    const justPicked = prev.customer !== next.customer && next.customer ? placeOf(next.customer) : '';
    line = typeAskLine(next.types, justPicked);
  }
  else if (next.phase === 'saved' && prev.phase === 'saving' && next.easy) line = NEXT_NEARBY;
  else if (next.phase === 'listening' && (!next.log.length || prev.phase === 'saved')) line = OPENING;
  else if (next.phase === 'ask' && isQuestion(next.asking)) {
    const justPicked = !prev.customer && next.customer ? next.customer : null;
    line = questionLine(next.asking, { customerMiss: next.customerMiss, justPicked, heardSomething: prev.phase === 'thinking' && next.asking !== 'customer' });
  } else if (next.phase === 'pick') line = pickLine(next.candidates, next.draft.customerQuery);
  else if (next.phase === 'confirm' && (prev.phase !== 'confirm' || prev.customer !== next.customer)) {
    const t = typeOf(next);
    const f = t ? visitFieldsOf(t) : undefined;
    line = readBackLine({ customer: next.customer, draft: next.draft, types: next.types, today: next.today, fields: f ? { notes: f.notes, outcome: f.outcome, followUp: f.followUp } : undefined, short: Boolean(next.easy) });
  } else if (next.phase === 'saved' && prev.phase === 'saving') line = SAVED;
  return line ? { ...next, log: addLine(next.log, 'ai', line) } : next;
}

export function assistantReducer(s: AssistantState, e: AssistantEvent): AssistantState {
  return narrate(s, step(s, e));
}

// ─── Selectors ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The logo spins only while the assistant is working or hearing: listening, thinking, a question with the mic open, saving. */
export const isSpinning = (s: AssistantState): boolean =>
  s.phase === 'listening' || s.phase === 'thinking' || s.phase === 'saving'
  || ((s.phase === 'ask' || s.phase === 'pick' || s.phase === 'confirm' || s.phase === 'greeting' || s.phase === 'menu' || s.phase === 'customers') && s.mic === 'on');

/** The mic should be open: the first sentence, a question being asked, and (two-way voice) "Which one?" and the read-back until it rests. */
export const wantsMic = (s: AssistantState): boolean => isHearing(s) && !s.micPaused && !s.picking;

export const questionText = (s: AssistantState): string => {
  if (s.asking === 'story') return STORY_LINE.q || '';
  if (!isQuestion(s.asking)) return '';
  if (s.asking === 'customer' && s.customerMiss) return 'I didn’t catch the customer';
  return QUESTION_TEXT[s.asking];
};

/** The type chips: the four the managers list first; all of them when `all`. */
export function typeChoices(s: AssistantState, all = false): SpokenType[] {
  const shown = s.types.filter((t) => t.active !== false);
  return all ? shown : shown.slice(0, TYPE_CHOICES_SHOWN);
}

/** Seconds left to undo, 0 when the window is over or undo isn't offered. */
export const undoLeftMs = (s: AssistantState, now: number): number =>
  s.phase === 'saved' && s.undo === 'ready' && s.saved ? Math.max(0, s.saved.undoUntil - now) : 0;

/** What the card shows, in order; `empty` rows read "Not mentioned". */
export type ConfirmRow = { field: 'customer' | EditableField; label: string; value: string; empty: boolean };
export function confirmRows(s: AssistantState, labelOfType: (name: string) => string, dayLabel: (iso: string) => string): ConfirmRow[] {
  const rows: ConfirmRow[] = [
    { field: 'customer', label: 'Customer', value: s.customer ? [s.customer.label, s.customer.city].filter(Boolean).join(' · ') : '', empty: !s.customer },
    { field: 'visitType', label: 'Visit type', value: s.draft.visitType ? labelOfType(s.draft.visitType) : '', empty: !s.draft.visitType },
    { field: 'visitDate', label: 'Day', value: dayLabel(s.draft.visitDate || s.today), empty: false }
  ];
  const f = typeOf(s)?.fields;
  if (!f || f.notes !== false) rows.push({ field: 'notes', label: 'Notes', value: s.draft.notes, empty: !s.draft.notes });
  if (!f || f.outcome !== false) rows.push({ field: 'outcome', label: 'Outcome', value: s.draft.outcome, empty: !s.draft.outcome });
  if (!f || f.followUp !== 'none') {
    const value = [s.draft.followUp, s.draft.followUpDate ? dayLabel(s.draft.followUpDate) : ''].filter(Boolean).join(' · ');
    rows.push({ field: 'followUp', label: 'Follow-up', value, empty: !value });
  }
  return rows;
}

/** Save is allowed on the confirm card with a customer, a type and (the caller says) a location reading. */
export const canSave = (s: AssistantState, locationReady: boolean): boolean =>
  s.phase === 'confirm' && Boolean(s.customer) && Boolean(s.draft.visitType) && locationReady;

/** What the page's visit save is given — the Add visit form's own values, plus the reading and `byVoice`. */
export function saveValues(s: AssistantState, reading: LocationReading | null): Record<string, unknown> {
  const d = s.draft;
  const followUpOn = Boolean(d.followUp || d.followUpDate);
  const base = {
    customerId: s.customer?.id || '',
    date: d.visitDate || s.today,
    purpose: d.visitType,
    notes: d.notes,
    outcome: d.outcome,
    followUp: d.followUp,
    followUpDate: d.followUpDate,
    image: photoValues(s.photos)
  };
  // The visit's own id (Easy): a repeated save of it answers "already saved" instead of making a second visit.
  return { ...visitValuesToSave(base, typeOf(s) || null, followUpOn), loggedFrom: reading, byVoice: true, ...(s.visitId ? { _id: s.visitId } : {}) };
}

/** What the ordinary Add visit form opens with when the assistant gives up: the rep's own words in Notes (theirs to keep). */
export type FormPrefill = { customerId: string; purpose: string; date: string; notes: string; outcome: string; followUp: string; followUpDate: string; image: string[] };
export function formPrefill(s: AssistantState): FormPrefill {
  const d = s.draft;
  return {
    customerId: s.customer?.id || '',
    purpose: d.visitType,
    date: d.visitDate || s.today,
    notes: d.notes || s.said.join('\n'),
    outcome: d.outcome,
    followUp: d.followUp,
    followUpDate: d.followUpDate,
    image: photoValues(s.photos)
  };
}

/** Should the screen offer "Say it again"? Not after the retries are used up. */
export const canRetry = (s: AssistantState): boolean => s.phase === 'error' && s.error?.kind === 'nothing-heard' && s.retries <= MAX_RETRIES;
/** Is the assistant out of road: the form (with the words) is the only way left? */
export const mustOpenForm = (s: AssistantState): boolean =>
  s.phase === 'error' && (s.error?.kind === 'turn-failed' || (s.error?.kind === 'nothing-heard' && s.retries > MAX_RETRIES));
