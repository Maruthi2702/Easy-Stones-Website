import type { PluginImpl } from '../host/protocol';
import type { SpeechController, SpeechEvents } from './core';
import type { VoiceController } from './voice';

/**
 * The bridge's `Speech` plugin (contract: src/utils/assistantContract.ts `SpeechPlugin`) over a controller. The controller is asked for
 * lazily so importing this never touches the native module. Calls: available, requestPermission, start({ hints, lang, record }),
 * stop → { text, audio? } (audio only when `record` was asked), abort, and — with a voice (two-way voice, 2026-12-19) — speak({ text })
 * → { done } and stopSpeaking. Events (addListener): `partial` { text }, `level` { level }, `error` { code, message }.
 */
export function speechPluginFor(getController: () => SpeechController, getVoice: (() => VoiceController) | null = null): PluginImpl {
  const event = <K extends keyof SpeechEvents>(name: K) => (emit: (data: unknown) => void) => getController().on(name, (d) => emit(d));
  return {
    calls: {
      available: async () => ({ ...(await getController().available()), ...(getVoice ? { canSpeak: true } : {}) }),
      requestPermission: () => getController().requestPermission(),
      start: async (o: { hints?: string[]; lang?: string; record?: boolean }) => {
        // Never listen over a line being said: the mic would hear the assistant.
        if (getVoice) await getVoice().stop();
        await getController().start({ hints: o?.hints ?? [], lang: typeof o?.lang === 'string' ? o.lang : undefined, record: o?.record === true });
        return {};
      },
      stop: () => getController().stop(),
      abort: async () => { await getController().abort(); return {}; },
      ...(getVoice ? {
        speak: async (o: { text?: string }) => {
          // Never speak while listening: a mic still open would hear the line as the rep's words.
          await getController().abort();
          return await getVoice().speak(o?.text ?? '');
        },
        stopSpeaking: async () => { await getVoice().stop(); return {}; }
      } : {})
    },
    callbacks: {},
    events: { partial: event('partial'), level: event('level'), error: event('error') }
  };
}
