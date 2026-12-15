import assert from "node:assert/strict";
import test from "node:test";
import { DefaultUserTurnManager } from "./UserTurnManager.ts";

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

  cancel = (handle) => {
    this.jobs.delete(handle);
  };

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

function createHarness(overrides = {}) {
  const scheduler = new FakeScheduler();
  const manager = new DefaultUserTurnManager({
    settlingMs: 500,
    recognitionTimeoutMs: 2000,
    maxPendingSegments: 8,
    scheduler,
    ...overrides,
  });
  const turns = [];
  manager.subscribe((turn) => turns.push(turn));
  return { manager, scheduler, turns };
}

function metadata(segmentId, sequence, startedAt, endedAt, captureSessionId = "capture-1") {
  return {
    segmentId,
    captureSessionId,
    sequence,
    startedAtMonotonic: startedAt,
    endedAtMonotonic: endedAt,
    capturedAtWallClock: 1_800_000_000_000 + startedAt,
    speechPresenceConfirmed: true,
    durationMs: endedAt - startedAt,
  };
}

function recognized(meta, text) {
  return {
    metadata: meta,
    recognition: { status: "recognized", text, provider: "test" },
  };
}

test("merges segments inside the quiet window and emits text in capture order", () => {
  const { manager, scheduler, turns } = createHarness();
  const first = metadata("segment-1", 1, 0, 100);
  const second = metadata("segment-2", 2, 250, 350);

  manager.registerSegment(first);
  manager.registerSegment(second);
  manager.completeSegment(recognized(second, "第二段"));
  manager.completeSegment(recognized(first, "第一段"));
  scheduler.advance(850);

  assert.equal(turns.length, 1);
  assert.deepEqual(turns[0].segmentIds, ["segment-1", "segment-2"]);
  assert.equal(turns[0].text, "第一段 第二段");
  assert.equal(turns[0].state, "finalized");
  assert.equal(manager.getSnapshot().state, "idle");
  manager.dispose();
});

test("a segment beginning after the quiet deadline starts a new turn", () => {
  const { manager, scheduler, turns } = createHarness();
  const first = metadata("segment-1", 1, 0, 100);
  manager.registerSegment(first);
  manager.completeSegment(recognized(first, "第一轮"));
  scheduler.advance(600);

  const second = metadata("segment-2", 2, 700, 800);
  manager.registerSegment(second);
  manager.completeSegment(recognized(second, "第二轮"));
  scheduler.advance(700);

  assert.equal(turns.length, 2);
  assert.deepEqual(turns.map((turn) => turn.text), ["第一轮", "第二轮"]);
  manager.dispose();
});

test("ASR completion order does not change the order of segment IDs or text", () => {
  const { manager, scheduler, turns } = createHarness();
  const first = metadata("segment-1", 1, 0, 100);
  const second = metadata("segment-2", 2, 150, 250);
  const third = metadata("segment-3", 3, 300, 400);

  manager.registerSegment(first);
  manager.registerSegment(second);
  manager.registerSegment(third);
  manager.completeSegment(recognized(third, "三"));
  manager.completeSegment(recognized(second, "二"));
  manager.completeSegment(recognized(first, "一"));
  scheduler.advance(900);

  assert.deepEqual(turns[0].segmentIds, ["segment-1", "segment-2", "segment-3"]);
  assert.equal(turns[0].text, "一 二 三");
  manager.dispose();
});

test("a repeated capture registration is idempotent but conflicting metadata is rejected", () => {
  const { manager } = createHarness();
  const first = metadata("segment-1", 1, 0, 100);
  manager.registerSegment(first);
  manager.registerSegment(first);
  assert.throws(
    () => manager.registerSegment({ ...first, endedAtMonotonic: 120 }),
    /ID 冲突/,
  );
  manager.dispose();
});

test("duplicate recognition completion does not duplicate a segment", () => {
  const { manager, scheduler, turns } = createHarness();
  const first = metadata("segment-1", 1, 0, 100);
  manager.registerSegment(first);
  const result = recognized(first, "你好");
  manager.completeSegment(result);
  manager.completeSegment(result);
  scheduler.advance(600);

  assert.equal(turns.length, 1);
  assert.equal(turns[0].text, "你好");
  assert.deepEqual(turns[0].segmentIds, ["segment-1"]);
  manager.dispose();
});

test("non-increasing capture sequence is rejected within one session", () => {
  const { manager } = createHarness();
  manager.registerSegment(metadata("segment-1", 2, 0, 100));
  assert.throws(
    () => manager.registerSegment(metadata("segment-2", 2, 150, 250)),
    /序号必须严格递增/,
  );
  manager.dispose();
});

