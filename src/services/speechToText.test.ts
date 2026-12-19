import { describe, expect, it, vi } from 'vitest';
import { createTranscriber, DEFAULT_TRANSCRIBE_MODEL, takesKeywords } from './speechToText.ts';
import { createBreaker } from './visitExtract.ts';

type Call = { url: string; init: { headers: Record<string, string>; body: FormData } };
const answer = (status: number, body: unknown = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const audio = Buffer.from('RIFF....WAVE');
const opts = { mime: 'audio/wav', prompt: 'A sales rep…', keywords: ['Cascade Fabrication', 'Calacatta Gold'] };

function setup(replies: Array<ReturnType<typeof answer> | Error>, model?: string) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (url: string, init: Call['init']) => {
    calls.push({ url, init });
    const r = replies.shift();
    if (!r) throw new Error('no reply');
    if (r instanceof Error) throw r;
    return r;
  });
  const t = createTranscriber({ apiKey: 'test-key', model, fetchImpl: fetchImpl as never, sleep: async () => {} })!;
  return { t, calls, fetchImpl };
}

describe('createTranscriber', () => {
  it('is off without a key', () => {
    expect(createTranscriber({ apiKey: '' })).toBeNull();
  });

  it('sends the recording, the prompt, the names and English, and answers the words tidied', async () => {
    const { t, calls } = setup([answer(200, { text: '  Visited  Cascade Fabrication ' })]);
    expect(t.model).toBe(DEFAULT_TRANSCRIBE_MODEL);
    expect(await t.transcribe(audio, opts)).toMatchObject({ ok: true, text: 'Visited Cascade Fabrication' });
    const { url, init } = calls[0];
    expect(url).toBe('https://api.openai.com/v1/audio/transcriptions');
    expect(init.headers.Authorization).toBe('Bearer test-key');
    expect(init.body.get('model')).toBe('gpt-transcribe');
    expect(init.body.getAll('keywords[]')).toEqual(['Cascade Fabrication', 'Calacatta Gold']);
    expect(init.body.getAll('languages[]')).toEqual(['en']);
    expect(init.body.get('language')).toBeNull();
    expect(init.body.get('prompt')).toBe('A sales rep…');
    const file = init.body.get('file') as File;
    expect(file.name).toBe('turn.wav');
    expect(file.size).toBe(audio.length);
  });

  it('gives an older model the names only in the prompt, with one language', async () => {
    const { t, calls } = setup([answer(200, { text: 'hi' })], 'gpt-4o-transcribe');
    await t.transcribe(audio, { ...opts, prompt: '' });
    expect(calls[0].init.body.getAll('keywords[]')).toEqual([]);
    expect(calls[0].init.body.get('language')).toBe('en');
    expect(calls[0].init.body.get('prompt')).toBeNull();
    expect(takesKeywords('gpt-transcribe-2027')).toBe(true);
    expect(takesKeywords('whisper-1')).toBe(false);
  });

  it('tries once more after a dropped connection, a 429 or a 5xx', async () => {
    const a = setup([new Error('socket hang up'), answer(200, { text: 'ok' })]);
    expect((await a.t.transcribe(audio, opts)).ok).toBe(true);
    const b = setup([answer(503), answer(429)]);
    expect(await b.t.transcribe(audio, opts)).toMatchObject({ ok: false, reason: 'failed', status: 429 });
    expect(b.fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does not ask again after a 4xx (our request, or the key)', async () => {
    const { t, fetchImpl } = setup([answer(400, { error: { message: 'bad keyword' } })]);
    expect(await t.transcribe(audio, opts)).toMatchObject({ ok: false, reason: 'rejected', status: 400 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('calls an answer without text a failure', async () => {
    const { t } = setup([answer(200, { nope: 1 })]);
    expect(await t.transcribe(audio, opts)).toMatchObject({ ok: false, reason: 'failed' });
  });

  it('stops asking for a while after three failures in a row', async () => {
    let now = 0;
    const breaker = createBreaker({ now: () => now });
    const fetchImpl = vi.fn(async () => { throw new Error('down'); });
    const t = createTranscriber({ apiKey: 'k', fetchImpl: fetchImpl as never, breaker, sleep: async () => {} })!;
    for (let i = 0; i < 3; i++) await t.transcribe(audio, opts);
    expect(fetchImpl).toHaveBeenCalledTimes(6);
    expect(await t.transcribe(audio, opts)).toMatchObject({ ok: false, shortCircuited: true });
    expect(fetchImpl).toHaveBeenCalledTimes(6);
    now = 31_000;
    await t.transcribe(audio, opts);
    expect(fetchImpl).toHaveBeenCalledTimes(8);
  });
});
