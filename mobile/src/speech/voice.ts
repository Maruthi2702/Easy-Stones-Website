import type { Clock } from './core';

/**
 * The assistant's VOICE (two-way voice, 2026-12-19; plan docs/VOICE_ASSISTANT_V2_PLAN.md): says one line at a time in the iPhone's own
 * voice (expo-speech / AVSpeechSynthesizer: free, instant, works with no signal). Plain TypeScript with every outside thing passed in
 * (`Synth`, `AudioRoute`, `Clock`) so it is tested with fakes (voice.test.ts), like core.ts.
 *
 * Rules it keeps: one line at a time (a new line, or `stop()`, cuts the old one off and answers it `done: false`); every `speak()` is
 * answered, even when the synthesizer never reports back (a cap from the line's length); the line plays loud through the speaker,
 * AirPods or the car, never the quiet earpiece, and with the ring switch on silent (`AudioRoute.forSpeaking`, the same "play and record,
 * speaker by default" session the recognizer uses, so the switch back to listening is quick); the best English voice on the phone is
 * picked once (Premium, then Enhanced, then the default).
 */
export const LINE_MAX = 600;
export const SPEAK_RATE = 0.52;
export const DEFAULT_VOICE_LANG = 'en-US';
/** The longest a line may take before it is treated as finished anyway: a base plus a generous time per character (speech is ~14 chars/s). */
export const CAP_BASE_MS = 2500;
export const CAP_PER_CHAR_MS = 110;

export type VoiceInfo = { identifier: string; language: string; quality?: string };
export type SynthOptions = {
  language: string;
  rate: number;
  voice?: string;
  onDone: () => void;
  onStopped: () => void;
  onError: (e: unknown) => void;
};
export interface Synth {
  speak(text: string, options: SynthOptions): void;
  stop(): void | Promise<void>;
  voices(): Promise<VoiceInfo[]>;
}
export interface AudioRoute {
  /** Puts the phone's audio where a spoken line is heard (speaker / Bluetooth, even on silent). May throw; speaking goes on anyway. */
  forSpeaking(): void;
}

/** The text as it is said: one line of plain words, no runs of spaces, at most LINE_MAX characters. */
export function cleanLine(text: unknown): string {
  return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, LINE_MAX) : '';
}

/** The best voice for `lang` on this phone: Premium, then Enhanced, then nothing (the phone's default for the language). */
export function pickVoice(voices: VoiceInfo[], lang = DEFAULT_VOICE_LANG): string | undefined {
  const want = lang.toLowerCase();
  const same = voices.filter((v) => typeof v?.identifier === 'string' && String(v.language || '').toLowerCase().replace('_', '-') === want);
  const rank = (q: unknown) => (/premium/i.test(String(q)) ? 2 : /enhanced/i.test(String(q)) ? 1 : 0);
  const best = same.reduce<VoiceInfo | null>((b, v) => (rank(v.quality) > (b ? rank(b.quality) : 0) ? v : b), null);
  return best?.identifier;
}

export const capFor = (text: string) => CAP_BASE_MS + CAP_PER_CHAR_MS * text.length;

type Line = { finish: (done: boolean) => void };

export class VoiceController {
  private readonly synth: Synth;
  private readonly route: AudioRoute;
  private readonly clock: Clock;
  private current: Line | null = null;
  private voice: Promise<string | undefined> | null = null;

  constructor(synth: Synth, route: AudioRoute, clock: Clock) { this.synth = synth; this.route = route; this.clock = clock; }

  private bestVoice(): Promise<string | undefined> {
    return (this.voice ??= this.synth.voices().then((v) => pickVoice(Array.isArray(v) ? v : [])).catch(() => undefined));
  }

  /** Says `text`; resolves when it has been said (`done: true`) or was cut off (`done: false`). */
  async speak(text: unknown): Promise<{ done: boolean }> {
    const line = cleanLine(text);
    this.cutOff();
    if (!line) return { done: true };
    const voice = await this.bestVoice();
    return await new Promise<{ done: boolean }>((resolve) => {
      let over = false;
      let cancelCap = () => {};
      const me: Line = {
        finish: (done) => {
          if (over) return;
          over = true;
          cancelCap();
          if (this.current === me) this.current = null;
          resolve({ done });
        }
      };
      // A line asked for while the voice was being picked was cut off by the newer one before it began.
      this.cutOff();
      this.current = me;
      try { this.route.forSpeaking(); } catch { /* speak anyway: worst case it is quiet */ }
      cancelCap = this.clock.after(() => { if (this.current === me) void this.stopSynth(); me.finish(false); }, capFor(line));
      try {
        this.synth.speak(line, {
          language: DEFAULT_VOICE_LANG,
          rate: SPEAK_RATE,
          ...(voice ? { voice } : {}),
          onDone: () => me.finish(true),
          onStopped: () => me.finish(false),
          onError: () => me.finish(false)
        });
      } catch {
        me.finish(false);
      }
    });
  }

  /** Stops the line being said, if any (it is answered `done: false`). */
  async stop(): Promise<void> {
    const had = this.current;
    this.cutOff();
    if (had) await this.stopSynth();
  }

  private cutOff() {
    const old = this.current;
    this.current = null;
    if (old) { void this.stopSynth(); old.finish(false); }
  }

  private async stopSynth() {
    try { await this.synth.stop(); } catch { /* already quiet */ }
  }
}
