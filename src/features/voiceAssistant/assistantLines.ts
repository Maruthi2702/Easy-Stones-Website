import { QUESTION_TEXT } from '../../utils/assistantVisit';
import type { Question, SpokenType, SpokenVisit } from '../../utils/assistantVisit';
import { isValidISO, shiftDay } from '../../components/shared/calendar/calendarDates';

/**
 * WHAT THE ASSISTANT SAYS (two-way voice, 2026-12-19; plan docs/VOICE_ASSISTANT_V2_PLAN.md). Every line is written here by code, never by
 * the AI: the same words every time, instant, free, and nothing made up. The machine (assistantMachine.ts) puts each line in the
 * conversation; the hook says it out loud in the phone's voice when the phone can and the rep hasn't muted it. Tested in
 * assistantLines.test.ts.
 *
 * A line has the words shown before the question (`text`), the question itself (`q`, shown as the sheet's heading so a screen reader
 * lands on it), and `say`, what is spoken (it can add what the screen shows as buttons, like the two cities to choose from).
 */
export type LineWho = 'ai' | 'rep';
export type LogLine = { id: number; who: LineWho; text: string; q?: string; say: string; silent?: boolean };
export type LineDraft = Omit<LogLine, 'id' | 'who'>;
export type CandidateLite = { id: string; label: string; city: string };

