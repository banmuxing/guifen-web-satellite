/**
 * Platform-neutral encoded audio payload shared by terminal, interaction and
 * service contracts. Browser Blob/File objects are converted only at platform
 * or transport boundaries and never leak into these contracts.
 */
export interface AudioPayload {
  /** Encoded audio bytes. The buffer is owned by this payload. */
  readonly bytes: ArrayBuffer;
  /** MIME type describing the encoded bytes, e.g. audio/wav or audio/webm. */
  readonly mimeType: string;
  readonly durationMs?: number;
  readonly sampleRate?: number;
  readonly channels?: number;
}
