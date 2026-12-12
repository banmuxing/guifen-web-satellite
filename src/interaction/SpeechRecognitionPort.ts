/** Speech recognition contracts owned by the interaction layer. */

export interface SpeechRecognitionRequest {
  audio: Blob;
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
  recognize(audio: Blob, durationMs?: number): Promise<SpeechRecognitionResult | null>;
}
