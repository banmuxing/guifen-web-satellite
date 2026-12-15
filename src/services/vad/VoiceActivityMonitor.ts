import type { AudioFrameSource } from "../../core/AudioFrameSource.ts";
import {
  VoiceActivityDetector,
  type VoiceActivityDetectorOptions,
  type VoiceActivityFrameResult,
} from "./VoiceActivityDetector.ts";

export interface VoiceActivityMonitorCallbacks {
  /** Return current Sherpa speech activity to drive conversation endpointing. */
  onAudioFrame?(samples: Float32Array, sampleRate: number, result: VoiceActivityFrameResult, timestampMs: number): boolean | void;
  onFrame?(result: VoiceActivityFrameResult): void;
  onSpeechStart?(): void;
  onSpeechEnd?(result: VoiceActivityFrameResult): void;
  onError?(error: unknown): void;
}

/** Consumes platform-neutral PCM frames and applies the local RMS endpoint detector. */
export class VoiceActivityMonitor {
  private readonly detector: VoiceActivityDetector;
  private readonly source: AudioFrameSource;
  private readonly callbacks: VoiceActivityMonitorCallbacks;
  private running = false;
  private currentSampleRate: number | null = null;

  constructor(
    source: AudioFrameSource,
    callbacks: VoiceActivityMonitorCallbacks = {},
    options: VoiceActivityDetectorOptions = {},
  ) {
    this.source = source;
    this.callbacks = callbacks;
    this.detector = new VoiceActivityDetector(options);
  }

  get isRunning(): boolean {
    return this.running;
  }

  get sampleRate(): number | null {
    return this.running ? (this.currentSampleRate ?? this.source.sampleRate) : null;
  }

  reset(options: { recalibrate?: boolean } = {}): void {
    this.detector.reset(options);
  }

  setSpeechEvidenceEndpointing(enabled: boolean): void {
    this.detector.setSpeechEvidenceEndpointing(enabled);
  }

  async start(): Promise<void> {
    if (this.running) return;
    try {
      await this.source.start({
        onFrame: (frame) => {
          this.currentSampleRate = frame.sampleRate;
          this.processFrame(frame.samples, frame.timestampMs, frame.sampleRate);
        },
        onError: (error) => {
          this.callbacks.onError?.(error);
          void this.stop();
        },
      });
      this.running = true;
      this.currentSampleRate = this.source.sampleRate;
    } catch (error) {
      await this.stop();
      this.callbacks.onError?.(error);
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    await this.source.stop();
    this.currentSampleRate = null;
    this.detector.reset();
  }

  private processFrame(samples: Float32Array, timestampMs: number, sampleRate: number): void {
    const result = this.detector.processFrame(samples, timestampMs);
    const speechEvidenceActive = this.callbacks.onAudioFrame?.(samples, sampleRate, result, timestampMs);
    if (typeof speechEvidenceActive === "boolean") {
      this.detector.updateSpeechEvidence(speechEvidenceActive, timestampMs);
    }
    if (result.speechStarted) this.callbacks.onSpeechStart?.();
    if (result.speechEnded) this.callbacks.onSpeechEnd?.(result);
    this.callbacks.onFrame?.(result);
  }
}
