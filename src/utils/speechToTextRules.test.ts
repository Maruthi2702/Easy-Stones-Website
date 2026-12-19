import { describe, expect, it } from 'vitest';
import {
  KEYWORD_CHARS_MAX, PROMPT_CHARS_MAX, audioFileName, decodeAudio, speechKeywords, speechPrompt, transcribeCostUsd, wavSeconds
} from './speechToTextRules.ts';
import { AUDIO_BYTES_MAX, HINTS_MAX } from './assistantContract.ts';

const wav = (bytes: number, byteRate = 32_000) => {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + bytes, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16_000, 24); h.writeUInt32LE(byteRate, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(bytes, 40);
  return Buffer.concat([h, Buffer.alloc(bytes)]);
};

describe('speechKeywords', () => {
  it('puts the phone\'s names first, then the server\'s, without repeats, and drops what the API refuses', () => {
    expect(speechKeywords([' Cascade  Fabrication ', 'cascade fabrication', 5, '', 'Smith <Granite>\nKent'], ['Calacatta Gold', 'CASCADE FABRICATION']))
      .toEqual(['Cascade Fabrication', 'Smith Granite Kent', 'Calacatta Gold']);
  });
  it('takes no list as none, cuts long names and stops at HINTS_MAX', () => {
    expect(speechKeywords('Cascade', ['A'])).toEqual(['A']);
    expect(speechKeywords(['x'.repeat(200)])[0]).toHaveLength(KEYWORD_CHARS_MAX);
    expect(speechKeywords(Array.from({ length: 150 }, (_, i) => `Name ${i}`))).toHaveLength(HINTS_MAX);
  });
});

describe('speechPrompt', () => {
  it('says what the recording is about and names as many as fit', () => {
    expect(speechPrompt([])).not.toContain('Names');
    const p = speechPrompt(['Cascade Fabrication', 'Calacatta Gold']);
    expect(p).toMatch(/Easy Stones/);
    expect(p).toContain('Names that may be said: Cascade Fabrication, Calacatta Gold.');
    const long = speechPrompt(Array.from({ length: 100 }, (_, i) => `Some Long Customer Name ${i}`));
    expect(long.length).toBeLessThanOrEqual(PROMPT_CHARS_MAX);
    expect(long).toContain('Some Long Customer Name 0');
    expect(long.endsWith('.')).toBe(true);
  });
});

describe('decodeAudio', () => {
  it('accepts a known kind of real base64 and gives the bytes', () => {
    const out = decodeAudio({ data: wav(10).toString('base64'), mime: 'audio/wav; codecs=1' });
    expect(out).toMatchObject({ ok: true, mime: 'audio/wav' });
    if (out.ok) expect(out.buffer.length).toBe(54);
  });
  it.each([
    ['nothing', null], ['a list', []], ['no data', { mime: 'audio/wav' }], ['an unknown kind', { data: 'AAAA', mime: 'text/plain' }],
    ['not base64', { data: 'abc$', mime: 'audio/wav' }], ['empty', { data: '', mime: 'audio/wav' }],
    ['too big', { data: Buffer.alloc(AUDIO_BYTES_MAX + 3).toString('base64'), mime: 'audio/wav' }]
  ])('refuses %s', (_n, a) => { expect(decodeAudio(a).ok).toBe(false); });
});

describe('a recording\'s length and cost', () => {
  it('reads seconds from a WAV header, and 0 from anything else', () => {
    expect(wavSeconds(wav(64_000))).toBe(2);
    expect(wavSeconds(wav(64_000, 0))).toBe(0);
    expect(wavSeconds(Buffer.from('not a wav file at all, just some bytes here....'))).toBe(0);
    expect(wavSeconds(Buffer.alloc(10))).toBe(0);
  });
  it('costs a list price per minute, nothing for nothing', () => {
    expect(transcribeCostUsd(60)).toBeCloseTo(0.006, 8);
    expect(transcribeCostUsd(0)).toBe(0);
    expect(transcribeCostUsd(Number.NaN)).toBe(0);
  });
  it('names the file by its kind', () => {
    expect(['audio/wav', 'audio/m4a', 'audio/mpeg', 'audio/webm', 'audio/ogg', 'audio/flac'].map(audioFileName))
      .toEqual(['turn.wav', 'turn.m4a', 'turn.mp3', 'turn.webm', 'turn.ogg', 'turn.flac']);
  });
});
