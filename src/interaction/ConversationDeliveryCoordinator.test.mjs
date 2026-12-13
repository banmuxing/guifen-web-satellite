import assert from "node:assert/strict";
import test from "node:test";
import { ConversationDeliveryCoordinator } from "./ConversationDeliveryCoordinator.ts";

class FakeClock {
  time = 1000;
  nextId = 1;
  tasks = new Map();
  now = () => this.time;
  schedule = (callback, delayMs) => {
    const id = this.nextId++;
    this.tasks.set(id, { callback, dueAt: this.time + delayMs });
    return id;
  };
  cancel = (id) => this.tasks.delete(id);
}

function createHarness() {
  const sentText = [];
  let wakeCount = 0;
  const coordinator = new ConversationDeliveryCoordinator({
    maxPendingMessages: 4,
    replyTimeoutMs: 500,
    now: () => 1000,
    scheduler: new FakeClock(),
    transport: {
      sendText(text) { sentText.push(text); return true; },
      notifyWakeWithoutCommand() { wakeCount += 1; return true; },
    },
  });
  return { coordinator, sentText, get wakeCount() { return wakeCount; } };
}

test("text, speech and wake intents share one FIFO without leaking wake protocol text", () => {
  const harness = createHarness();
  const { coordinator, sentText } = harness;
  coordinator.setConnectionState(true);

  const textId = coordinator.enqueueUserText("手动输入");
  const speechId = coordinator.enqueueUserSpeech({
    turnId: "turn-1",
    text: "语音指令",
    state: "finalized",
  });
  const wakeId = coordinator.enqueueWakeNotification();

  assert.ok(textId);
  assert.ok(speechId);
  assert.ok(wakeId);
  assert.deepEqual(sentText, ["手动输入"]);

  coordinator.handleBackendMessage("第一条回复");
  assert.deepEqual(sentText, ["手动输入", "语音指令"]);
  coordinator.handleBackendMessage("第二条回复");

  assert.equal(harness.wakeCount, 1);
  const active = coordinator.getSnapshot().messages.find((message) => message.messageId === wakeId);
  assert.equal(active?.source, "wake-notification");
  assert.equal("text" in (active ?? {}), false);

  coordinator.handleBackendMessage("唤醒反馈");
  assert.equal(coordinator.getSnapshot().activeMessageId, null);
  coordinator.dispose();
});

test("incomplete speech turns never enter the delivery queue", () => {
  const harness = createHarness();
  harness.coordinator.setConnectionState(true);
  const id = harness.coordinator.enqueueUserSpeech({
    turnId: "turn-incomplete",
    text: "不完整的识别文本",
    state: "incomplete",
  });
  assert.equal(id, null);
  assert.equal(harness.sentText.length, 0);
  assert.equal(harness.coordinator.getSnapshot().messages.length, 0);
  harness.coordinator.dispose();
});

test("backend connection and errors are reflected by the delivery manager", () => {
  const { coordinator } = createHarness();
  coordinator.setConnectionState(true);
  coordinator.enqueueUserText("测试");
  coordinator.handleBackendError(new Error("backend fault"));
  const snapshot = coordinator.getSnapshot();
  assert.equal(snapshot.blockedByUncertainMessageId, snapshot.messages[0].messageId);
  assert.equal(snapshot.messages[0].state, "uncertain");
  coordinator.dispose();
});
