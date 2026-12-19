import * as ExpoSpeech from 'expo-speech';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { VoiceController, type AudioRoute, type Synth } from './voice';

/** The real voice (expo-speech) behind the `Synth` port, and the one voice the app shares (two-way voice, 2026-12-19). */
export const expoSynth: Synth = {
  speak: (text, o) => ExpoSpeech.speak(text, {
    language: o.language, rate: o.rate, ...(o.voice ? { voice: o.voice } : {}),
    onDone: o.onDone, onStopped: o.onStopped, onError: o.onError
  }),
  stop: () => ExpoSpeech.stop(),
  voices: async () => (await ExpoSpeech.getAvailableVoicesAsync()).map((v) => ({ identifier: v.identifier, language: v.language, quality: String(v.quality ?? '') }))
};

/**
 * The same audio session the recognizer uses (play and record, speaker by default, Bluetooth allowed), so a line is heard through the
 * speaker / AirPods / the car even with the ring switch on silent, and listening can start again straight after. iOS only; elsewhere a no-op.
 */
export const speakerRoute: AudioRoute = {
  forSpeaking: () => {
    ExpoSpeechRecognitionModule.setCategoryIOS({
      category: 'playAndRecord',
      categoryOptions: ['defaultToSpeaker', 'allowBluetooth', 'allowBluetoothA2DP'],
      mode: 'default'
    });
    ExpoSpeechRecognitionModule.setAudioSessionActiveIOS(true);
  }
};

let shared: VoiceController | null = null;
export function voiceController(): VoiceController {
  return (shared ??= new VoiceController(expoSynth, speakerRoute, { now: () => Date.now(), after: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } }));
}
