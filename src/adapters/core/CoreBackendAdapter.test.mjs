import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CoreBackendAdapter } from "./CoreBackendAdapter.ts";
import { CoreApiError } from "../../core/CoreApiClient.ts";

const completed = {
  turn: {
    id: "turn-a",
    conversationId: "conversation-a",
    requestId: "request-a",
    status: "completed",
    errorCode: null,
    createdAt: "2026-12-15T00:00:00.000Z",
    updatedAt: "2026-12-15T00:00:01.000Z",
    completedAt: "2026-12-15T00:00:01.000Z"
  },
  assistantMessage: {
    id: "message-a",
    conversationId: "conversation-a",
    turnId: "turn-a",
    sequenceNo: 2,
    role: "assistant",
    content: "桂芬儿回复",
    status: "completed",
    createdAt: "2026-12-15T00:00:01.000Z"
  }
};

function callbacks(events) {
  return {
    onEvent: (event) => events.push(event),
    onConnectionChange: () => {},
    onError: (error) => { throw error; }
  };
}

describe("CoreBackendAdapter", () => {
  it("advertises only request-id idempotency with status-query recovery", async () => {
    const api = { me: async () => ({ id: "device-a" }) };
    const adapter = new CoreBackendAdapter(api, "conversation-a");
    const events = [];
    adapter.connect(new AbortController().signal, callbacks(events));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(adapter.capability, {
      mode: "request-id",
      protocolVersion: 1,
      idempotency: true,
      statusQuery: true,
      eventResume: false
    });
    assert.equal(events.length, 0);
  });

  it("translates one completed Core turn into ordered correlated events", async () => {
    let calls = 0;
    const api = {
      me: async () => ({ id: "device-a" }),
      sendMessage: async () => { calls += 1; return completed; }
    };
    const adapter = new CoreBackendAdapter(api, "conversation-a");
    const events = [];
    adapter.connect(new AbortController().signal, callbacks(events));
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(adapter.submit({
      type: "request.submit",
      protocolVersion: 1,
      requestId: "request-a",
      kind: "user-message",
      text: "你好"
    }), true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls, 1);
    assert.deepEqual(events.map(event => event.type), [
      "assistant.output.delta",
      "request.completed"
    ]);
    assert.equal(events[0].sequence, 0);
    assert.equal(events[0].text, "桂芬儿回复");
    assert.equal(events[1].finalSequence, 0);
  });

  it("keeps indeterminate requests unresolved instead of converting them into retryable failures", async () => {
    let calls = 0;
    const api = {
      me: async () => ({ id: "device-a" }),
      sendMessage: async () => {
        calls += 1;
        return { turn: { ...completed.turn, status: "indeterminate" }, assistantMessage: null };
      },
      getRequestStatus: async () => ({
        turn: { ...completed.turn, status: "indeterminate" },
        assistantMessage: null
      })
    };
    const adapter = new CoreBackendAdapter(api, "conversation-a");
    const events = [];
    adapter.connect(new AbortController().signal, callbacks(events));
    await new Promise(resolve => setImmediate(resolve));
    adapter.submit({
      type: "request.submit",
      protocolVersion: 1,
      requestId: "request-a",
      kind: "user-message",
      text: "不要重复执行"
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls, 1);
    assert.equal(events.length, 0);
    assert.deepEqual(await adapter.recoverRequest("request-a", null), []);
    assert.equal(calls, 1);
  });

  it("treats a missing request during recovery as definitely not executed", async () => {
    const api = {
      getRequestStatus: async () => { throw new CoreApiError(404, "DIALOGUE_RESOURCE_NOT_FOUND"); }
    };
    const adapter = new CoreBackendAdapter(api, "conversation-a");
    const events = await adapter.recoverRequest("request-missing", null);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, "request.failed");
    assert.equal(events[0].outcome, "not-executed");
    assert.equal(events[0].retryable, true);
  });
});