test("different capture sessions never merge", () => {
  const { manager, scheduler, turns } = createHarness();
  const first = metadata("segment-1", 1, 0, 100, "capture-1");
  const second = metadata("segment-2", 1, 150, 250, "capture-2");
  manager.registerSegment(first);
  manager.registerSegment(second);
  manager.completeSegment(recognized(first, "会话一"));
  manager.completeSegment(recognized(second, "会话二"));
  scheduler.advance(800);

  assert.equal(turns.length, 2);
  assert.notEqual(turns[0].captureSessionId, turns[1].captureSessionId);
  manager.dispose();
});

test("recognition timeout creates an incomplete turn with an explicit failure", () => {
  const { manager, scheduler, turns } = createHarness();
  const first = metadata("segment-1", 1, 0, 100);
  manager.registerSegment(first);
  manager.markSegmentProcessingStarted(first.segmentId);
  scheduler.advance(2000);

  assert.equal(turns.length, 1);
  assert.equal(turns[0].state, "incomplete");
  assert.deepEqual(turns[0].failures, [{
    segmentId: "segment-1",
    sequence: 1,
    code: "asr.recognition-timeout",
    message: "语音识别等待超时",
  }]);
  manager.dispose();
});

test("an empty recognition is a valid terminal result but produces no transcript text", () => {
  const { manager, scheduler, turns } = createHarness();
  const first = metadata("segment-1", 1, 0, 100);
  manager.registerSegment(first);
  manager.completeSegment({ metadata: first, recognition: { status: "empty" } });
  scheduler.advance(600);

  assert.equal(turns.length, 1);
  assert.equal(turns[0].text, "");
  assert.equal(turns[0].state, "finalized");
  manager.dispose();
});

test("closing a capture session seals the turn but still accepts its in-flight ASR result", () => {
  const { manager, scheduler, turns } = createHarness();
  const first = metadata("segment-1", 1, 0, 100);
  manager.registerSegment(first);
  manager.closeCaptureSession("capture-1");

  assert.equal(turns.length, 0);
  manager.completeSegment(recognized(first, "会话结束前已采集的语音"));
  assert.equal(turns.length, 1);
  assert.equal(turns[0].state, "finalized");
  assert.equal(turns[0].text, "会话结束前已采集的语音");
  assert.equal(manager.sessions.size, 0, "closed session state should be released after its final turn");
  assert.throws(
    () => manager.registerSegment(metadata("segment-2", 2, 200, 300)),
    /会话已关闭/,
  );
  scheduler.advance(3000);
  assert.equal(turns.length, 1);
  manager.dispose();
});

test("a closed capture session converts a missing ASR result to an explicit timeout failure", () => {
  const { manager, scheduler, turns } = createHarness();
  manager.registerSegment(metadata("segment-1", 1, 0, 100));
  manager.markSegmentProcessingStarted("segment-1");
  manager.closeCaptureSession("capture-1");
  scheduler.advance(2000);

  assert.equal(turns.length, 1);
  assert.equal(turns[0].state, "incomplete");
  assert.equal(turns[0].failures[0].code, "asr.recognition-timeout");
  manager.dispose();
});

test("pending segment capacity applies backpressure instead of silently dropping segments", () => {
  const { manager } = createHarness({ maxPendingSegments: 1 });
  manager.registerSegment(metadata("segment-1", 1, 0, 100));
  assert.throws(
    () => manager.registerSegment(metadata("segment-2", 2, 150, 250)),
    /容量上限/,
  );
  manager.dispose();
});

test("dispose cancels timers and suppresses late turn notifications", () => {
  const { manager, scheduler, turns } = createHarness();
  const first = metadata("segment-1", 1, 0, 100);
  manager.registerSegment(first);
  manager.dispose();
  scheduler.advance(5000);

  assert.equal(turns.length, 0);
  assert.equal(scheduler.jobs.size, 0);
  assert.throws(() => manager.registerSegment(metadata("segment-2", 2, 200, 300)), /已销毁/);
});

test("a rejected capture is recorded as an incomplete turn without consuming pending capacity", () => {
  const { manager, scheduler, turns } = createHarness({ maxPendingSegments: 1 });
  const first = metadata("segment-1", 1, 0, 100);
  const rejected = metadata("segment-2", 2, 150, 250);

  manager.registerSegment(first);
  manager.recordRejectedSegment(rejected, {
    code: "speech.segment-queue-full",
    message: "语音片段处理队列已达到容量上限",
  });
  assert.equal(manager.getSnapshot().pendingSegmentCount, 1);

  manager.completeSegment(recognized(first, "仅第一段识别成功"));
  scheduler.advance(500);

  assert.equal(turns.length, 1);
  assert.equal(turns[0].state, "incomplete");
  assert.deepEqual(turns[0].segmentIds, ["segment-1", "segment-2"]);
  assert.equal(turns[0].text, "仅第一段识别成功");
  assert.equal(turns[0].failures[0].code, "speech.segment-queue-full");
  manager.dispose();
});

