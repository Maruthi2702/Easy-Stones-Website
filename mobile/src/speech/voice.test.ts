import { describe, expect, it } from 'vitest';
import { FakeClock, FakeRecognizer, flush } from './fakes';
import { SpeechController } from './core';
import { capFor, cleanLine, LINE_MAX, pickVoice, VoiceController, type Synth, type SynthOptions, type VoiceInfo } from './voice';
import { speechPluginFor } from './plugin';

class FakeSynth implements Synth {
  said: { text: string; o: SynthOptions }[] = [];
  stops = 0;
  list: VoiceInfo[] = [];
  failVoices = false;
  throwOnSpeak = false;
  speak(text: string, o: SynthOptions) { if (this.throwOnSpeak) throw new Error('no'); this.said.push({ text, o }); }
  stop() { this.stops++; const last = this.said[this.said.length - 1]; last?.o.onStopped(); }
  async voices() { if (this.failVoices) throw new Error('no voices'); return this.list; }
  last() { return this.said[this.said.length - 1]; }
}

const setup = () => {
  const synth = new FakeSynth();
  const clock = new FakeClock();
  const routed: number[] = [];
  const route = { forSpeaking: () => { routed.push(1); } };
  return { synth, clock, routed, voice: new VoiceController(synth, route, clock) };
};

describe('cleanLine / pickVoice / capFor', () => {
  it('one line of plain words, capped', () => {
    expect(cleanLine('  Got it,\n  Smith   Granite. ')).toBe('Got it, Smith Granite.');
    expect(cleanLine(42)).toBe('');
    expect(cleanLine('x'.repeat(LINE_MAX + 50))).toHaveLength(LINE_MAX);
  });
  it('picks Premium, then Enhanced, in the language; else the default', () => {
    const v = [
      { identifier: 'a', language: 'en-US', quality: 'Default' },
      { identifier: 'b', language: 'en-US', quality: 'Enhanced' },
      { identifier: 'c', language: 'en-GB', quality: 'Premium' }
    ];
    expect(pickVoice(v)).toBe('b');
    expect(pickVoice([...v, { identifier: 'd', language: 'en_US', quality: 'Premium' }])).toBe('d');
    expect(pickVoice([{ identifier: 'a', language: 'en-US', quality: 'Default' }])).toBeUndefined();
    expect(pickVoice([])).toBeUndefined();
  });
  it('a longer line gets longer before it is given up on', () => {
    expect(capFor('a'.repeat(100))).toBeGreaterThan(capFor('a'));
  });
});

describe('VoiceController', () => {
  it('says a line through the speaker in the best voice and answers when done', async () => {
    const { synth, routed, voice } = setup();
    synth.list = [{ identifier: 'enh', language: 'en-US', quality: 'Enhanced' }];
    const p = voice.speak('Which customer?');
    await flush();
    expect(routed).toHaveLength(1);
    expect(synth.last().text).toBe('Which customer?');
    expect(synth.last().o.voice).toBe('enh');
    expect(synth.last().o.language).toBe('en-US');
    synth.last().o.onDone();
    expect(await p).toEqual({ done: true });
  });
  it('an empty line is done at once and says nothing', async () => {
    const { synth, voice } = setup();
    expect(await voice.speak('   ')).toEqual({ done: true });
    expect(synth.said).toHaveLength(0);
  });
  it('a newer line cuts the old one off', async () => {
    const { synth, voice } = setup();
    const first = voice.speak('One');
    await flush();
    const second = voice.speak('Two');
    expect(await first).toEqual({ done: false });
    await flush();
    expect(synth.last().text).toBe('Two');
    synth.last().o.onDone();
    expect(await second).toEqual({ done: true });
  });
  it('stop() cuts the line off; stop() with nothing playing does nothing', async () => {
    const { synth, voice } = setup();
    await voice.stop();
    expect(synth.stops).toBe(0);
    const p = voice.speak('Save it?');
    await flush();
    await voice.stop();
    expect(await p).toEqual({ done: false });
    expect(synth.stops).toBeGreaterThan(0);
  });
  it('a synthesizer that never answers is given up on after the cap', async () => {
    const { synth, clock, voice } = setup();
    synth.stop = () => { synth.stops++; };
    const p = voice.speak('Hello there');
    await flush();
    clock.advance(capFor('Hello there') + 1);
    expect(await p).toEqual({ done: false });
    expect(synth.stops).toBe(1);
  });
  it('an error, a throw, no voices or a failing route still answer', async () => {
    const { synth, voice } = setup();
    synth.failVoices = true;
    const p = voice.speak('A');
    await flush();
    expect(synth.last().o.voice).toBeUndefined();
    synth.last().o.onError(new Error('x'));
    expect(await p).toEqual({ done: false });
    synth.throwOnSpeak = true;
    expect(await voice.speak('B')).toEqual({ done: false });
    const bad = new VoiceController(new FakeSynth(), { forSpeaking: () => { throw new Error('session'); } }, new FakeClock());
    const q = bad.speak('C');
    await flush();
    await bad.stop();
    expect(await q).toEqual({ done: false });
  });
});

describe('the Speech plugin with a voice', () => {
  const plugin = () => {
    const rec = new FakeRecognizer();
    const controller = new SpeechController(rec, new FakeClock());
    const { synth, voice } = setup();
    return { rec, synth, impl: speechPluginFor(() => controller, () => voice) };
  };
  it('says it can speak, and an old-style plugin without a voice does not', async () => {
    const { impl } = plugin();
    expect(await impl.calls.available({})).toMatchObject({ available: true, canSpeak: true });
    const rec = new FakeRecognizer();
    const bare = speechPluginFor(() => new SpeechController(rec, new FakeClock()));
    expect((await bare.calls.available({}) as { canSpeak?: boolean }).canSpeak).toBeUndefined();
    expect(bare.calls.speak).toBeUndefined();
  });
  it('speaks only with the mic closed, and listening cuts a line off', async () => {
    const { rec, synth, impl } = plugin();
    const said = impl.calls.speak({ text: 'What happened?' }) as Promise<{ done: boolean }>;
    await flush(); await flush();
    expect(synth.last().text).toBe('What happened?');
    await impl.calls.start({ hints: [] });
    expect(await said).toEqual({ done: false });
    expect(rec.calls).toContain('start');
    expect(await impl.calls.stopSpeaking({})).toEqual({});
  });
});
