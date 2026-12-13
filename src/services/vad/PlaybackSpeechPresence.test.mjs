import assert from "node:assert/strict";
import test from "node:test";
import { PlaybackSpeechBuffer } from "./PlaybackSpeechPresence.ts";

const frame = (value) => new Float32Array(160).fill(value);

const result = (overrides = {}) => ({
  phase: "silence",
  rms: 0,
  noiseFloor: 0,
  startThreshold: 0,
  endThreshold: 0,
  speechStarted: false,
  speechEnded: false,
  accepted: false,
  speechDurationMs: 0,
  ...overrides,
});

test("playback speech buffer keeps monotonic start time from the first pre-roll frame", () => {
  const buffer = new PlaybackSpeechBuffer(2, 1000);
  buffer.pushFrame(frame(0.001), result(), 16000, 0, 5000, 10);
  buffer.pushFrame(frame(0.001), result(), 16000, 160, 5010, 20);

  buffer.pushFrame(
    frame(0.1),
    result({ phase: "speech", speechStarted: true }),
    16000,
    320,
    5020,
    30,
  );
  buffer.pushFrame(
    frame(0.1),
    result({ phase: "speech" }),
    16000,
    480,
    5030,
    40,
  );
  const ended = buffer.pushFrame(
    frame(0.001),
    result({ speechEnded: true, accepted: true, speechDurationMs: 20 }),
    16000,
    640,
    5040,
    50,
  );

  assert.ok(ended.segment);
  assert.equal(ended.segment.startedAtMonotonic, 10);
  assert.equal(ended.segment.segmentStartedAt, 5020);
  assert.equal(ended.segment.durationMs, 20);
  assert.equal(ended.segment.frames.length, 5);
});
