import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BackendSessionController } from "./BackendSessionController.ts";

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

function makeClient(overrides = {}) {
  return {
    getMe: async () => ({ device }),
    getCapabilities: async () => capabilities,
    listConversations: async () => ({ conversations: [conversation] }),
    getMessages: async () => ({ messages: [] }),
    listPendingTurns: async () => ({ turns: [], snapshot: null, nextCursor: null }),
    createConversation: async () => ({ conversation }),
    sendMessage: async (_conversationId, requestId, content) => ({
      turn: {
        id: "turn-1", conversationId: "conversation-1", requestId,
        status: "completed", errorCode: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:01.000Z",
        completedAt: "2026-01-01T00:00:01.000Z",
      },
      assistantMessage: {
        id: "message-1", conversationId: "conversation-1", turnId: "turn-1",
        sequenceNo: 2, role: "assistant", content: `Core 回复：${content}`,
        status: "completed", createdAt: "2026-01-01T00:00:01.000Z",
      },
    }),
    getRequest: async () => { throw new Error("not expected"); },
    ...overrides,
  };
}

function scheduler() {
  return {
    now: () => Date.now(),
    schedule: (callback, delay) => setTimeout(callback, delay),
    cancel: handle => clearTimeout(handle),
  };
}

describe("BackendSessionController", () => {
  it("routes host text through the selected Core adapter and correlated delivery manager", async () => {
    const state = { paired: false, connected: false, sending: false };
    const replies = [];
    const errors = [];
    const conversationChanges = [];
    const session = new BackendSessionController({
      mode: "core",
      state,
      deviceId: "guifen-web-test",
      coreOrigin: "https://guifen.example.test",
      coreClient: makeClient(),
      nestorRoom: "study",
      createNestorAdapter: () => { throw new Error("Nestor adapter should not be created in Core mode"); },
      scheduler: scheduler(),
      callbacks: {
        onMessage: text => replies.push(text),
        onConversationChange: id => conversationChanges.push(id),
        onPairingCode: () => {},
        onPaired: paired => { state.paired = paired; },
        onConnectionChange: connected => { state.connected = connected; },
        onError: error => errors.push(error),
        onRequestFailed: failure => errors.push(failure),
      },
    });

    session.connect();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(state.paired, true);
    assert.equal(state.connected, true);
    assert.deepEqual(conversationChanges, [], "initial discovery must not overwrite this terminal's saved selection");
    await session.selectConversation(conversation.id);
    assert.deepEqual(conversationChanges, [conversation.id]);

    const accepted = session.enqueueUserText("你好");
    assert.ok(accepted);
    await new Promise(resolve => setTimeout(resolve, 0));

    assert.deepEqual(replies, ["Core 回复：你好"]);
    assert.equal(session.getSnapshot().activeMessageId, null);
    assert.equal(session.getSnapshot().blockedByUncertainMessageId, null);
    assert.equal(errors.length, 0);
    session.dispose();
  });

  it("forwards restored Core history through the session callback before user interaction", async () => {
    const restoredHistory = [
      { sequenceNo: 11, role: "user", content: "刷新前的问题", createdAt: "2026-12-17T01:00:00.000Z" },
      { sequenceNo: 12, role: "assistant", content: "刷新前的回答", createdAt: "2026-12-17T01:00:01.000Z" },
    ];
    const state = { paired: false, connected: false, sending: false };
    const history = [];
    const session = new BackendSessionController({
      mode: "core",
      state,
      deviceId: "guifen-web-test",
      coreOrigin: "https://guifen.example.test",
      coreClient: makeClient({
        getMessages: async (conversationId, limit) => {
          assert.equal(conversationId, conversation.id);
          assert.equal(limit, 100);
          return { messages: restoredHistory.map((message, index) => ({
            id: `history-${index}`, conversationId: conversation.id, turnId: "turn-history",
            ...message, status: index === 0 ? "accepted" : "completed",
          })) };
        },
      }),
      nestorRoom: "study",
      createNestorAdapter: () => { throw new Error("Nestor adapter should not be created in Core mode"); },
      scheduler: scheduler(),
      callbacks: {
        onMessage: () => {},
        onHistory: messages => history.push(...messages),
        onPairingCode: () => {},
        onPaired: paired => { state.paired = paired; },
        onConnectionChange: connected => { state.connected = connected; },
        onError: error => { throw error; },
        onRequestFailed: () => {},
      },
    });

    session.connect();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(state.connected, true);
    assert.deepEqual(history, restoredHistory.map((message, index) => ({
      ...message,
      id: "history-" + index,
      conversationId: conversation.id,
      turnId: "turn-history",
    })));
    session.dispose();
  });

  it("does not accept speech turns that are not finalized", () => {
    const session = new BackendSessionController({
      mode: "core",
      state: { paired: false, connected: false, sending: false },
      deviceId: "guifen-web-test",
      coreOrigin: "https://guifen.example.test",
      coreClient: makeClient(),
      nestorRoom: "study",
      createNestorAdapter: () => { throw new Error("Nestor adapter should not be created in Core mode"); },
      scheduler: scheduler(),
      callbacks: {
        onMessage: () => {},
        onPairingCode: () => {},
        onPaired: () => {},
        onConnectionChange: () => {},
        onError: () => {},
        onRequestFailed: () => {},
      },
    });
    assert.equal(session.enqueueUserSpeech({
      turnId: "turn-draft", text: "未完成语音", state: "incomplete",
    }), null);
    session.dispose();
  });
});
