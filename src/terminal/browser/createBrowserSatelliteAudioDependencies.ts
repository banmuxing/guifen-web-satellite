import { createASRManager } from "../../services/asr/createASRManager";
import { SpeechInteraction } from "../../interaction/SpeechInteraction";
import { WakeWordSessionCoordinator } from "../../interaction/WakeWordSessionCoordinator";
import { ContinuousListeningService } from "../../services/vad/ContinuousListeningService";
import { trimMonoPcm16Wav } from "../../services/vad/encodePcmWav";
import { BrowserAudioDiagnostics } from "./BrowserAudioDiagnostics";
import { BrowserPlaybackInterruptionCoordinator } from "./BrowserPlaybackInterruptionCoordinator";
import { createBrowserWakeWordProvider } from "./providers/createBrowserWakeWordProvider";
import { createBrowserSpeechPresenceGate } from "./providers/createBrowserSpeechPresenceGate";
import { createBrowserTerminalCapabilities } from "./createBrowserTerminalCapabilities";
import type { BrowserSatelliteAudioDependencies, BrowserSpeechTurnPolicy } from "./BrowserSatelliteAudioController";

/**
 * Browser composition root. Concrete browser services and model providers are
 * assembled here; BrowserSatelliteAudioController only coordinates contracts.
 */
export function createBrowserSatelliteAudioDependencies(speechTurnPolicy?: BrowserSpeechTurnPolicy): BrowserSatelliteAudioDependencies {
  return {
    speechTurnPolicy,
    createTerminal: createBrowserTerminalCapabilities,
    createSpeechInteraction: (callbacks) => new SpeechInteraction(createASRManager(), callbacks),
    createContinuousListening: (callbacks, options) => new ContinuousListeningService(callbacks, options),
    createSessionCoordinator: (...args) => new WakeWordSessionCoordinator(...args),
    createWakePhraseAudioProcessor: () => ({ trimLeadingWakePhrase: trimMonoPcm16Wav }),
    createAudioDiagnostics: (...args) => new BrowserAudioDiagnostics(...args),
    createPlaybackInterruption: (...args) => new BrowserPlaybackInterruptionCoordinator(...args),
    createWakeWordProvider: createBrowserWakeWordProvider,
    createSpeechPresenceGate: createBrowserSpeechPresenceGate,
  };
}
