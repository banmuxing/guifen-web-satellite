import assert from "node:assert/strict";
import test from "node:test";
import { OrderedSpeechSegmentScheduler } from "./OrderedSpeechSegmentScheduler.ts";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function captured(segmentId, sequence, captureSessionId = "capture-1") {
  const startedAtMonotonic = sequence * 100;
  return {
    metadata: {
      segmentId,
      captureSessionId,
      sequence,
      startedAtMonotonic,
      endedAtMonotonic: startedAtMonotonic + 80,
      capturedAtWallClock: 1_800_000_000_000 + startedAtMonotonic,
      speechPresenceConfirmed: true,
      durationMs: 80,
    },
    audio: {
      bytes: new ArrayBuffer(512),
      mimeType: "audio/wav",
      durationMs: 80,
      sampleRate: 16000,
      channels: 1,
    },
  };
}

function createHarness({ maxPendingSegments = 8, processCaptured, onRecognitionCompleted, onSegmentRejected } = {}) {
  const registered = [];
  const completed = [];
  const faults = [];
  const scheduler = new OrderedSpeechSegmentScheduler({
    maxPendingSegments,
    onSegmentRegistered: (metadata) => registered.push(metadata.segmentId),
    onSegmentRejected,
    processCaptured: processCaptured ?? (async (segment) => ({
      status: "recognized",
      text: segment.metadata.segmentId,
      provider: "test",
    })),
    onRecognitionCompleted: (segmentId, result) => {
      completed.push({ segmentId, result });
      onRecognitionCompleted?.(segmentId, result);
    },
    onFault: (fault) => faults.push(fault),
  });
  return { scheduler, registered, completed, faults };
}

test("registers capture metadata synchronously before asynchronous processing", async () => {
  const started = [];
  const firstStarted = deferred();
  const { scheduler, registered } = createHarness({
    processCaptured: async (segment) => {
      started.push(segment.metadata.segmentId);
      firstStarted.resolve();
      return { status: "empty" };
    },
  });

  scheduler.registerCaptured(captured("segment-1", 1));
  assert.deepEqual(registered, ["segment-1"]);
  assert.deepEqual(started, []);
  await firstStarted.promise;
  assert.deepEqual(started, ["segment-1"]);
  scheduler.dispose();
});

test("serializes the complete asynchronous pipeline in capture order", async () => {
  const firstGate = deferred();
  const firstStarted = deferred();
  const secondStarted = deferred();
  const completedBoth = deferred();
  const started = [];
  const { scheduler, completed } = createHarness({
    processCaptured: async (segment) => {
      started.push(segment.metadata.segmentId);
      if (segment.metadata.segmentId === "segment-1") {
        firstStarted.resolve();
        await firstGate.promise;
      }
      else secondStarted.resolve();
      return { status: "recognized", text: segment.metadata.segmentId };
    },
    onRecognitionCompleted: () => {
      if (completed.length === 2) completedBoth.resolve();
    },
  });

  scheduler.registerCaptured(captured("segment-1", 1));
  scheduler.registerCaptured(captured("segment-2", 2));
  await firstStarted.promise;
  assert.deepEqual(started, ["segment-1"]);

  firstGate.resolve();
  await secondStarted.promise;
  await completedBoth.promise;
  assert.deepEqual(started, ["segment-1", "segment-2"]);
  assert.deepEqual(completed.map((item) => item.segmentId), ["segment-1", "segment-2"]);
  scheduler.dispose();
});

test("a failed segment becomes an explicit result and does not block later segments", async () => {
  const completedBoth = deferred();
  const { scheduler, completed, faults } = createHarness({
    processCaptured: async (segment) => {
      if (segment.metadata.segmentId === "segment-1") throw new Error("KWS unavailable");
      return { status: "recognized", text: "后续片段" };
    },
    onRecognitionCompleted: () => {
      if (completed.length === 2) completedBoth.resolve();
    },
  });

  scheduler.registerCaptured(captured("segment-1", 1));
  scheduler.registerCaptured(captured("segment-2", 2));
  await completedBoth.promise;

  assert.equal(completed[0].result.status, "failed");
  assert.equal(completed[0].result.error.code, "speech.segment-processing-failed");
  assert.equal(completed[1].result.status, "recognized");
  assert.deepEqual(faults, []);
  scheduler.dispose();
});

test("duplicate registration while pending is idempotent", async () => {
  const gate = deferred();
  const { scheduler, registered, completed } = createHarness({
    processCaptured: async () => {
      await gate.promise;
      return { status: "empty" };
    },
  });
  const segment = captured("segment-1", 1);

  scheduler.registerCaptured(segment);
  scheduler.registerCaptured(segment);
  assert.deepEqual(registered, ["segment-1"]);
  assert.equal(scheduler.pendingSegmentCount, 1);

  gate.resolve();
  while (completed.length === 0) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(completed.length, 1);
  scheduler.dispose();
});

test("conflicting duplicate IDs and non-increasing capture sequences are rejected", () => {
  const { scheduler } = createHarness();
  const first = captured("segment-1", 1);
  scheduler.registerCaptured(first);

  assert.throws(
    () => scheduler.registerCaptured({
      ...first,
      metadata: { ...first.metadata, endedAtMonotonic: 999 },
    }),
    /ID 冲突/,
  );
  assert.throws(
    () => scheduler.registerCaptured(captured("segment-2", 1)),
    /序号必须严格递增/,
  );
  scheduler.dispose();
});

