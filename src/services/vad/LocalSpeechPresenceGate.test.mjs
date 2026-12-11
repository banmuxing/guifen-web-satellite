import assert from "node:assert/strict";
import test from "node:test";

import { LocalSpeechPresenceGate } from "./LocalSpeechPresenceGate.ts";
import { SherpaSpeechPresenceDetector, type SpeechPresenceRuntime } from "./SherpaSpeechPresenceDetector.ts";

function createRuntime(): SpeechPresenceRuntime & { frames: Float32Array[] } {
  let detected = false;
  const frames: Float32Array[] = [];
  return {
    frames,
    acceptWaveform(samples) {
      frames.push(new Float32Array(samples));
      // Deterministic fake: positive PCM represents a speech-positive model window.
      detected = samples.some((sample) => sample > 0.05);
    },
    isDetected: () => detected,
    reset() {
      detected = false;
      frames.length = 0;
    },
    free() {
      detected = false;
    },
  };
}

test("keeps non-speech candidate segments out of the accepted path", async () => {
  const runtime = createRuntime();
  const detector = new SherpaSpeechPresenceDetector({
    runtimeFactory: async () => runtime,
  });
  const gate = new LocalSpeechPresenceGate({ detector });
  await gate.load();

  gate.processFrame(new Float32Array(2048).fill(0.01), 48000, true);
  assert.equal(gate.consumeSegment(), false);
  assert.equal(runtime.frames.length, 2);
});

test("accepts a candidate segment only when the local model detects speech", async () => {
  const runtime = createRuntime();
  const detector = new SherpaSpeechPresenceDetector({
    runtimeFactory: async () => runtime,
  });
  const gate = new LocalSpeechPresenceGate({ detector });
  await gate.load();

  gate.processFrame(new Float32Array(2048).fill(0.1), 48000, true);
  assert.equal(gate.consumeSegment(), true);
});

test("resets the decision for every new RMS segment", async () => {
  const runtime = createRuntime();
  const detector = new SherpaSpeechPresenceDetector({
    runtimeFactory: async () => runtime,
  });
  const gate = new LocalSpeechPresenceGate({ detector });
  await gate.load();

  gate.processFrame(new Float32Array(2048).fill(0.1), 48000, true);
  assert.equal(gate.consumeSegment(), true);

  gate.processFrame(new Float32Array(2048).fill(0.01), 48000, true);
  assert.equal(gate.consumeSegment(), false);
});
