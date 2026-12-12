import assert from "node:assert/strict";
import test from "node:test";

import { LocalSpeechPresenceGate } from "./LocalSpeechPresenceGate.ts";
import { SherpaSpeechPresenceDetector } from "./SherpaSpeechPresenceDetector.ts";
import { resolvePlaybackSpeechPresence } from "./ContinuousListeningService.ts";

function createRuntime() {
  let detected = false;
  const frames = [];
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
  const detector = new SherpaSpeechPresenceDetector({ runtimeFactory: async () => runtime });
  const gate = new LocalSpeechPresenceGate({ detector });
  await gate.load();

  gate.processFrame(new Float32Array(2048).fill(0.01), 48000, true);
  assert.equal(gate.consumeSegment(), false);
  assert.equal(runtime.frames.length, 1);
});

test("accepts a candidate segment only when the local model detects speech", async () => {
  const runtime = createRuntime();
  const detector = new SherpaSpeechPresenceDetector({ runtimeFactory: async () => runtime });
  const gate = new LocalSpeechPresenceGate({ detector });
  await gate.load();

  gate.processFrame(new Float32Array(2048).fill(0.1), 48000, true);
  assert.equal(gate.consumeSegment(), true);
});

test("resets the decision for every new RMS segment", async () => {
  const runtime = createRuntime();
  const detector = new SherpaSpeechPresenceDetector({ runtimeFactory: async () => runtime });
  const gate = new LocalSpeechPresenceGate({ detector });
  await gate.load();

  gate.processFrame(new Float32Array(2048).fill(0.1), 48000, true);
  assert.equal(gate.consumeSegment(), true);

  gate.processFrame(new Float32Array(2048).fill(0.01), 48000, true);
  assert.equal(gate.consumeSegment(), false);
});


test("playback observation reports only completed, accepted local speech candidates", () => {
  let consumed = 0;
  const gate = {
    consumeSegment() {
      consumed += 1;
      return true;
    },
  };
  const incomplete = resolvePlaybackSpeechPresence({
    phase: "speech", rms: 0.1, noiseFloor: 0.01, startThreshold: 0.02,
    endThreshold: 0.01, speechStarted: false, speechEnded: false,
    accepted: false, speechDurationMs: 500,
  }, gate);
  assert.equal(incomplete, null);
  assert.equal(consumed, 0);

  const completed = resolvePlaybackSpeechPresence({
    phase: "silence", rms: 0.001, noiseFloor: 0.01, startThreshold: 0.02,
    endThreshold: 0.01, speechStarted: false, speechEnded: true,
    accepted: true, speechDurationMs: 640,
  }, gate);
  assert.deepEqual(completed, {
    candidateAccepted: true,
    speechDetected: true,
    durationMs: 640,
  });
  assert.equal(consumed, 1);
});

test("playback observation never confirms short candidates or candidates rejected by Sherpa", () => {
  const rejectedBySherpa = resolvePlaybackSpeechPresence({
    phase: "silence", rms: 0.001, noiseFloor: 0.01, startThreshold: 0.02,
    endThreshold: 0.01, speechStarted: false, speechEnded: true,
    accepted: true, speechDurationMs: 500,
  }, { consumeSegment: () => false });
  assert.deepEqual(rejectedBySherpa, {
    candidateAccepted: true,
    speechDetected: false,
    durationMs: 500,
  });

  const tooShort = resolvePlaybackSpeechPresence({
    phase: "silence", rms: 0.001, noiseFloor: 0.01, startThreshold: 0.02,
    endThreshold: 0.01, speechStarted: false, speechEnded: true,
    accepted: false, speechDurationMs: 120,
  }, { consumeSegment: () => true });
  assert.deepEqual(tooShort, {
    candidateAccepted: false,
    speechDetected: false,
    durationMs: 120,
  });
});
