import type { SpeechAvailability, TurnAudio } from '../../utils/assistantContract';
import { getSpeech, listen, speak, speechAvailability, stopSpeaking } from './speechPlugin';

/**
 * What the assistant needs from the phone's speech recognizer, in one small interface so the hook can be tested with a fake.
 * The real one is the app's `Speech` bridge plugin (src/features/voiceAssistant/speechPlugin.ts, built with the app in mobile/).
 * In a browser, or an app build from before the plugin, `availability()` says not available and the button never shows.
 */
export interface ListeningHandle {
  /** Stops and resolves with everything heard (the recognizer's chunks joined), and the recording when one was asked for and made. */
  stop(): Promise<{ text: string; audio?: TurnAudio }>;
  abort(): Promise<void>;
  /** Each returns an unsubscribe. */
  onPartial(cb: (text: string) => void): () => void;
  onLevel(cb: (level: number) => void): () => void;
  onError(cb: (e: { code: string; message: string }) => void): () => void;
}

export interface SpeechDriver {
  availability(): Promise<SpeechAvailability>;
  requestPermission(): Promise<{ granted: boolean; canAskAgain: boolean }>;
  /** `record`: also keep the audio for the server's speech-to-text (only asked when the server and the phone both can). */
  listen(options: { hints: string[]; lang?: string; record?: boolean }): Promise<ListeningHandle>;
  /** Says a line (only when `availability().canSpeak`); resolves true when said to the end, false when cut off or it couldn't. */
  speak?(text: string): Promise<boolean>;
  stopSpeaking?(): Promise<void>;
}

const OFF: SpeechAvailability = { available: false, onDevice: false, permission: 'undetermined' };

export const defaultSpeech: SpeechDriver = {
  async availability() {
    try { return await speechAvailability(); } catch { return OFF; }
  },
  async requestPermission() {
    try { return (await getSpeech()?.requestPermission()) ?? { granted: false, canAskAgain: false }; } catch { return { granted: false, canAskAgain: false }; }
  },
  async listen(options) {
    // speechPlugin.listen resolves a handle whose stopWithAudio() gives { text, audio? }: what the assistant wants.
    const handle = await listen(options.hints, { lang: options.lang, record: options.record });
    return {
      stop: () => handle.stopWithAudio(),
      abort: () => handle.abort(),
      onPartial: handle.onPartial,
      onLevel: handle.onLevel,
      onError: (cb) => handle.onError((code, message) => cb({ code, message }))
    };
  },
  speak: (text) => speak(text),
  stopSpeaking: () => stopSpeaking()
};
