/**
 * Per-terminal voice capability settings.
 * Endpoints are configuration only; they do not prove service availability.
 * Secrets must never be stored in this browser-side configuration.
 */
export type AsrProviderKind = "faster-whisper" | "sensevoice" | "openai-compatible";
export type TtsProviderKind = "edge-tts" | "openai-compatible";
export type TtsResponseFormat = "mp3" | "wav";

export interface VoiceCapabilitySettings {
  asr: { provider: AsrProviderKind; endpoint: string; model: string; language: string };
  tts: { provider: TtsProviderKind; endpoint: string; model: string; voice: string; speed: number; responseFormat: TtsResponseFormat };
  vad: {
    rms: { silenceDurationMs: number; minimumSpeechDurationMs: number; minimumSpeechRms: number; noiseMultiplier: number };
    silero: { threshold: number; minSilenceDuration: number; minSpeechDuration: number };
  };
}

export const DEFAULT_VOICE_CAPABILITY_SETTINGS: VoiceCapabilitySettings = {
  asr: { provider: "faster-whisper", endpoint: "/core/voice/asr/v1/audio/transcriptions", model: "", language: "zh" },
  tts: { provider: "edge-tts", endpoint: "/core/voice/edge-tts/v1/audio/speech", model: "tts-1", voice: "zh-CN-XiaoxiaoNeural", speed: 1, responseFormat: "mp3" },
  vad: {
    rms: { silenceDurationMs: 650, minimumSpeechDurationMs: 250, minimumSpeechRms: 0.012, noiseMultiplier: 2.8 },
    silero: { threshold: 0.5, minSilenceDuration: 0.3, minSpeechDuration: 0.15 },
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function sanitizeVoiceEndpoint(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const candidate = value.trim();
  if (!candidate || candidate.length > 2048 || candidate.includes("\\")) return fallback;

  if (candidate.startsWith("/") && !candidate.startsWith("//")) {
    const path = candidate.split(/[?#]/, 1)[0] ?? "";
    if (candidate.includes("?") || candidate.includes("#") ||
        path.split("/").some(segment => segment === "." || segment === "..")) return fallback;
    return candidate;
  }

  try {
    const url = new URL(candidate);
    if ((url.protocol !== "https:" && url.protocol !== "http:") ||
        !url.hostname || url.username || url.password || url.search || url.hash) return fallback;
    return url.toString();
  } catch {
    return fallback;
  }
}

export function sanitizeVoiceCapabilitySettings(value: unknown): VoiceCapabilitySettings {
  const root = isRecord(value) ? value : {};
  const asr = isRecord(root.asr) ? root.asr : {};
  const tts = isRecord(root.tts) ? root.tts : {};
  const vad = isRecord(root.vad) ? root.vad : {};
  const rms = isRecord(vad.rms) ? vad.rms : {};
  const silero = isRecord(vad.silero) ? vad.silero : {};
  const language = typeof asr.language === "string" ? asr.language : "zh";
  const legacyEndpoints: Record<string, string> = {
    "/asr/v1/audio/transcriptions": "/core/voice/asr/v1/audio/transcriptions",
    "/sensevoice/v1/audio/transcriptions": "/core/voice/sensevoice/v1/audio/transcriptions",
    "/edge-tts/v1/audio/speech": "/core/voice/edge-tts/v1/audio/speech",
    "/qwen-tts/v1/audio/speech": "/core/voice/qwen-tts/v1/audio/speech",
  };
  const rawAsrEndpoint = typeof asr.endpoint === "string" ? asr.endpoint : "";
  const rawTtsEndpoint = typeof tts.endpoint === "string" ? tts.endpoint : "";

  return {
    asr: {
      provider: asr.provider === "sensevoice" ? "sensevoice" : asr.provider === "openai-compatible" ? "openai-compatible" : "faster-whisper",
      endpoint: sanitizeVoiceEndpoint(legacyEndpoints[rawAsrEndpoint] ?? rawAsrEndpoint, DEFAULT_VOICE_CAPABILITY_SETTINGS.asr.endpoint),
      model: typeof asr.model === "string" && asr.model.length <= 128 ? asr.model.trim() : "",
      language: language.toLowerCase() === "auto" || /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/.test(language)
        ? language
        : "zh",
    },
    tts: {
      provider: tts.provider === "openai-compatible" ? "openai-compatible" : "edge-tts",
      endpoint: sanitizeVoiceEndpoint(legacyEndpoints[rawTtsEndpoint] ?? rawTtsEndpoint, DEFAULT_VOICE_CAPABILITY_SETTINGS.tts.endpoint),
      model: typeof tts.model === "string" && tts.model.length <= 128 ? tts.model.trim() : DEFAULT_VOICE_CAPABILITY_SETTINGS.tts.model,
      voice: typeof tts.voice === "string" && tts.voice.length <= 128 ? tts.voice.trim() : DEFAULT_VOICE_CAPABILITY_SETTINGS.tts.voice,
      speed: boundedNumber(tts.speed, 1, 0.5, 2),
      responseFormat: tts.responseFormat === "wav" ? "wav" : "mp3",
    },
    vad: {
      rms: {
        silenceDurationMs: boundedNumber(rms.silenceDurationMs, 650, 100, 5000),
        minimumSpeechDurationMs: boundedNumber(rms.minimumSpeechDurationMs, 250, 100, 2000),
        minimumSpeechRms: boundedNumber(rms.minimumSpeechRms, 0.012, 0.001, 0.1),
        noiseMultiplier: boundedNumber(rms.noiseMultiplier, 2.8, 1.1, 10),
      },
      silero: {
        threshold: boundedNumber(silero.threshold, 0.5, 0.1, 0.9),
        minSilenceDuration: boundedNumber(silero.minSilenceDuration, 0.3, 0.1, 3),
        minSpeechDuration: boundedNumber(silero.minSpeechDuration, 0.15, 0.05, 2),
      },
    },
  };
}
