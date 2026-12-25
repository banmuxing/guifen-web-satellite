import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_VOICE_CAPABILITY_SETTINGS, sanitizeVoiceCapabilitySettings, sanitizeVoiceEndpoint } from "./VoiceCapabilitySettings.ts";

test("keeps the existing terminal providers as the safe default", () => {
  assert.deepEqual(sanitizeVoiceCapabilitySettings(null), DEFAULT_VOICE_CAPABILITY_SETTINGS);
});

test("accepts credential-free HTTP endpoints and same-origin paths", () => {
  assert.equal(sanitizeVoiceEndpoint("/core/voice/asr/v1/audio/transcriptions", "/fallback"), "/core/voice/asr/v1/audio/transcriptions");
  assert.equal(sanitizeVoiceEndpoint("https://voice.example.test/v1/audio/speech", "/fallback"), "https://voice.example.test/v1/audio/speech");
});

test("migrates previously saved local voice proxy paths to authenticated Core routes", () => {
  const settings = sanitizeVoiceCapabilitySettings({
    asr: { provider: "sensevoice", endpoint: "/sensevoice/v1/audio/transcriptions" },
    tts: { provider: "openai-compatible", endpoint: "/edge-tts/v1/audio/speech" },
  });
  assert.equal(settings.asr.endpoint, "/core/voice/sensevoice/v1/audio/transcriptions");
  assert.equal(settings.tts.endpoint, "/core/voice/edge-tts/v1/audio/speech");
});

test("rejects credential-bearing, query-bearing and traversal endpoints", () => {
  assert.equal(sanitizeVoiceEndpoint("https://user:secret@voice.example.test/asr", "/fallback"), "/fallback");
  assert.equal(sanitizeVoiceEndpoint("https://voice.example.test/asr?token=secret", "/fallback"), "/fallback");
  assert.equal(sanitizeVoiceEndpoint("//voice.example.test/asr", "/fallback"), "/fallback");
  assert.equal(sanitizeVoiceEndpoint("/asr/../admin", "/fallback"), "/fallback");
});

test("normalizes invalid values and bounds tunable parameters", () => {
  const settings = sanitizeVoiceCapabilitySettings({
    asr: { provider: "unknown", endpoint: "javascript:alert(1)", language: "中文" },
    tts: { provider: "unknown", speed: 99 },
    vad: { rms: { silenceDurationMs: 1, minimumSpeechRms: 2 }, silero: { threshold: 0, minSilenceDuration: 99 } },
  });
  assert.equal(settings.asr.provider, "faster-whisper");
  assert.equal(settings.asr.endpoint, DEFAULT_VOICE_CAPABILITY_SETTINGS.asr.endpoint);
  assert.equal(settings.asr.language, "zh");
  assert.equal(settings.tts.speed, 2);
  assert.equal(settings.tts.responseFormat, "mp3");
  assert.equal(sanitizeVoiceCapabilitySettings({ tts: { responseFormat: "wav" } }).tts.responseFormat, "wav");
  assert.equal(settings.vad.rms.silenceDurationMs, 100);
  assert.equal(settings.vad.rms.minimumSpeechRms, 0.1);
  assert.equal(settings.vad.silero.threshold, 0.1);
  assert.equal(settings.vad.silero.minSilenceDuration, 3);
});
