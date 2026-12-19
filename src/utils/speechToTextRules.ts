/**
 * The voice assistant's server speech-to-text, the rules part (no network): which names the speech-to-text is told to expect, the
 * prompt it is given, how the phone's recording is checked, and what a recording costs. The call itself is
 * src/services/speechToText.ts; the route is src/routes/assistant.ts. Tested in speechToTextRules.test.ts.
 *
 * Why: the iPhone's own recognizer turned stone and customer names into "weird text" (owner, 2026-12-19). A speech-to-text model that is
 * told the names in advance gets them right far more often. The audio and the words are never stored or logged.
 */
import { AUDIO_BYTES_MAX, AUDIO_TYPES, HINTS_MAX, type TurnAudio } from './assistantContract.ts';

/** The longest name handed over as a keyword. */
export const KEYWORD_CHARS_MAX = 80;
/** The prompt stays short: older models read only its last ~224 tokens. */
export const PROMPT_CHARS_MAX = 900;
/** List price used for the Usage tab's estimate (dollars per minute of audio). An estimate, like the token prices in voiceWords.ts. */
export const TRANSCRIBE_USD_PER_MINUTE = 0.006;

/**
 * The names to expect: the phone's list first (this rep's customers, then the company's words), then the server's own word list, no
 * repeats (case aside), at most HINTS_MAX. A keyword may not hold <, > or a line break (the API refuses the whole request), so those go.
 */
export function speechKeywords(fromPhone: unknown, fromServer: readonly string[] = []): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const phone = Array.isArray(fromPhone) ? fromPhone : [];
  for (const raw of [...phone, ...fromServer]) {
    if (typeof raw !== 'string') continue;
    const word = raw.replace(/[<>\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, KEYWORD_CHARS_MAX).trim();
    const key = word.toLowerCase();
    if (!word || seen.has(key)) continue;
    seen.add(key);
    out.push(word);
    if (out.length >= HINTS_MAX) break;
  }
  return out;
}

/** What the speech-to-text is told about the recording: who is talking, about what, and as many of the names as fit. */
export function speechPrompt(keywords: readonly string[]): string {
  const opening = 'A sales rep at Easy Stones, a stone and quartz distributor, saying what happened at a customer visit: '
    + 'the customer or company, what was discussed, the outcome and the follow-up.';
  if (!keywords.length) return opening;
  let names = '';
  for (const k of keywords) {
    const next = names ? `${names}, ${k}` : k;
    if (opening.length + ' Names that may be said: .'.length + next.length > PROMPT_CHARS_MAX) break;
    names = next;
  }
  return names ? `${opening} Names that may be said: ${names}.` : opening;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
export type DecodedAudio = { ok: true; buffer: Buffer; mime: string } | { ok: false; message: string };

/** The phone's recording, checked: a known audio type, real base64, not empty, not over AUDIO_BYTES_MAX. */
export function decodeAudio(audio: unknown): DecodedAudio {
  const a = audio as Partial<TurnAudio> | null;
  if (!a || typeof a !== 'object' || Array.isArray(a) || typeof a.data !== 'string' || typeof a.mime !== 'string') return { ok: false, message: 'The recording is not valid.' };
  const mime = a.mime.split(';')[0].trim().toLowerCase();
  if (!(AUDIO_TYPES as readonly string[]).includes(mime)) return { ok: false, message: 'That kind of recording can’t be read.' };
  const data = a.data.replace(/\s+/g, '');
  // 4 base64 characters are 3 bytes: refuse an oversized one before decoding it.
  if (!data || data.length % 4 !== 0 || !BASE64.test(data)) return { ok: false, message: 'The recording is not valid.' };
  if ((data.length / 4) * 3 > AUDIO_BYTES_MAX + 2) return { ok: false, message: 'The recording is too long.' };
  const buffer = Buffer.from(data, 'base64');
  if (!buffer.length) return { ok: false, message: 'The recording is empty.' };
  if (buffer.length > AUDIO_BYTES_MAX) return { ok: false, message: 'The recording is too long.' };
  return { ok: true, buffer, mime };
}

/** The file name the speech-to-text is given (it goes by the extension). */
export function audioFileName(mime: string): string {
  if (/wav|wave/.test(mime)) return 'turn.wav';
  if (/mp4|m4a/.test(mime)) return 'turn.m4a';
  if (/mpeg/.test(mime)) return 'turn.mp3';
  if (/webm/.test(mime)) return 'turn.webm';
  if (/ogg/.test(mime)) return 'turn.ogg';
  return 'turn.flac';
}

/** Seconds in a WAV recording, from its header (0 when it isn't a WAV this can read: the estimate then counts nothing). */
export function wavSeconds(buffer: Buffer): number {
  if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') return 0;
  let byteRate = 0;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === 'fmt ' && offset + 16 <= buffer.length) byteRate = buffer.readUInt32LE(offset + 16);
    if (id === 'data') {
      if (!byteRate) return 0;
      const bytes = Math.min(size, buffer.length - offset - 8);
      return Math.round((bytes / byteRate) * 100) / 100;
    }
    offset += 8 + size + (size % 2);
  }
  return 0;
}

export function transcribeCostUsd(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.round(((seconds / 60) * TRANSCRIBE_USD_PER_MINUTE) * 1e8) / 1e8;
}
