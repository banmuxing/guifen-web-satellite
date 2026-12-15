import assert from "node:assert/strict";
import test from "node:test";
import { SpeechTurnPipeline } from "./SpeechTurnPipeline.ts";

class FakeScheduler {
  time = 0;
  nextHandle = 1;
  jobs = new Map();

  now = () => this.time;
  schedule = (callback, delayMs) => {
    const handle = this.nextHandle++;
    this.jobs.set(handle, { at: this.time + delayMs, callback });
    return handle;
  };
  cancel = (handle) => this.jobs.delete(handle);
  advance = (milliseconds) => {
    const target = this.time + milliseconds;
    while (true) {
      const due = [...this.jobs.entries()]
        .filter(([, job]) => job.at <= target)
        .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!due) break;
      const [handle, job] = due;
      this.jobs.delete(handle);
      this.time = job.at;
      job.callback();
    }
    this.time = target;
  };
}

function captured(segmentId, sequence, startedAt) {
  return {
    metadata: {
      segmentId,
      captureSessionId: "capture-1",
      sequence,
      startedAtMonotonic: startedAt,
      endedAtMonotonic: startedAt + 10,
      capturedAtWallClock: 1_800_000_000_000 + startedAt,
      speechPresenceConfirmed: true,
      durationMs: 10,
    },
    audio: {
      bytes: new ArrayBuffer(512),
      mimeType: "audio/wav",
      durationMs: 10,
      sampleRate: 16000,
      channels: 1,
    },
    segmentStartedAtWallClock: 1_800_000_000_000 + startedAt,
    segmentAudioStartSample: startedAt * 16,
  };
}

test("a recognition timeout aborts a hung segment and allows the next captured segment to run", async () => {
  const timer = new FakeScheduler();
  const never = new Promise(() => {});
  const turns = [];
  const started = [];
  let firstSignal = null;
  const pipeline = new SpeechTurnPipeline({
    settlingMs: 0,
    recognitionTimeoutMs: 100,
    maxPendingSegments: 4,
    scheduler: timer,
    processCaptured: async (segment, signal) => {
      started.push(segment.metadata.segmentId);
      if (segment.metadata.segmentId === "segment-1") {
        assert.equal(signal instanceof AbortSignal, true);
        firstSignal = signal;
        return never;
      }
      return { status: "recognized", text: "第二段恢复成功" };
    },
    onTurn: (turn) => turns.push(turn),
  });

  pipeline.registerCaptured(captured("segment-1", 0, 0));
  pipeline.registerCaptured(captured("segment-2", 1, 20));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started, ["segment-1"]);

  timer.advance(100);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  timer.advance(100);

  assert.deepEqual(started, ["segment-1", "segment-2"]);
  assert.equal(firstSignal?.aborted, true);
  assert.equal(turns.some((turn) => turn.state === "incomplete" && turn.failures[0]?.code === "asr.recognition-timeout"), true);
  assert.equal(turns.some((turn) => turn.state === "finalized" && turn.text === "第二段恢复成功"), true);
  assert.equal(pipeline.pendingSegmentCount, 0);
  assert.equal(pipeline.isBusy, false);
  pipeline.dispose();
});

test("queue overflow marks the whole user turn incomplete instead of sending a partial transcript", async () => {
  const timer = new FakeScheduler();
  const never = new Promise(() => {});
  const turns = [];
  let firstSignal = null;
  const pipeline = new SpeechTurnPipeline({
    settlingMs: 50,
    recognitionTimeoutMs: 100,
    maxPendingSegments: 1,
    scheduler: timer,
    processCaptured: async (_segment, signal) => {
      firstSignal = signal ?? null;
      return never;
    },
    onTurn: (turn) => turns.push(turn),
  });

  pipeline.registerCaptured(captured("segment-1", 0, 0));
  assert.throws(
    () => pipeline.registerCaptured(captured("segment-2", 1, 20)),
    /容量上限/,
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pipeline.pendingSegmentCount, 1);

  timer.advance(100);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(firstSignal?.aborted, true);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].state, "incomplete");
  assert.deepEqual(turns[0].segmentIds, ["segment-1", "segment-2"]);
  assert.equal(turns[0].failures.some((failure) => failure.code === "speech.segment-queue-full"), true);
  assert.equal(turns[0].failures.some((failure) => failure.code === "asr.recognition-timeout"), true);
  assert.equal(pipeline.pendingSegmentCount, 0);
  assert.equal(pipeline.isBusy, false);
  pipeline.dispose();
});

