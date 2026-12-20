/**
 * The voice assistant's CONTRACT: what the website, the phone app and the server agree on. Pure types and constants — no logic, no imports
 * from the screens or the server — so each side can be built and tested on its own. Plan: docs/VOICE_ASSISTANT_PLAN.md. Additive changes only:
 * if a side needs something different, change it here first and say so in the commit.
 */
import type { Asking, Question, SpokenVisit } from './assistantVisit.ts';

export type { Asking, Question, SpokenVisit };

/** Users & Roles switches (own section "Voice assistant"). Admin holds both; director and manager are given `use_voice_assistant` once. */
export const USE_VOICE_ASSISTANT = 'use_voice_assistant';
export const MANAGE_VOICE_WORDS = 'manage_voice_words';

export const TURN_TEXT_MAX = 2000;
/** Per person. The day is a rolling 24 h (Postgres rate-limit store); the minute guards a stuck button. */
export const TURNS_PER_DAY = 40;
export const TURNS_PER_MINUTE = 10;
/** Apple's limit on the phrases handed to the recognizer (and the most the server passes on to its speech-to-text). */
export const HINTS_MAX = 100;

// ─── Server speech-to-text (2026-12-19) ──────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * The phone's own recognizer misheard stone and customer names, so a phone that can record sends the turn's AUDIO with the words it heard.
 * The server turns the audio into words itself (src/services/speechToText.ts, told the customer and stone names to expect) and uses those;
 * the phone's words stay the fallback when the server can't. Off unless the server has OPENAI_API_KEY (`WordsResponse.cloudSpeech`).
 * The audio is passed straight through: never stored, never logged.
 */
export const AUDIO_BYTES_MAX = 2_500_000;          // a minute of 16 kHz 16-bit mono WAV is about 1.9 MB
export const RECORDING_SAMPLE_RATE = 16_000;
export const AUDIO_TYPES = ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/mpeg', 'audio/webm', 'audio/ogg', 'audio/flac'] as const;
export type TurnAudio = { /** base64, no data: prefix */ data: string; mime: string };

// ─── POST /api/assistant/turn ────────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * One spoken turn. The first turn has no `draft`. A later turn answers a question: it carries the `draft` so far and `asking` (the question
 * that was put). The server merges — only the asked field is replaced; other fields are filled only when they were empty (`mergeSpokenVisit`).
 * `today` is the person's local day (YYYY-MM-DD); the server accepts it only within a day of its own clock, else uses its own.
 * The transcript is never stored or logged.
 */
export interface TurnRequest {
  /** What the phone heard. May be "" when `audio` is sent (the server's words are used). */
  text: string;
  today: string;
  draft?: SpokenVisit;
  /** The question this turn answers, or `change` for a correction said at the read-back (every field said replaces the old one). */
  asking?: Asking | null;
  /** The recording of this turn, when the phone made one and the server said `cloudSpeech`. */
  audio?: TurnAudio;
  /** The names to expect (this rep's customers, the company's words), ≤ HINTS_MAX: they steer the server's speech-to-text. */
  hints?: string[];
}

export type TurnFailure = 'empty' | 'refused' | 'unreadable' | 'failed' | 'busy';
export type TurnResponse =
  | { ok: true; draft: SpokenVisit; /** The server's own words for the audio, when it used them (the sheet shows them as what was said). */ heard?: string }
  | { ok: false; reason: TurnFailure; message: string; heard?: string };
/** HTTP: 200 with the body above (a model failure is `ok:false`, not an error); 400 bad body; 401/403 no login / no `use_voice_assistant`;
 *  429 limit reached (body `{ message, retryAfterSeconds? }`); 503 the server has no ANTHROPIC_API_KEY (the screen offers typing).
 *  400 also for audio that isn't base64, isn't one of AUDIO_TYPES, or is over AUDIO_BYTES_MAX. */

// ─── GET /api/assistant/words ────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** What the phone's recognizer is told to expect (`hints`, ≤ HINTS_MAX, hardest first) and what Claude is told to correct (kept on the
 *  server — the app only needs `version` to know when its cached hints are stale). Needs `use_voice_assistant`. */
export interface WordsResponse {
  /** Changes whenever any voice word changes; the app re-reads when it differs from its copy. */
  version: string;
  hints: string[];
  /** True when the server turns recorded audio into words (OPENAI_API_KEY is set): the phone then records each turn and sends it. */
  cloudSpeech?: boolean;
}

// ─── GET /api/assistant/nearby?lat=&lng=&accuracy=&today=&skip= (2026-12-20, Easy's "which customer?") ──────────────────────────────────
/** Easy's customer list: today's stops not logged yet (from the rep's own trail, only when their role is tracked), then the nearest
 *  customers the rep may see. `lat`/`lng` together or neither (then only the stops); `accuracy` in metres; `skip` = ids to leave out
 *  (the customer just logged), comma-separated, at most NEARBY_SKIP_MAX. `rough` = the reading was too poor to put them in order (the
 *  screen says "Customers around here"). Needs `use_voice_assistant`. Rules: src/utils/easyNearby.ts. */
