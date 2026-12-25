import assert from "node:assert/strict";
import test from "node:test";
import { BrowserWavASRProvider } from "./BrowserWavASRProvider.ts";

test("converts browser WebM audio to mono PCM16 WAV before SenseVoice upload", async () => {
  let capturedRequest;
  let decodeCalls = 0;
  const delegate = {
    id: "sensevoice-small",
    name: "SenseVoice Small",
    transcribe: async request => {
      capturedRequest = request;
      return { text: "你好，桂芬儿。", provider: "sensevoice-small" };
    },
  };
  const decoded = {
    sampleRate: 16000,
    length: 2,
    numberOfChannels: 2,
    getChannelData: channel => channel === 0
      ? new Float32Array([-0.5, 0.5])
      : new Float32Array([0.5, -0.5]),
  };
  const provider = new BrowserWavASRProvider(delegate, async () => {
    decodeCalls += 1;
    return decoded;
  });

  const result = await provider.transcribe({
    audio: { bytes: new ArrayBuffer(8), mimeType: "audio/webm;codecs=opus", durationMs: 500 },
    language: "auto",
  });

  assert.equal(decodeCalls, 1);
  assert.equal(capturedRequest.audio.mimeType, "audio/wav");
  assert.equal(capturedRequest.audio.sampleRate, 16000);
  assert.equal(capturedRequest.audio.channels, 1);
  assert.equal(capturedRequest.audio.durationMs, 500);
  const wav = new DataView(capturedRequest.audio.bytes);
  assert.equal(wav.getUint32(0, false), 0x52494646);
  assert.equal(wav.getUint32(8, false), 0x57415645);
  assert.equal(wav.getUint16(20, true), 1);
  assert.equal(wav.getUint16(22, true), 1);
  assert.equal(wav.getUint32(24, true), 16000);
  assert.equal(wav.getUint16(34, true), 16);
  assert.equal(result.text, "你好，桂芬儿。");
});

test("passes WAV/MP3/FLAC directly without a decode/re-encode cycle", async () => {
  let decodeCalls = 0;
  let capturedMimeType = "";
  const delegate = {
    id: "sensevoice-small",
    name: "SenseVoice Small",
    transcribe: async request => {
      capturedMimeType = request.audio.mimeType;
      return { text: "ok", provider: "sensevoice-small" };
    },
  };
  const provider = new BrowserWavASRProvider(delegate, async () => {
    decodeCalls += 1;
    throw new Error("decoder must not be called");
  });

  await provider.transcribe({ audio: { bytes: new ArrayBuffer(4), mimeType: "audio/mpeg" } });
  assert.equal(decodeCalls, 0);
  assert.equal(capturedMimeType, "audio/mpeg");
});

test("does not start conversion when the request is already aborted", async () => {
  let decodeCalls = 0;
  const delegate = { id: "sensevoice-small", name: "SenseVoice", transcribe: async () => ({ text: "", provider: "sensevoice-small" }) };
  const provider = new BrowserWavASRProvider(delegate, async () => {
    decodeCalls += 1;
    throw new Error("decoder must not be called");
  });
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    provider.transcribe({ audio: { bytes: new ArrayBuffer(4), mimeType: "audio/webm" }, signal: controller.signal }),
    error => error instanceof Error && error.name === "AbortError",
  );
  assert.equal(decodeCalls, 0);
});
