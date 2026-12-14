/** Speech recognition contracts owned by the interaction layer. */
import type { AudioPayload } from "../core/AudioPayload.ts";

export interface SpeechRecognitionRequest {
  audio: AudioPayload;
  language?: string;
  signal?: AbortSignal;
}

export interface SpeechRecognitionResult {
  text: string;
  language?: string;
  duration?: number;
  provider: string;
}

/** Concrete ASR services are injected through this port. */
export interface ASRTranscriptionPort {
  transcribe(request: SpeechRecognitionRequest): Promise<SpeechRecognitionResult>;
}

/** Contract consumed by wake-session coordination after recognition completes. */
export interface SpeechRecognitionPort {
  recognize(audio: AudioPayload, durationMs?: number, signal?: AbortSignal): Promise<SpeechRecognitionResult | null>;
}
