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
    const device = await api.pair("A".repeat(32));
    assert.equal(device.id, "device-a");
    assert.equal(observed.url, "/core/v1/pair");
    assert.equal(observed.init.credentials, "same-origin");
    assert.equal(observed.init.cache, "no-store");
    assert.deepEqual(JSON.parse(observed.init.body), {
      pairingCode: "A".repeat(32),
      deviceName: "Web Satellite"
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

  it("surfaces stable API error codes without exposing raw response details", async () => {
    const api = new CoreApiClient(async () => jsonResponse({ error: "IDENTITY_NOT_ACTIVE" }, 409));
    await assert.rejects(
      () => api.createConversation(),
      (error) => error instanceof CoreApiError && error.status === 409 && error.code === "IDENTITY_NOT_ACTIVE"
    );
  });
});