/** The conversation keeps this many lines (the screen shows the newest few). */
export const LOG_MAX = 40;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A day the way it is said: "today", "yesterday", "tomorrow", else "Friday, December 4". */
export function spokenDay(iso: string, today: string): string {
  if (!isValidISO(iso)) return '';
  const day = iso.slice(0, 10);
  if (isValidISO(today)) {
    if (day === today) return 'today';
    if (day === shiftDay(today, -1)) return 'yesterday';
    if (day === shiftDay(today, 1)) return 'tomorrow';
  }
  const d = new Date(`${day}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** The first sentence, cut to SHORT_WORDS words: what Easy reads back of the notes. */
export const SHORT_WORDS = 12;
export function gist(text: string): string {
  const first = String(text || '').trim().split(/(?<=[.!?])\s+/)[0] || '';
  const words = first.split(/\s+/).filter(Boolean);
  return words.length > SHORT_WORDS ? `${words.slice(0, SHORT_WORDS).join(' ').replace(/[,;:]$/, '')}…` : first;
}

const sentence = (t: string) => { const s = t.trim(); return !s ? '' : /[.!?]$/.test(s) ? s : `${s}.`; };
const capital = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);
/** Lower-cases a first word that is only capitalised for the start of a sentence ("Good meeting" → "good meeting"); a word with
 *  capitals of its own stays as written ("In-Person Sales Meeting", "SPS order"), or the read-back shows "in-Person". */
export const lower = (t: string) => {
  const first = t.split(/\s/)[0] ?? '';
  return t && /^\p{Lu}[^\p{Lu}]*$/u.test(first) ? t[0].toLowerCase() + t.slice(1) : t;
};

/** "Cascade Fabrication in Kent", or just the name when it has no city. */
export const placeOf = (c: CandidateLite | null | undefined) => (!c ? '' : c.city ? `${c.label} in ${c.city}` : c.label);

export function typeLabelOf(types: SpokenType[], name: string): string {
  return types.find((t) => t.name === name)?.label || name;
}

/** The first thing on screen when the assistant opens. Not spoken: the mic is already open, and a greeting would only make the rep wait. */
export const OPENING: LineDraft = { text: 'Tell me about the visit.', say: 'Tell me about the visit.', silent: true };

/** A question, with a short acknowledgement of what was just understood ("Got it, Cascade Fabrication in Kent."). */
export function questionLine(asking: Question, opts: { customerMiss?: string; justPicked?: CandidateLite | null; heardSomething?: boolean }): LineDraft {
  let q: string = QUESTION_TEXT[asking];
  let text = '';
  if (asking === 'customer' && opts.customerMiss) { text = `I heard “${opts.customerMiss}”, but I couldn’t find that customer.`; q = 'I didn’t catch the customer'; }
  else if (opts.justPicked) text = `Got it, ${placeOf(opts.justPicked)}.`;
  else if (opts.heardSomething) text = 'Got it.';
  // Spoken, the customer question needs a nudge the screen gives with buttons.
  const spokenQ = asking === 'customer'
    ? (opts.customerMiss ? 'Which customer was it? Say the name again, or pick one.' : 'Which customer was it?')
    : asking === 'outcome' ? 'What was the outcome? You can say none.' : q;
  return { text, q, say: [text.replace(/[“”]/g, ''), spokenQ].filter(Boolean).join(' ') };
}

/** "Which one?" — two or more customers that sound alike. The screen numbers them; the voice reads them out. */
export function pickLine(candidates: CandidateLite[], heardName: string): LineDraft {
  const same = candidates.length > 0 && candidates.every((c) => c.label === candidates[0].label);
  const count = ['', 'one', 'two', 'three', 'four', 'five'][candidates.length] || String(candidates.length);
  const text = same ? `I found ${count} ${candidates[0].label}.` : `I found a few that sound like “${heardName}”.`;
  const options = candidates.slice(0, 3).map((c, i) => {
    const where = same ? (c.city ? `the one in ${c.city}` : `number ${i + 1}`) : placeOf(c);
    return where;
  });
  const choices = options.length > 1 ? `${options.slice(0, -1).join(', ')}, or ${options[options.length - 1]}?` : `${options[0] ?? ''}?`;
  return { text, q: 'Which one?', say: `${text.replace(/[“”]/g, '')} Which one: ${choices}` };
}

/** Said when a spoken choice didn't match any of the cards. */
export const PICK_AGAIN: LineDraft = { text: 'Sorry, I didn’t get which one.', q: 'Say the city, or tap one.', say: 'Sorry, I didn’t get which one. Say the city, or tap one.' };
export const PICK_TAP: LineDraft = { text: '', q: 'Tap the one you mean.', say: 'Tap the one you mean.' };

/** The read-back before saving: the whole visit in a few sentences, then "Save it?". */
export function readBackLine(v: { customer: CandidateLite | null; draft: SpokenVisit; types: SpokenType[]; today: string; fields?: { notes?: boolean; outcome?: boolean; followUp?: string }; short?: boolean }): LineDraft {
  const d = v.draft;
  const type = d.visitType ? typeLabelOf(v.types, d.visitType) : '';
  const day = spokenDay(d.visitDate || v.today, v.today);
  const head = [placeOf(v.customer), [type ? lower(type) : '', day].filter(Boolean).join(', ')].filter(Boolean).join(', ');
  const parts = [sentence(capital(head))];
  // Easy reads back the gist, not the story (the card shows all of it): the outcome, else the notes' first few words.
  const notes = v.short && !(v.fields?.outcome !== false && d.outcome) ? gist(d.notes) : v.short ? '' : d.notes;
  if (v.fields?.notes !== false && notes) parts.push(sentence(capital(notes)));
  if (v.fields?.outcome !== false && d.outcome) parts.push(sentence(`Outcome: ${lower(d.outcome)}`));
  if (v.fields?.followUp !== 'none' && (d.followUp || d.followUpDate)) {
    const when = d.followUpDate ? spokenDay(d.followUpDate, v.today) : '';
    const what = lower(d.followUp.replace(/^to\s+/i, ''));
    parts.push(sentence(['Follow up', when, what ? `to ${what}` : ''].filter(Boolean).join(' ')));
  }
  const text = parts.filter(Boolean).join(' ');
  return { text, q: 'Save it?', say: `${text} Save it?` };
}

/** Said when a spoken correction couldn't be understood. */
export const CHANGE_AGAIN: LineDraft = { text: 'Sorry, I didn’t catch that change.', q: 'Say it again, or tap the line to fix it.', say: 'Sorry, I didn’t catch that change. Say it again, or tap the line to fix it.' };
/** Said when what was heard at the read-back changed nothing (often words said to someone else). The mic then rests. */
export const NO_CHANGE: LineDraft = { text: 'I didn’t hear a change.', q: 'Tap the mic to change something, or tap Save visit.', say: 'I didn’t hear a change. Tap the mic to change something, or tap Save visit.' };
/** Said when the rep says "save it" but the visit's location isn't in yet. */
/** Said when the rep asks for a photo by voice: the iPhone needs a tap to open the camera, so it points at the button. */
export const PHOTO_TAP: LineDraft = { text: 'Tap Add photos on the card to take one.', say: 'Tap Add photos on the card to take one.' };
export const WAIT_LOCATION: LineDraft = { text: 'I’m still getting your location.', q: 'Tap Save visit when it lights up.', say: 'I’m still getting your location. Tap Save visit when it lights up.' };
export const SAVED: LineDraft = { text: 'Saved.', say: 'Saved.' };

/** Adds a line to the conversation, unless it would only repeat the last thing the assistant said. */
export function addLine(log: LogLine[], who: LineWho, line: LineDraft): LogLine[] {
  if (who === 'ai') {
    const lastAi = [...log].reverse().find((l) => l.who === 'ai');
    if (lastAi && lastAi.say === line.say && log[log.length - 1] === lastAi) return log;
  }
  const id = (log[log.length - 1]?.id ?? 0) + 1;
  return [...log, { id, who, ...line }].slice(-LOG_MAX);
}

/** The rep's words as a line. */
export const repLine = (words: string): LineDraft => ({ text: words, say: words });