test("different capture sessions maintain independent sequence counters", async () => {
  const completedBoth = deferred();
  const { scheduler, completed } = createHarness({
    processCaptured: async (segment) => ({ status: "empty", provider: segment.metadata.captureSessionId }),
    onRecognitionCompleted: () => {
      if (completed.length === 2) completedBoth.resolve();
    },
  });

  scheduler.registerCaptured(captured("segment-a", 1, "capture-a"));
  scheduler.registerCaptured(captured("segment-b", 1, "capture-b"));
  await completedBoth.promise;
  assert.equal(completed.length, 2);
  scheduler.dispose();
});

test("capacity limit rejects new segments without silently dropping them", () => {
  const gate = deferred();
  const { scheduler, registered, faults } = createHarness({
    maxPendingSegments: 1,
    processCaptured: async () => {
      await gate.promise;
      return { status: "empty" };
    },
  });

  scheduler.registerCaptured(captured("segment-1", 1));
  assert.throws(
    () => scheduler.registerCaptured(captured("segment-2", 2)),
    /容量上限/,
  );
  assert.deepEqual(registered, ["segment-1"]);
  assert.equal(faults[0].code, "speech.segment-queue-full");
  gate.resolve();
  scheduler.dispose();
});

test("manual completion is joined by segment ID and duplicate completion is ignored", async () => {
  const gate = deferred();
  const { scheduler, completed } = createHarness({
    processCaptured: async () => {
      await gate.promise;
      return { status: "recognized", text: "late" };
    },
  });
  scheduler.registerCaptured(captured("segment-1", 1));
  scheduler.completeRecognition("segment-1", { status: "recognized", text: "manual" });
  scheduler.completeRecognition("segment-1", { status: "recognized", text: "duplicate" });
  assert.equal(completed.length, 1);
  assert.equal(completed[0].result.text, "manual");
  gate.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(completed.length, 1);
  scheduler.dispose();
});

test("dispose releases queued audio references and suppresses queued work", async () => {
  const firstGate = deferred();
  const firstStarted = deferred();
  const started = [];
  const completed = [];
  const scheduler = new OrderedSpeechSegmentScheduler({
    maxPendingSegments: 4,
    onSegmentRegistered: () => undefined,
    processCaptured: async (segment) => {
      started.push(segment.metadata.segmentId);
      if (segment.metadata.segmentId === "segment-1") {
        firstStarted.resolve();
        await firstGate.promise;
      }
      return { status: "empty" };
    },
    onRecognitionCompleted: (segmentId, result) => completed.push({ segmentId, result }),
  });

  scheduler.registerCaptured(captured("segment-1", 1));
  scheduler.registerCaptured(captured("segment-2", 2));
  await firstStarted.promise;
  scheduler.dispose();
  firstGate.resolve();
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(started, ["segment-1"]);
  assert.deepEqual(completed, []);
  assert.equal(scheduler.pendingSegmentCount, 0);
  assert.throws(() => scheduler.registerCaptured(captured("segment-3", 3)), /已销毁/);
});

test("a timed-out segment releases the serial queue even when its provider ignores abort", async () => {
  const never = new Promise(() => {});
  const secondStarted = deferred();
  const completed = [];
  const scheduler = new OrderedSpeechSegmentScheduler({
    maxPendingSegments: 4,
    onSegmentRegistered: () => undefined,
    processCaptured: async (segment, signal) => {
      if (segment.metadata.segmentId === "segment-1") {
        assert.equal(signal instanceof AbortSignal, true);
        return never;
      }
      secondStarted.resolve();
      return { status: "recognized", text: "第二段已恢复" };
    },
    onRecognitionCompleted: (segmentId, result) => completed.push({ segmentId, result }),
  });

  scheduler.registerCaptured(captured("segment-1", 1));
  scheduler.registerCaptured(captured("segment-2", 2));
  await Promise.resolve();
  assert.equal(scheduler.pendingSegmentCount, 2);

  assert.equal(scheduler.cancelSegment("segment-1"), true);
  await secondStarted.promise;
  while (completed.length === 0) await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(completed.map((item) => item.segmentId), ["segment-2"]);
  assert.equal(scheduler.pendingSegmentCount, 0);
  scheduler.dispose();
});

test("closing a capture session rejects late registrations and releases its sequence record", () => {
  const { scheduler } = createHarness();
  scheduler.registerCaptured(captured("segment-1", 1, "capture-old"));
  scheduler.closeCaptureSession("capture-old");
  assert.equal(scheduler.lastSequenceBySession.has("capture-old"), false);
  assert.throws(
    () => scheduler.registerCaptured(captured("segment-2", 2, "capture-old")),
    /会话已关闭/,
  );
  scheduler.dispose();
});


test("queue overflow reports the rejected capture to the turn manager before throwing", () => {
  const rejected = [];
  const { scheduler, registered, faults } = createHarness({
    maxPendingSegments: 1,
    onSegmentRejected: (metadata, failure) => rejected.push({ metadata, failure }),
  });
  scheduler.registerCaptured(captured("segment-1", 1));
  assert.throws(() => scheduler.registerCaptured(captured("segment-2", 2)), /容量上限/);
  assert.deepEqual(registered, ["segment-1"]);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].metadata.segmentId, "segment-2");
  assert.equal(rejected[0].failure.code, "speech.segment-queue-full");
  assert.equal(faults.at(-1).code, "speech.segment-queue-full");
  scheduler.dispose();
});

