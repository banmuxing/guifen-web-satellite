import assert from "node:assert/strict";
import test from "node:test";
import { SerialTaskQueue } from "./SerialTaskQueue.ts";

test("runs recognition tasks one at a time and preserves their order", async () => {
  const queue = new SerialTaskQueue();
  const events = [];
  let releaseFirst;

  const first = queue.enqueue(async () => {
    events.push("first-start");
    await new Promise((resolve) => {
      releaseFirst = resolve;
    });
    events.push("first-end");
    return "first";
  });

  const second = queue.enqueue(async () => {
    events.push("second-start");
    return "second";
  });

  await Promise.resolve();
  assert.deepEqual(events, ["first-start"]);

  releaseFirst();
  assert.deepEqual(await Promise.all([first, second]), ["first", "second"]);
  assert.deepEqual(events, ["first-start", "first-end", "second-start"]);
});

test("continues processing queued tasks after an earlier task fails", async () => {
  const queue = new SerialTaskQueue();
  const events = [];

  const failed = queue.enqueue(async () => {
    events.push("failed");
    throw new Error("ASR unavailable");
  });
  const recovered = queue.enqueue(async () => {
    events.push("recovered");
    return "ok";
  });

  await assert.rejects(failed, /ASR unavailable/);
  assert.equal(await recovered, "ok");
  assert.deepEqual(events, ["failed", "recovered"]);
});
