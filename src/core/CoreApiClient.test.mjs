import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CoreApiClient, CoreApiError } from "./CoreApiClient.ts";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" }
  });
}

describe("CoreApiClient", () => {
  it("uses same-origin credentials and no-store for pairing", async () => {
    let observed;
    const api = new CoreApiClient(async (url, init) => {
      observed = { url, init };
      return jsonResponse({
        device: {
          id: "device-a",
          deviceName: "Browser",
          scopes: ["dialogue:read", "dialogue:write"],
          createdAt: "2026-12-15T00:00:00.000Z",
          lastUsedAt: null,
          expiresAt: "2027-12-15T00:00:00.000Z"
        }
      }, 201);
    });
    const device = await api.pair("A".repeat(32), "guifen-web-123e4567-e89b-42d3-a456-426614174000");
    assert.equal(device.id, "device-a");
    assert.equal(observed.url, "/core/v1/pair");
    assert.equal(observed.init.credentials, "same-origin");
    assert.equal(observed.init.cache, "no-store");
    assert.deepEqual(JSON.parse(observed.init.body), {
      protocolVersion: 1,
      terminalId: "guifen-web-123e4567-e89b-42d3-a456-426614174000",
      terminalType: "web",
      platform: "browser",
      capabilities: ["dialogue"],
      pairingCode: "A".repeat(32)
    });
  });

  it("handles the empty 204 logout response", async () => {
    let observed;
    const api = new CoreApiClient(async (url, init) => {
      observed = { url, init };
      return new Response(null, { status: 204 });
    });
    await api.logout();
    assert.equal(observed.url, "/core/v1/logout");
    assert.equal(observed.init.credentials, "same-origin");
  });

  it("lists unresolved turns so a browser refresh can recover old requests", async () => {
    let observedUrl = "";
    const api = new CoreApiClient(async (url) => {
      observedUrl = url;
      return jsonResponse({ turns: [{
        id: "turn-pending",
        conversationId: "conversation-a",
        requestId: "request-pending",
        status: "indeterminate",
        errorCode: "CORE_RESTART_DURING_MODEL_CALL",
        createdAt: "2026-12-15T00:00:00.000Z",
        updatedAt: "2026-12-15T00:00:01.000Z",
        completedAt: null
      }] });
    });
    const turns = await api.listPendingTurns();
    assert.equal(observedUrl, "/core/v1/turns?limit=100");
    assert.equal(turns[0].status, "indeterminate");
  });

  it("encodes request IDs when querying recovery status", async () => {
    let observedUrl = "";
    const api = new CoreApiClient(async (url) => {
      observedUrl = url;
      return jsonResponse({
        turn: {
          id: "turn-a",
          conversationId: "conversation-a",
          requestId: "request:with:colon",
          status: "indeterminate",
          errorCode: "CORE_RESTART_DURING_MODEL_CALL",
          createdAt: "2026-12-15T00:00:00.000Z",
          updatedAt: "2026-12-15T00:00:01.000Z",
          completedAt: null
        },
        assistantMessage: null
      });
    });
    const result = await api.getRequestStatus("request:with:colon");
    assert.equal(observedUrl, "/core/v1/requests/request%3Awith%3Acolon");
    assert.equal(result.turn.status, "indeterminate");
  });

  it("lists, searches and explicitly remembers memories through the same-origin API", async () => {
    const observed = [];
    const memory = {
      item: { id: "memory-a", memoryType: "preference", status: "active", sensitivity: "ordinary" },
      currentVersion: { versionNo: 1, content: "喜欢中文交流。", confirmationState: "explicit_remember_request" },
      sources: [{ sourceRef: "message-a", validationStatus: "verified" }]
    };
    const api = new CoreApiClient(async (url, init) => {
      observed.push({ url, init });
      if (url.includes("/memories/search")) return jsonResponse({ results: [{ matchReason: "fts5_trigram", memory }] });
      if (url.endsWith("/memories")) return jsonResponse({ memory }, 201);
      return jsonResponse({ memories: [memory] });
    });

    const listed = await api.listMemories();
    assert.equal(listed[0].item.id, "memory-a");
    const searched = await api.searchMemories("中文交流");
    assert.equal(searched[0].memory.item.id, "memory-a");
    const remembered = await api.rememberMemory({
      memoryType: "preference",
      sensitivity: "ordinary",
      content: "喜欢中文交流。",
      sourceMessageId: "message-a"
    });
    assert.equal(remembered.currentVersion.content, "喜欢中文交流。");
    assert.equal(observed[0].url, "/core/v1/memories?limit=50");
    assert.equal(observed[1].url, "/core/v1/memories/search?q=%E4%B8%AD%E6%96%87%E4%BA%A4%E6%B5%81&limit=10");
    assert.equal(observed[2].url, "/core/v1/memories");
    assert.equal(observed[2].init.credentials, "same-origin");
    assert.equal(JSON.parse(observed[2].init.body).sourceMessageId, "message-a");
  });

  it("uses explicit confirmation, correction, retraction and deletion routes", async () => {
    const observed = [];
    const memory = {
      item: { id: "memory-a", memoryType: "preference", status: "active", sensitivity: "ordinary" },
      currentVersion: { versionNo: 2, content: "已更正", confirmationState: "user_confirmed" },
      sources: []
    };
    const api = new CoreApiClient(async (url, init) => {
      observed.push({ url, init });
      if (init.method === "DELETE") return jsonResponse({ result: { deleted: true, tombstoneCount: 1 } });
      if (url.endsWith("/retract")) return jsonResponse({ memory: memory.item });
      return jsonResponse({ memory });
    });
    await api.confirmMemory("memory-a");
    await api.correctMemory("memory-a", { content: "已更正", sourceMessageId: "message-b" });
    await api.retractMemory("memory-a");
    const deleted = await api.deleteMemory("memory-a");
    assert.equal(deleted.deleted, true);
    assert.deepEqual(observed.map(item => item.url), [
      "/core/v1/memories/memory-a/confirm",
      "/core/v1/memories/memory-a",
      "/core/v1/memories/memory-a/retract",
      "/core/v1/memories/memory-a"
    ]);
    assert.equal(observed[1].init.method, "PATCH");
    assert.equal(observed[3].init.method, "DELETE");
  });

  it("surfaces stable API error codes without exposing raw response details", async () => {
    const api = new CoreApiClient(async () => jsonResponse({ error: "IDENTITY_NOT_ACTIVE" }, 409));
    await assert.rejects(
      () => api.createConversation(),
      (error) => error instanceof CoreApiError && error.status === 409 && error.code === "IDENTITY_NOT_ACTIVE"
    );
  });
});
