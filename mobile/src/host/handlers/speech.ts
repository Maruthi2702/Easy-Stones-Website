import { speechPluginFor } from '../../speech/plugin';
import { speechController } from '../../speech/expoRecognizer';
import { voiceController } from '../../speech/expoVoice';

/** The assistant's listening and voice (website → `Speech` plugin). Only builds with this file answer it; older builds fail the call and the web side hides the mic. */
export const Speech = speechPluginFor(speechController, voiceController);
