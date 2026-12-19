import { createBreaker, type Breaker } from './visitExtract.ts';
import { audioFileName } from '../utils/speechToTextRules.ts';

/**
 * The voice assistant's server speech-to-text (2026-12-19): the phone's recording of a turn → words, with the customer and stone names the
 * rep is likely to say handed over first, so they come back spelled right. The rules (names, prompt, checks) are
 * src/utils/speechToTextRules.ts; this file only makes the call, like visitExtract.ts.
 *
 * Set up by OPENAI_API_KEY (no key = no server speech-to-text: the phone's own words are used, exactly as before). VOICE_TRANSCRIBE_MODEL
 * picks the model (default `gpt-transcribe`, which also takes the names as `keywords`; the older gpt-4o-transcribe / whisper-1 get them in
 * the prompt only). Called straight from our server (no Bedrock), the owner's call on 2026-12-19.
 *
 * A rep is waiting, so: each attempt gives up after 10 s, one retry (a timeout, a dropped connection, a 429 or a 5xx), and the same small
 * circuit breaker as the Claude call (3 failures in a row → 30 s of answering `failed` at once). Any failure just means the phone's own
 * words are used. The audio and the words are never stored or logged here.
 */
export const DEFAULT_TRANSCRIBE_MODEL = 'gpt-transcribe';
export const TRANSCRIBE_TIMEOUT_MS = 10_000;
const ENDPOINT = 'https://api.openai.com/v1/audio/transcriptions';
const RETRY_PAUSE_MS = 300;

export type TranscribeOptions = { mime: string; prompt: string; keywords: string[]; lang?: string };
export type TranscribeResult =
  | { ok: true; text: string; ms: number }
  | { ok: false; reason: 'failed' | 'rejected'; ms: number; status?: number; shortCircuited?: boolean };
export type Transcriber = {
  model: string;
  transcribe: (audio: Buffer, opts: TranscribeOptions) => Promise<TranscribeResult>;
};

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: FormData; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

/** Takes `keywords[]` and `languages[]` (the newer model); the older ones take one `language` and the names only in the prompt. */
export const takesKeywords = (model: string) => /^gpt-transcribe/.test(model);

/** null when OPENAI_API_KEY isn't set. `fetchImpl`, `breaker` and `sleep` are for tests. */
export function createTranscriber({
  apiKey = process.env.OPENAI_API_KEY,
  model = process.env.VOICE_TRANSCRIBE_MODEL || DEFAULT_TRANSCRIBE_MODEL,
  fetchImpl = fetch as unknown as Fetch,
  breaker = createBreaker(),
  sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  timeoutMs = TRANSCRIBE_TIMEOUT_MS
}: { apiKey?: string; model?: string; fetchImpl?: Fetch; breaker?: Breaker; sleep?: (ms: number) => Promise<void>; timeoutMs?: number } = {}): Transcriber | null {
  if (!apiKey) return null;

  const form = (audio: Buffer, { mime, prompt, keywords, lang = 'en' }: TranscribeOptions) => {
    const f = new FormData();
    f.append('model', model);
    f.append('file', new Blob([new Uint8Array(audio)], { type: mime }), audioFileName(mime));
    if (prompt) f.append('prompt', prompt);
    if (takesKeywords(model)) {
      for (const k of keywords) f.append('keywords[]', k);
      f.append('languages[]', lang);
    } else {
      f.append('language', lang);
    }
    return f;
  };

  return {
    model,
    async transcribe(audio, opts) {
      const started = Date.now();
      const took = () => Date.now() - started;
      if (!breaker.allow()) return { ok: false, reason: 'failed', ms: 0, shortCircuited: true };
      for (let attempt = 1; attempt <= 2; attempt++) {
        let status = 0;
        try {
          const res = await fetchImpl(ENDPOINT, {
            method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: form(audio, opts), signal: AbortSignal.timeout(timeoutMs)
          });
          status = res.status;
          if (res.ok) {
            const body = (await res.json().catch(() => null)) as { text?: unknown } | null;
            breaker.success();
            if (!body || typeof body.text !== 'string') return { ok: false, reason: 'failed', ms: took(), status };
            return { ok: true, text: body.text.replace(/\s+/g, ' ').trim(), ms: took() };
          }
          console.error(`[speech-to-text] ${model} answered ${status} (attempt ${attempt})`);
          const again = status === 408 || status === 409 || status === 429 || status >= 500;
          if (!again) {
            // A 4xx is our request (or the key): asking again would answer the same. The service itself is up.
            breaker.success();
            return { ok: false, reason: 'rejected', ms: took(), status };
          }
        } catch (error) {
          console.error(`[speech-to-text] failed (attempt ${attempt}):`, error instanceof Error ? error.name : 'error');
        }
        if (attempt === 2) { breaker.failure(); return { ok: false, reason: 'failed', ms: took(), ...(status ? { status } : {}) }; }
        await sleep(RETRY_PAUSE_MS);
      }
      /* c8 ignore next */
      return { ok: false, reason: 'failed', ms: took() };
    }
  };
}
