import assert from "node:assert/strict";
import test from "node:test";

import { encodeMonoPcm16Wav, trimMonoPcm16Wav } from "./encodePcmWav.ts";

test("encodes mono PCM as a valid 16-bit WAV header", async () => {
  const audio = encodeMonoPcm16Wav(
    [new Float32Array([0, 0.5, -0.5, 1, -1])],
    16000,
  );
  const bytes = await audio.arrayBuffer();
  const view = new DataView(bytes);

  assert.equal(audio.type, "audio/wav");
  assert.equal(bytes.byteLength, 54);
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 10);
  assert.equal(view.getInt16(44, true), 0);
  assert.equal(view.getInt16(46, true), 16384);
  assert.equal(view.getInt16(48, true), -16384);
  assert.equal(view.getInt16(50, true), 32767);
  assert.equal(view.getInt16(52, true), -32768);
});

test("joins multiple PCM frames without gaps", async () => {
  const audio = encodeMonoPcm16Wav([
    new Float32Array([0.25, 0.5]),
    new Float32Array([-0.25, -0.5]),
  ], 48000);

  const view = new DataView(await audio.arrayBuffer());
  assert.equal(view.getUint32(24, true), 48000);
  assert.equal(view.getUint32(40, true), 8);
  assert.equal(view.getInt16(44, true), 8192);
  assert.equal(view.getInt16(46, true), 16384);
  assert.equal(view.getInt16(48, true), -8192);
  assert.equal(view.getInt16(50, true), -16384);
});

test("rejects empty frames and invalid sample rates", () => {
  assert.throws(() => encodeMonoPcm16Wav([], 16000), /至少一个/);
  assert.throws(
    () => encodeMonoPcm16Wav([new Float32Array([0])], 0),
    /sampleRate/,
  );
});


test("trims the wake phrase locally and keeps command samples", async () => {
  const audio = encodeMonoPcm16Wav([new Float32Array(16000).fill(0.2)], 16000);
  const trimmed = await trimMonoPcm16Wav(audio, 500, 250);
  assert.ok(trimmed);
  const bytes = await trimmed.arrayBuffer();
  const view = new DataView(bytes);
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint32(40, true), 16000);
  assert.equal(bytes.byteLength, 44 + 16000);
});

test("does not send a wake-only segment to ASR", async () => {
  const audio = encodeMonoPcm16Wav([new Float32Array(16000).fill(0.2)], 16000);
  assert.equal(await trimMonoPcm16Wav(audio, 850, 300), null);
});

test("rejects invalid wake phrase trim offsets", async () => {
  const audio = encodeMonoPcm16Wav([new Float32Array(16000).fill(0.2)], 16000);
  await assert.rejects(() => trimMonoPcm16Wav(audio, -1), /非负有限数值/);
  await assert.rejects(() => trimMonoPcm16Wav(audio, Number.NaN), /非负有限数值/);
});
