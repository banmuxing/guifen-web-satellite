import { createASRProvider } from "../../services/asr/createASRManager";
import { ASRManager } from "../../services/asr/ASRManager";
import { BrowserWavASRProvider } from "./BrowserWavASRProvider";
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
import {
  DEFAULT_VOICE_CAPABILITY_SETTINGS,
  type VoiceCapabilitySettings,
} from "../../core/VoiceCapabilitySettings.ts";

/**
 * Browser composition root. Concrete browser services and model providers are
 * assembled here; BrowserSatelliteAudioController only coordinates contracts.
 */
export function createBrowserSatelliteAudioDependencies(
  speechTurnPolicy?: BrowserSpeechTurnPolicy,
  voiceSettings: VoiceCapabilitySettings = DEFAULT_VOICE_CAPABILITY_SETTINGS,
): BrowserSatelliteAudioDependencies {
  return {
    speechTurnPolicy,
    createTerminal: (options) => createBrowserTerminalCapabilities({ ...options, voiceSettings }),
    createSpeechInteraction: (callbacks) => {
      const provider = createASRProvider(voiceSettings);
      const terminalProvider = voiceSettings.asr.provider === "sensevoice"
        ? new BrowserWavASRProvider(provider)
        : provider;
      return new SpeechInteraction(
        new ASRManager([terminalProvider], terminalProvider.id),
        callbacks,
        voiceSettings.asr.language,
      );
    },
    createContinuousListening: (callbacks, options) => new ContinuousListeningService(callbacks, {
      ...options,
      monitor: { ...options.monitor, ...voiceSettings.vad.rms },
    }),
    createSessionCoordinator: (...args) => new WakeWordSessionCoordinator(...args),
    createWakePhraseAudioProcessor: () => ({ trimLeadingWakePhrase: trimMonoPcm16Wav }),
    createAudioDiagnostics: (...args) => new BrowserAudioDiagnostics(...args),
    createPlaybackInterruption: (...args) => new BrowserPlaybackInterruptionCoordinator(...args),
    createWakeWordProvider: createBrowserWakeWordProvider,
    createSpeechPresenceGate: () => createBrowserSpeechPresenceGate(voiceSettings.vad.silero),
  };
}