export const NEARBY_SKIP_MAX = 20;
export interface NearbyCustomer {
  id: string;
  label: string;
  city: string;
  /** Straight-line miles from the reading, one decimal; 0 when there was no reading. */
  miles: number;
  /** When the rep's stay there began (ISO), for a stop not logged. */
  stoppedAt?: string;
}
export interface NearbyResponse { customers: NearbyCustomer[]; rough: boolean; tracked: boolean }

// ─── Voice words (Admin → Voice Assistant → Words) — need `manage_voice_words` ───────────────────────────────────────────────────────────
export type VoiceWordKind = 'stone' | 'brand' | 'branch' | 'business' | 'slang' | 'customer' | 'other';
export interface VoiceWord {
  id: string;
  /** What the recognizer tends to write ("cala cotta gold"). "" for a plain word that is only a hint. */
  heard: string;
  /** What it should be ("Calacatta Gold"). Always set. */
  meant: string;
  kind: VoiceWordKind;
  active: boolean;
  note: string;
  updatedAt: string;
}
export type VoiceWordInput = Pick<VoiceWord, 'heard' | 'meant' | 'kind'> & Partial<Pick<VoiceWord, 'active' | 'note'>>;
/** GET    /api/assistant/voice-words          → { words: VoiceWord[] }
 *  POST   /api/assistant/voice-words          VoiceWordInput → VoiceWord      (409 when `heard` (case-insensitive) is already a word)
 *  PATCH  /api/assistant/voice-words/:id      Partial<VoiceWordInput> → VoiceWord
 *  DELETE /api/assistant/voice-words/:id      → { ok: true }                   (hide instead of delete is the screen's default) */

// ─── GET /api/assistant/usage?month=YYYY-MM — needs `manage_voice_words`; counts and cost only, never text ──────────────────────────────────
export interface UsageResponse {
  month: string;
  turns: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  /** Estimated from the model's list price. */
  costUsd: number;
  people: { userId: string; name: string; turns: number; failed: number }[];
}

// ─── Saving the visit ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The visit is saved by the ordinary `POST /api/customers/:id/visits`. The assistant adds ONE field to that body: `byVoice: true`. The server
 *  keeps it (`visits.by_voice`) only from someone holding `use_voice_assistant`, ignores it otherwise, and visit answers carry `byVoice: boolean`. */

// ─── The phone's Speech plugin (bridge name `Speech`, mobile/src/host) ───────────────────────────────────────────────────────────────────
export interface SpeechAvailability {
  /** False in a browser and in an app build without the plugin (the call fails, the web side treats that as false). */
  available: boolean;
  onDevice: boolean;
  permission: 'granted' | 'denied' | 'undetermined';
  /** Builds from 2026-12-19 on can also record the turn (`start({ record: true })`); older builds leave it out. */
  canRecord?: boolean;
  /** Builds with the two-way voice (2026-12-19, v2) can also SPEAK a line (`speak`, the iPhone's own voice); older builds leave it out
   *  and the assistant stays silent, showing its lines as text. */
  canSpeak?: boolean;
}
export interface SpeechPlugin {
  available(): Promise<SpeechAvailability>;
  requestPermission(): Promise<{ granted: boolean; canAskAgain: boolean }>;
  /** Starts listening. Resolves once listening has begun. `record` also keeps the audio (one file, overwritten every turn). */
  start(options: { hints: string[]; lang?: string; record?: boolean }): Promise<void>;
  /** Stops and resolves with everything heard, the recognizer's chunks joined (`addResult` / `heardText`), and the recording when
   *  `record` was asked and it is under AUDIO_BYTES_MAX (older builds never send `audio`). */
  stop(): Promise<{ text: string; audio?: TurnAudio }>;
  abort(): Promise<void>;
  /** Says a line out loud in the phone's own voice (only when `canSpeak`). Resolves when it has finished (`done: true`), or was cut off
   *  by `stopSpeaking`, a newer line or an error (`done: false`). Never listens and speaks at once: the website stops the mic first. */
  speak?(options: { text: string }): Promise<{ done: boolean }>;
  /** Stops a line being said (the rep tapped the mic to cut in, or closed the assistant). */
  stopSpeaking?(): Promise<void>;
  /** Events: `partial` { text } (everything heard so far), `level` { level } (0..1, for the animation), `error` { code, message }. */
  addListener(event: 'partial' | 'level' | 'error', handler: (data: any) => void): Promise<{ remove: () => Promise<void> }>;
}
