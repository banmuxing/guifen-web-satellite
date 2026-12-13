import assert from "node:assert/strict";
import test from "node:test";
import { SpeechTurnPipeline } from "./SpeechTurnPipeline.ts";

class FakeClock {
  nowValue = 0;
  nextId = 1;
  tasks = new Map();

  now = () => this.nowValue;

  schedule = (callback, delayMs) => {
    const id = this.nextId++;
    this.tasks.set(id, { callback, dueAt: this.nowValue + delayMs });
    return id;
  };

  cancel = (id) => this.tasks.delete(id);

  advanceBy(ms) {
    this.nowValue += ms;
    let ran = true;
    while (ran) {
      ran = false;
      const due = [...this.tasks.entries()]
        .filter(([, task]) => task.dueAt <= this.nowValue)
        .sort((a, b) => a[1].dueAt - b[1].dueAt);
      if (due.length) {
        const [id, task] = due[0];
        this.tasks.delete(id);
        task.callback();
        ran = true;
      }
    }
  }
}

const metadata = (sequence, overrides = {}) => ({
  segmentId: `capture-A:${sequence}`,
  captureSessionId: "capture-A",
  sequence,
  startedAtMonotonic: sequence * 100,
  endedAtMonotonic: sequence * 100 + 50,
  capturedAtWallClock: 1000 + sequence * 100,
  speechPresenceConfirmed: true,
  durationMs: 50,
  ...overrides,
});

const captured = (sequence) => ({
  metadata: metadata(sequence),
  audio: { bytes: new Uint8Array([sequence + 1]).buffer, mimeType: "audio/wav" },
  segmentStartedAtWallClock: 1000 + sequence * 100,
  segmentAudioStartSample: sequence * 800,
});

const tick = async () => {
  await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
};

test("pipeline registers capture synchronously and finalizes one turn in capture order", async () => {
  const clock = new FakeClock();
  const processingOrder = [];
  const turns = [];
  const pipeline = new SpeechTurnPipeline({
    settlingMs: 100,
    recognitionTimeoutMs: 1000,
    maxPendingSegments: 4,
    scheduler: clock,
    async processCaptured(segment) {
      processingOrder.push(segment.metadata.sequence);
      return { status: "recognized", text: segment.metadata.sequence === 0 ? "第一段" : "第二段" };
    },
    onTurn: (turn) => turns.push(turn),
  });

  pipeline.registerCaptured(captured(0));
  pipeline.registerCaptured(captured(1));
  assert.equal(pipeline.pendingSegmentCount, 2);
  assert.deepEqual(processingOrder, []);

  await tick();
  assert.deepEqual(processingOrder, [0, 1]);
  assert.equal(turns.length, 0);

  clock.advanceBy(250);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].state, "finalized");
  assert.equal(turns[0].text, "第一段 第二段");
  assert.deepEqual(turns[0].segmentIds, ["capture-A:0", "capture-A:1"]);
  pipeline.dispose();
});

test("pipeline keeps KWS/ASR processing serialized when the first segment is slow", async () => {
  const clock = new FakeClock();
  const started = [];
  const turns = [];
  let releaseFirst;
  const pipeline = new SpeechTurnPipeline({
    settlingMs: 0,
    recognitionTimeoutMs: 1000,
    maxPendingSegments: 4,
    scheduler: clock,
    processCaptured(segment) {
      started.push(segment.metadata.sequence);
      if (segment.metadata.sequence === 0) {
        return new Promise((resolve) => { releaseFirst = () => resolve({ status: "recognized", text: "先说" }); });
      }
      return Promise.resolve({ status: "recognized", text: "后说" });
    },
    onTurn: (turn) => turns.push(turn),
  });

  pipeline.registerCaptured(captured(0));
  pipeline.registerCaptured(captured(1));
  await tick();
  assert.deepEqual(started, [0]);

  releaseFirst();
  await tick();
  assert.deepEqual(started, [0, 1]);

  clock.advanceBy(100);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].text, "先说 后说");
  pipeline.dispose();
});

test("incomplete turns are emitted explicitly and remain distinguishable from finalized turns", async () => {
  const clock = new FakeClock();
  const turns = [];
  const pipeline = new SpeechTurnPipeline({
    settlingMs: 0,
    recognitionTimeoutMs: 50,
    maxPendingSegments: 2,
    scheduler: clock,
    async processCaptured() {
      return { status: "failed", error: { code: "asr.offline", message: "ASR 不可用" } };
    },
    onTurn: (turn) => turns.push(turn),
  });

  pipeline.registerCaptured(captured(0));
  await tick();
  clock.advanceBy(1);

  assert.equal(turns.length, 1);
  assert.equal(turns[0].state, "incomplete");
  assert.equal(turns[0].text, "");
  assert.equal(turns[0].failures[0].code, "asr.offline");
  pipeline.dispose();
});

test("a new capture session seals the previous session without mixing its turn", async () => {
  const clock = new FakeClock();
  const turns = [];
  const pipeline = new SpeechTurnPipeline({
    settlingMs: 500,
    recognitionTimeoutMs: 1000,
    maxPendingSegments: 4,
    scheduler: clock,
    async processCaptured(segment) {
      return { status: "recognized", text: `会话${segment.metadata.captureSessionId}` };
    },
    onTurn: (turn) => turns.push(turn),
  });

  pipeline.registerCaptured(captured(0));
  await tick();
  pipeline.registerCaptured({
    ...captured(0),
    metadata: metadata(0, {
      segmentId: "capture-B:0",
      captureSessionId: "capture-B",
      startedAtMonotonic: 10,
      endedAtMonotonic: 20,
    }),
  });
  await tick();

  assert.equal(turns.length, 1);
  assert.equal(turns[0].captureSessionId, "capture-A");
  assert.equal(turns[0].text, "会话capture-A");
  pipeline.dispose();
});

test("queue backpressure does not silently create a turn with dropped audio", async () => {
  const clock = new FakeClock();
  const faults = [];
  let release;
  const pipeline = new SpeechTurnPipeline({
    settlingMs: 100,
    recognitionTimeoutMs: 1000,
    maxPendingSegments: 1,
    scheduler: clock,
    processCaptured() {
      return new Promise((resolve) => { release = resolve; });
    },
    onTurn() {},
    onFault: (fault) => faults.push(fault),
  });

  pipeline.registerCaptured(captured(0));
  assert.throws(() => pipeline.registerCaptured(captured(1)), /容量上限/);
  assert.equal(pipeline.pendingSegmentCount, 1);
  assert.equal(faults.length, 1);
  release({ status: "recognized", text: "保留" });
  await tick();
  pipeline.dispose();
});
