import type { SpeechPresenceDetector, SpeechPresenceGate } from "../../core/AudioDetectionProviders.ts";
import { SherpaSpeechPresenceDetector } from "./SherpaSpeechPresenceDetector.ts";
import { StreamingPcmResampler } from "../audio/StreamingPcmResampler.ts";

export interface LocalSpeechPresenceGateOptions {
  detector?: SpeechPresenceDetector;
}

/**
 * Local-only speech-presence gate for one RMS-delimited utterance.
 *
 * It never uploads audio. The caller feeds microphone frames continuously;
 * speechStarted starts a fresh decision window and consumeSegment() returns
 * whether Sherpa detected speech anywhere in that window.
 */
export class LocalSpeechPresenceGate implements SpeechPresenceGate {
  private readonly detector: SpeechPresenceDetector;
  private readonly resampler = new StreamingPcmResampler();
  private speechSeenInCurrentSegment = false;
  private speechActiveInCurrentFrame = false;

  constructor(options: LocalSpeechPresenceGateOptions = {}) {
    this.detector = options.detector ?? new SherpaSpeechPresenceDetector({
      threshold: 0.5,
      minSpeechDuration: 0.15,
      minSilenceDuration: 0.3,
    });
  }

  async load(): Promise<void> {
    await this.detector.load();
    this.reset();
  }

  get isSpeechActive(): boolean {
    return this.speechActiveInCurrentFrame;
  }

  processFrame(
    samples: Float32Array,
    sampleRate: number,
    speechStarted: boolean,
  ): boolean {
    if (speechStarted) {
      // Drop resampler tail and VAD state from the previous utterance so a
      // prior positive frame cannot leak into the next candidate segment.
      this.resampler.reset();
      this.detector.reset();
      this.speechSeenInCurrentSegment = false;
      this.speechActiveInCurrentFrame = false;
    }

    const pcm16k = this.resampler.process(samples, sampleRate, 16000);
    if (pcm16k.length > 0) {
      const result = this.detector.processAudio(pcm16k);
      this.speechActiveInCurrentFrame = result.speechDetected;
      if (result.speechDetected) this.speechSeenInCurrentSegment = true;
    }

    return this.speechSeenInCurrentSegment;
  }

  /** Consume the current utterance decision and prepare for the next one. */
  consumeSegment(): boolean {
    const accepted = this.speechSeenInCurrentSegment;
    this.speechSeenInCurrentSegment = false;
    this.speechActiveInCurrentFrame = false;
    return accepted;
  }

  reset(): void {
    this.resampler.reset();
    this.detector.reset();
    this.speechSeenInCurrentSegment = false;
    this.speechActiveInCurrentFrame = false;
  }

  dispose(): void {
    this.reset();
    this.detector.dispose();
  }
}
