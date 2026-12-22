import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CoreApiError } from "../../core/CoreApiClient.ts";
import { CoreBackendAdapter } from "./CoreBackendAdapter.ts";

const capabilities = {
  apiVersion: 1,
  backendProtocol: {
    mode: "request-id", protocolVersion: 1, idempotency: true,
    statusQuery: true, eventResume: false,
  },
  statusSemantics: {
    notFound: "unknown", indeterminate: "unknown",
    completedIncludesAssistantMessage: true,
  },
};

const device = {
  id: "device-1", deviceName: "Browser",
  scopes: ["dialogue:read", "dialogue:write"],
  createdAt: "2026-01-01T00:00:00.000Z",
  lastUsedAt: null, expiresAt: "2027-01-01T00:00:00.000Z",
};

const conversation = {
  id: "conversation-1", title: "桂芬儿", status: "active",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function completed(requestId, content = "你好呀") {
  return {
    turn: {
      id: "turn-1", conversationId: "conversation-1", requestId,
      status: "completed", errorCode: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:01.000Z",
      completedAt: "2026-01-01T00:00:01.000Z",
    },
    assistantMessage: {
      id: "message-1", conversationId: "conversation-1", turnId: "turn-1",
      sequenceNo: 2, role: "assistant", content,
      status: "completed", createdAt: "2026-01-01T00:00:01.000Z",
    },
  };
}

function makeClient(overrides = {}) {
  return {
    getMe: async () => ({ device }),
    getCapabilities: async () => capabilities,
    listConversations: async () => ({ conversations: [conversation] }),
    getMessages: async () => ({ messages: [] }),
    listPendingTurns: async () => ({ turns: [], snapshot: null, nextCursor: null }),
    createConversation: async () => ({ conversation }),
    sendMessage: async (_conversationId, requestId) => completed(requestId),
    getRequest: async (requestId) => completed(requestId),
    ...overrides,
  };
}

function makeRetryScheduler() {
  const tasks = [];
  return {
    tasks,
    schedule(task, delayMs) {
      const handle = { task, delayMs, cancelled: false };
      tasks.push(handle);
      return handle;
    },
    cancel(handle) { handle.cancelled = true; },
    async runNext() {
      const handle = tasks.find(item => !item.cancelled && !item.ran);
      assert.ok(handle, "expected a scheduled reconnect");
      handle.ran = true;
      handle.task();
      await new Promise(resolve => setTimeout(resolve, 0));
      return handle;
    },
  };
}

async function connect(adapter) {
  const events = [];
  const history = [];
  let connected = false;
  let error = null;
  adapter.connect(new AbortController().signal, {
    onHistory: items => history.push(...items),
    onEvent: event => events.push(event),
    onConnectionChange: value => { connected = value; },
    onError: value => { error = value; },
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  return { events, history, get connected() { return connected; }, get error() { return error; } };
}

async function connectWithPendingCallback(adapter, onPendingRequests) {
  const events = [];
  let connected = false;
  let error = null;
  adapter.connect(new AbortController().signal, {
    onEvent: event => events.push(event),
    onPendingRequests,
    onConnectionChange: value => { connected = value; },
    onError: value => { error = value; },
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  return { events, get connected() { return connected; }, get error() { return error; } };
}

describe("CoreBackendAdapter", () => {

  it("returns a synthetic recovery event when Core reports a persisted abandon-delivery disposition", async () => {
    const disposition = {
      id: "disposition-1", turnId: "turn-1", action: "abandon_delivery",
      reason: "不再等待", createdAt: "2026-12-20T00:00:00.000Z",
    };
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({ getRequest: async requestId => ({
        ...completed(requestId),
        turn: { ...completed(requestId).turn, status: "indeterminate" },
        assistantMessage: null,
        deliveryDisposition: disposition,
      }) }),
    });
    const state = await connect(adapter);
    assert.equal(state.connected, true);
    const events = await adapter.recoverRequest("request-abandoned", null);
    assert.deepEqual(events, [{
      protocolVersion: 1,
      eventId: "core:request-abandoned:delivery-abandoned:disposition-1",
      type: "request.delivery-abandoned",
      requestId: "request-abandoned",
      action: "abandon_delivery",
      reason: "不再等待",
      createdAt: "2026-12-20T00:00:00.000Z",
    }]);
    adapter.dispose();
  });

  it("submits an explicit abandon-delivery action and returns the server audit identity", async () => {
    let received;
    const disposition = {
      id: "disposition-2", turnId: "turn-2", action: "abandon_delivery",
      reason: "用户决定继续", createdAt: "2026-12-20T00:00:00.000Z",
    };
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({ abandonDelivery: async (requestId, reason) => {
        received = { requestId, reason };
        return { deliveryDisposition: disposition };
      } }),
    });
    const state = await connect(adapter);
    assert.equal(state.connected, true);
    const event = await adapter.abandonDelivery("request-2", "用户决定继续");
    assert.deepEqual(received, { requestId: "request-2", reason: "用户决定继续" });
    assert.equal(event.type, "request.delivery-abandoned");
    assert.equal(event.eventId, "core:request-2:delivery-abandoned:disposition-2");
    adapter.dispose();
  });

  it("does not create an empty conversation during pairing and creates one on the first user submission", async () => {
    let creates = 0;
    let sends = 0;
    const createdConversation = {
      ...conversation,
      id: "conversation-created-on-demand",
    };
    const conversationChanges = [];
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      onConversationChange: id => conversationChanges.push(id),
      client: makeClient({
        listConversations: async () => ({ conversations: [] }),
        createConversation: async () => {
          creates += 1;
          return { conversation: createdConversation };
        },
        sendMessage: async (conversationId, requestId, content) => {
          sends += 1;
          assert.equal(conversationId, createdConversation.id);
          return completed(requestId, `Core 回复：${content}`);
        },
      }),
    });
    const state = await connect(adapter);
    assert.equal(state.connected, true);
    assert.equal(creates, 0, "pairing and read-only initialization must not create a conversation");
    assert.equal(sends, 0);

    assert.equal(adapter.submit({
      type: "request.submit", protocolVersion: 1,
      requestId: "first-explicit-message", kind: "user-message", text: "开始交流",
    }), true);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(creates, 1);
    assert.equal(sends, 1);
    assert.deepEqual(conversationChanges, [createdConversation.id],
      "the terminal must persist a lazily created first conversation immediately");
    assert.deepEqual(state.events.map(event => event.type), [
      "assistant.output.delta", "request.completed",
    ]);
    adapter.dispose();
  });

  it("restores the latest persisted Core conversation history on a fresh page session", async () => {
    const history = [
      { id: "m1", conversationId: conversation.id, turnId: "t1", sequenceNo: 1,
        role: "user", content: "之前问过的问题", status: "accepted", createdAt: "2026-12-17T00:00:00.000Z" },
      { id: "m2", conversationId: conversation.id, turnId: "t1", sequenceNo: 2,
        role: "assistant", content: "之前的回答", status: "completed", createdAt: "2026-12-17T00:00:01.000Z" },
    ];
    let historyCalls = 0;
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({
        getMessages: async (conversationId, limit) => {
          historyCalls += 1;
          assert.equal(conversationId, conversation.id);
          assert.equal(limit, 100);
          return { messages: history };
        },
      }),
    });
    const state = await connect(adapter);
    assert.equal(state.connected, true);
    assert.equal(historyCalls, 1);
    assert.deepEqual(state.history, history.map(({ id, conversationId, turnId, sequenceNo, role, content, createdAt }) => ({
      id, conversationId, turnId, sequenceNo, role, content, createdAt,
    })));
    adapter.dispose();
  });

  it("classifies explicit submit-stage 4xx rejections as not-executed but preserves idempotency conflicts as unknown", async () => {
    for (const [status, code] of [
      [400, "DIALOGUE_INVALID_REQUEST"],
      [401, "DEVICE_AUTH_REQUIRED"],
      [403, "DEVICE_SCOPE_REQUIRED"],
      [404, "DIALOGUE_RESOURCE_NOT_FOUND"],
      [405, "METHOD_NOT_ALLOWED"],
      [409, "DIALOGUE_CONVERSATION_ARCHIVED"],
      [413, "PAYLOAD_TOO_LARGE"],
      [415, "UNSUPPORTED_MEDIA_TYPE"],
      [422, "DIALOGUE_INVALID_MESSAGE_CONTENT"],
      [429, "DEVICE_WRITE_RATE_LIMITED"],
    ]) {
      const adapter = new CoreBackendAdapter({
        baseUrl: "https://guifen.example.test",
        client: makeClient({
          sendMessage: async () => { throw new CoreApiError(status, code); },
        }),
      });
      const state = await connect(adapter);
      assert.equal(adapter.submit({
        type: "request.submit", protocolVersion: 1,
        requestId: `rejected-${status}`, kind: "user-message", text: "这条请求应被明确拒绝",
      }), true);
      await new Promise(resolve => setTimeout(resolve, 0));
      const failure = state.events.find(event => event.type === "request.failed");
      assert.ok(failure, `expected terminal rejection for HTTP ${status}`);
      assert.equal(failure.code, code);
      assert.equal(failure.outcome, "not-executed");
      assert.equal(failure.retryable, false);
      assert.equal(state.connected, status !== 401 && status !== 403);
      adapter.dispose();
    }

    const timedOut = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({
        sendMessage: async () => { throw new CoreApiError(408, "CORE_UPSTREAM_TIMEOUT"); },
      }),
    });
    const timedOutState = await connect(timedOut);
    timedOut.submit({
      type: "request.submit", protocolVersion: 1,
      requestId: "ambiguous-timeout", kind: "user-message", text: "结果未知",
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(timedOutState.events.some(event => event.type === "request.failed"), false);
    assert.equal(timedOutState.error.code, "CORE_UPSTREAM_TIMEOUT");
    timedOut.dispose();

    const conflict = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({
        sendMessage: async () => { throw new CoreApiError(409, "DIALOGUE_IDEMPOTENCY_CONFLICT"); },
      }),
    });
    const conflictState = await connect(conflict);
    conflict.submit({
      type: "request.submit", protocolVersion: 1,
      requestId: "conflicting-request", kind: "user-message", text: "不能判断执行结果",
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(conflictState.events.some(event => event.type === "request.failed"), false);
    assert.equal(conflictState.error.code, "DIALOGUE_IDEMPOTENCY_CONFLICT");
    conflict.dispose();
  });

  it("validates Core's declared protocol before reporting connected", async () => {
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient(),
    });
    const state = await connect(adapter);
    assert.equal(state.connected, true);
    assert.equal(state.error, null);
    adapter.dispose();
  });

  it("translates a completed Core turn into request-correlated protocol events", async () => {
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient(),
    });
    const state = await connect(adapter);
    assert.equal(adapter.submit({
      type: "request.submit", protocolVersion: 1,
      requestId: "request-1", kind: "user-message", text: "你好",
    }), true);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(state.events.map(event => event.type), [
      "assistant.output.delta", "request.completed",
    ]);
    assert.equal(state.events[0].requestId, "request-1");
    assert.equal(state.events[0].text, "你好呀");
    assert.equal(state.events[1].finalSequence, 0);
    adapter.dispose();
  });

  it("keeps indeterminate and not-found recovery outcomes unresolved", async () => {
    const indeterminate = {
      turn: { ...completed("request-2").turn, status: "indeterminate" },
      assistantMessage: null,
    };
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({
        getRequest: async () => indeterminate,
      }),
    });
    const state = await connect(adapter);
    assert.deepEqual(await adapter.recoverRequest("request-2", null), []);
    adapter.dispose();

    const missing = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({
        getRequest: async () => { throw new CoreApiError(404, "DIALOGUE_RESOURCE_NOT_FOUND"); },
      }),
    });
    await connect(missing);
    assert.deepEqual(await missing.recoverRequest("request-3", null), []);
    missing.dispose();
    assert.equal(state.connected, true);
  });

  it("fails closed when the server declares an unsupported protocol", async () => {
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({
        getCapabilities: async () => ({
          ...capabilities,
          backendProtocol: { ...capabilities.backendProtocol, eventResume: true },
        }),
      }),
    });
    const state = await connect(adapter);
    assert.equal(state.connected, false);
    assert.match(state.error.message, /CORE_PROTOCOL_V1_UNSUPPORTED/);
    adapter.dispose();
  });

  it("does not accept a device without dialogue scopes", async () => {
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({
        getMe: async () => ({ device: { ...device, scopes: ["dialogue:read"] } }),
      }),
    });
    const state = await connect(adapter);
    assert.equal(state.connected, false);
    assert.equal(state.error.code, "DEVICE_SCOPE_REQUIRED");
    adapter.dispose();
  });

  it("reconnects after a transient initialization failure without requiring a page reload", async () => {
    const retryScheduler = makeRetryScheduler();
    let attempts = 0;
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      retryScheduler,
      retryDelaysMs: [10, 20],
      client: makeClient({
        getMe: async () => {
          attempts += 1;
          if (attempts === 1) throw new CoreApiError(0, "CORE_NETWORK_UNAVAILABLE");
          return { device };
        },
      }),
    });
    const state = await connect(adapter);
    assert.equal(state.connected, false);
    assert.equal(retryScheduler.tasks[0].delayMs, 10);

    await retryScheduler.runNext();
    assert.equal(attempts, 2);
    assert.equal(state.connected, true);
    assert.equal(state.error.code, "CORE_NETWORK_UNAVAILABLE");
    adapter.dispose();
    assert.equal(retryScheduler.tasks[0].cancelled, false);
  });

  it("does not retry authentication or permission failures", async () => {
    const retryScheduler = makeRetryScheduler();
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      retryScheduler,
      client: makeClient({
        getMe: async () => { throw new CoreApiError(401, "DEVICE_AUTH_REQUIRED"); },
      }),
    });
    const state = await connect(adapter);
    assert.equal(state.connected, false);
    assert.equal(state.error.code, "DEVICE_AUTH_REQUIRED");
    assert.equal(retryScheduler.tasks.length, 0);
    adapter.dispose();
  });

  it("reconnects after a transient send failure so the host can query the original requestId", async () => {
    const retryScheduler = makeRetryScheduler();
    let sends = 0;
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      retryScheduler,
      retryDelaysMs: [10],
      client: makeClient({
        sendMessage: async (_conversationId, requestId) => {
          sends += 1;
          if (sends === 1) throw new CoreApiError(0, "CORE_NETWORK_UNAVAILABLE");
          return completed(requestId);
        },
      }),
    });
    const state = await connect(adapter);
    assert.equal(adapter.submit({
      type: "request.submit", protocolVersion: 1,
      requestId: "request-network-1", kind: "user-message", text: "你好",
    }), true);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(state.connected, false);
    assert.equal(state.events.some(event => event.type === "request.failed"), false);

    await retryScheduler.runNext();
    assert.equal(state.connected, true);
    assert.equal(sends, 1, "reconnect must not resubmit the original user request");
    assert.equal(state.events.some(event => event.type === "request.failed"), false);
    adapter.dispose();
  });

  it("does not invent a wake-notification endpoint", async () => {
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient(),
    });
    await connect(adapter);
    assert.equal(adapter.notifyWake("wake-1"), false);
    adapter.dispose();
  });

  it("discovers pending server turns on startup and restores their original request identity", async () => {
    const pending = {
      turn: {
        id: "turn-pending", conversationId: "conversation-1", requestId: "original-request",
        status: "indeterminate", errorCode: "CORE_RESTART_DURING_MODEL_CALL",
        createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:01.000Z",
        completedAt: "2026-01-01T00:00:01.000Z",
      },
      userMessage: {
        id: "user-message", conversationId: "conversation-1", turnId: "turn-pending",
        sequenceNo: 1, role: "user", content: "原始请求内容", status: "accepted",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    };
    let recovered = [];
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({ listPendingTurns: async () => ({ turns: [pending], snapshot: 1, nextCursor: null }) }),
    });
    adapter.connect(new AbortController().signal, {
      onEvent: () => {},
      onPendingRequests: (items) => { recovered = items; },
      onConnectionChange: () => {},
      onError: () => {},
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(recovered, [{
      requestId: "original-request", conversationId: "conversation-1",
      turnId: "turn-pending", sequenceNo: 1, text: "原始请求内容", status: "indeterminate",
    }]);
    adapter.dispose();
  });

  it("queries accepted turns without resubmitting or resuming them", async () => {
    let submitCount = 0;
    const accepted = {
      turn: {
        id: "turn-accepted", conversationId: "conversation-1", requestId: "accepted-original",
        status: "accepted", errorCode: null,
        createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:01.000Z",
        completedAt: null,
      },
      userMessage: {
        id: "user-message", conversationId: "conversation-1", turnId: "turn-accepted",
        sequenceNo: 1, role: "user", content: "继续处理原请求", status: "accepted",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      assistantMessage: null,
    };
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({
        getRequest: async () => accepted,
        sendMessage: async () => {
          submitCount += 1;
          return completed("accepted-original", "不应被调用");
        },
      }),
    });
    const state = await connect(adapter);
    const events = await adapter.recoverRequest("accepted-original", null);
    assert.equal(submitCount, 0);
    assert.deepEqual(events, [{
      protocolVersion: 1,
      eventId: "core:accepted-original:accepted",
      type: "request.accepted",
      requestId: "accepted-original",
    }]);
    assert.equal(state.connected, true);
    adapter.dispose();
  });

  it("loads every pending Core page in stable FIFO order instead of truncating at eight", async () => {
    const rows = Array.from({ length: 12 }, (_, index) => ({
      turn: {
        id: `turn-${index + 1}`, conversationId: "conversation-1",
        requestId: `request-${index + 1}`, status: "indeterminate",
        errorCode: null, createdAt: new Date(1_700_000_000_000 + index).toISOString(),
        updatedAt: new Date(1_700_000_000_000 + index).toISOString(), completedAt: null,
      },
      userMessage: {
        id: `message-${index + 1}`, conversationId: "conversation-1",
        turnId: `turn-${index + 1}`, sequenceNo: index + 1,
        role: "user", content: `请求${index + 1}`, status: "accepted",
        createdAt: new Date(1_700_000_000_000 + index).toISOString(),
      },
    }));
    const calls = [];
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({
        listPendingTurns: async (limit, cursor) => {
          calls.push({ limit, cursor });
          if (!cursor) return { turns: rows.slice(0, 5), snapshot: 12, nextCursor: 5 };
          if (cursor.after === 5) return { turns: rows.slice(5, 10), snapshot: 12, nextCursor: 10 };
          return { turns: rows.slice(10), snapshot: 12, nextCursor: null };
        },
      }),
    });
    let recovered = [];
    let connected = false;
    adapter.connect(new AbortController().signal, {
      onEvent: () => {},
      onPendingRequests: items => { recovered = items; },
      onConnectionChange: value => { connected = value; },
      onError: error => { throw error; },
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(connected, true);
    assert.deepEqual(calls, [
      { limit: 100, cursor: undefined },
      { limit: 100, cursor: { after: 5, snapshot: 12 } },
      { limit: 100, cursor: { after: 10, snapshot: 12 } },
    ]);
    assert.deepEqual(recovered.map(item => item.requestId),
      rows.map(item => item.turn.requestId));
    assert.deepEqual(recovered.map(item => item.text),
      rows.map(item => item.userMessage.content));
    adapter.dispose();
  });

  it("fails initialization when the pending recovery cursor loops instead of silently truncating", async () => {
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({
        listPendingTurns: async () => ({
          turns: [], snapshot: 10, nextCursor: 5,
        }),
      }),
    });
    const state = await connect(adapter);
    assert.equal(state.connected, false);
    assert.equal(state.error.message.includes("CORE_PENDING_RECOVERY_CURSOR_INVALID"), true);
    adapter.dispose();
  });

  it("does not publish a partial pending snapshot when a later page fails", async () => {
    const pending = {
      turn: {
        id: "turn-first", conversationId: "conversation-1", requestId: "request-first",
        status: "processing", errorCode: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z", completedAt: null,
      },
      userMessage: {
        id: "message-first", conversationId: "conversation-1", turnId: "turn-first",
        sequenceNo: 1, role: "user", content: "原始请求", status: "accepted",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    };
    let pageCalls = 0;
    let published = null;
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({
        listPendingTurns: async () => {
          pageCalls += 1;
          if (pageCalls === 1) return { turns: [pending], snapshot: 2, nextCursor: 1 };
          throw new Error("later page unavailable");
        },
      }),
    });
    const state = await connectWithPendingCallback(adapter, items => { published = items; });
    assert.equal(pageCalls, 2);
    assert.equal(state.connected, false);
    assert.equal(published, null);
    assert.match(state.error.message, /later page unavailable/);
    adapter.dispose();
  });


  it("fails closed when a pending recovery page contains an unsupported turn status", async () => {
    const invalid = {
      turn: {
        id: "turn-invalid", conversationId: "conversation-1",
        requestId: "request-invalid", status: "completed",
        errorCode: null, createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z", completedAt: null,
      },
      userMessage: {
        id: "message-invalid", conversationId: "conversation-1",
        turnId: "turn-invalid", sequenceNo: 1, role: "user",
        content: "不应被忽略", status: "accepted",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    };
    let published = null;
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({
        listPendingTurns: async () => ({ turns: [invalid], snapshot: 1, nextCursor: null }),
      }),
    });
    const state = await connectWithPendingCallback(adapter, items => { published = items; });
    assert.equal(state.connected, false);
    assert.match(state.error.message, /CORE_PENDING_RECOVERY_RECORD_INVALID/);
    assert.equal(published, null);
    adapter.dispose();
  });

  it("fails closed when duplicate request IDs contain conflicting recovery content", async () => {
    const makePending = (text) => ({
      turn: {
        id: "turn-duplicate", conversationId: "conversation-1",
        requestId: "request-duplicate", status: "indeterminate",
        errorCode: null, createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z", completedAt: null,
      },
      userMessage: {
        id: "message-duplicate", conversationId: "conversation-1",
        turnId: "turn-duplicate", sequenceNo: 1, role: "user",
        content: text, status: "accepted",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    });
    let published = null;
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({
        listPendingTurns: async () => ({
          turns: [makePending("原始内容"), makePending("冲突内容")],
          snapshot: 1, nextCursor: null,
        }),
      }),
    });
    const state = await connectWithPendingCallback(adapter, items => { published = items; });
    assert.equal(state.connected, false);
    assert.match(state.error.message, /CORE_PENDING_RECOVERY_DUPLICATE_CONFLICT/);
    assert.equal(published, null);
    adapter.dispose();
  });

  it("lists, creates and switches persistent Core conversations", async () => {
    const older = { ...conversation, id: "conversation-older", title: "旧聊天" };
    const newer = { ...conversation, id: "conversation-newer", title: "新聊天" };
    const history = [{
      id: "message-old", conversationId: older.id, turnId: "turn-old",
      sequenceNo: 1, role: "user", content: "旧会话内容", status: "accepted",
      createdAt: "2026-01-01T00:00:00.000Z",
    }];
    let created = 0;
    let listCalls = 0;
    const conversationChanges = [];
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      onConversationChange: id => conversationChanges.push(id),
      client: makeClient({
        listConversations: async () => {
          listCalls += 1;
          return { conversations: listCalls === 1 ? [conversation] : [newer, older] };
        },
        createConversation: async (title) => {
          created += 1;
          assert.equal(title, "新聊天");
          return { conversation: newer };
        },
        getMessages: async (conversationId, limit) => {
          assert.equal(limit, 100);
          return { messages: conversationId === older.id ? history : [] };
        },
      }),
    });
    const state = await connect(adapter);
    assert.equal(state.connected, true);
    assert.equal(adapter.getCurrentConversationId(), conversation.id);
    assert.deepEqual((await adapter.listConversations()).map(item => item.id), [newer.id, older.id]);
    const createdConversation = await adapter.createConversation("新聊天");
    assert.equal(created, 1);
    assert.equal(createdConversation.id, newer.id);
    assert.equal(adapter.getCurrentConversationId(), newer.id);
    const restored = await adapter.selectConversation(older.id);
    assert.deepEqual(restored, [{
      id: "message-old", conversationId: older.id, turnId: "turn-old",
      sequenceNo: 1, role: "user", content: "旧会话内容",
      createdAt: "2026-01-01T00:00:00.000Z",
    }]);
    assert.equal(adapter.getCurrentConversationId(), older.id);
    assert.deepEqual(conversationChanges, [conversation.id, newer.id, older.id]);
    adapter.dispose();
  });

  it("restores pending turns from multiple conversations and routes new work to its requested conversation", async () => {
    const secondConversationId = "conversation-2";
    const makePending = (conversationId, requestId, turnId) => ({
      turn: {
        id: turnId, conversationId, requestId, status: "indeterminate", errorCode: null,
        createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:01.000Z", completedAt: null,
      },
      userMessage: {
        id: "message-" + turnId, conversationId, turnId, sequenceNo: 1,
        role: "user", content: "请求 " + turnId, status: "accepted", createdAt: "2026-01-01T00:00:00.000Z",
      },
    });
    const sentTo = [];
    const adapter = new CoreBackendAdapter({
      baseUrl: "https://guifen.example.test",
      client: makeClient({
        listConversations: async () => ({ conversations: [conversation, { ...conversation, id: secondConversationId }] }),
        listPendingTurns: async () => ({
          turns: [makePending(conversation.id, "request-a", "turn-a"), makePending(secondConversationId, "request-b", "turn-b")],
          snapshot: 2, nextCursor: null,
        }),
        sendMessage: async (conversationId, requestId) => {
          sentTo.push(conversationId);
          return completed(requestId);
        },
      }),
    });
    const state = await connect(adapter);
    assert.equal(state.connected, true);
    assert.equal(state.error, null);
    assert.equal(adapter.getCurrentConversationId(), conversation.id);
    assert.equal(adapter.submit({
      type: "request.submit", protocolVersion: 1, requestId: "new-request",
      kind: "user-message", text: "发给第二个会话", conversationId: secondConversationId,
    }), true);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(sentTo, [secondConversationId]);
    adapter.dispose();
  });

});