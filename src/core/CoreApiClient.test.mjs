import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CoreApiClient, CoreApiError } from "./CoreApiClient.ts";

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("CoreApiClient", () => {
  it("pairs with the stable Web terminal identity and relies on the HttpOnly cookie", async () => {
    const calls = [];
    const client = new CoreApiClient("https://guifen.example.test", async (url, init) => {
      calls.push({ url: String(url), init });
      return jsonResponse(201, { device: {
        id: "device-1", deviceName: "Admin approved browser", scopes: ["dialogue:read", "dialogue:write"],
        createdAt: "2026-01-01T00:00:00.000Z", lastUsedAt: null, expiresAt: "2027-01-01T00:00:00.000Z"
      } });
    });

    const terminalId = "guifen-web-123e4567-e89b-42d3-a456-426614174000";
    const result = await client.pair("A".repeat(32), terminalId);
    assert.equal(result.device.id, "device-1");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://guifen.example.test/core/v1/pair");
    assert.equal(calls[0].init.credentials, "include");
    assert.equal(calls[0].init.cache, "no-store");
    assert.equal(calls[0].init.headers.get("authorization"), null);
    assert.deepEqual(JSON.parse(calls[0].init.body), {
      protocolVersion: 1,
      terminalId,
      terminalType: "web",
      platform: "browser",
      capabilities: ["dialogue"],
      pairingCode: "A".repeat(32)
    });
  });

  it("renames a conversation through the authenticated Core title endpoint", async () => {
    let call;
    const conversation = {
      id: "conversation-1", title: "新的标题", status: "active",
      createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:01.000Z",
    };
    const client = new CoreApiClient("https://guifen.example.test", async (url, init) => {
      call = { url: String(url), init };
      return jsonResponse(200, { conversation });
    });
    const result = await client.renameConversation("conversation/1", "新的标题");
    assert.equal(result.conversation.title, "新的标题");
    assert.equal(call.url, "https://guifen.example.test/core/v1/conversations/conversation%2F1/title");
    assert.equal(call.init.method, "PATCH");
    assert.deepEqual(JSON.parse(call.init.body), { title: "新的标题" });
    assert.equal(call.init.credentials, "include");
    assert.equal(call.init.cache, "no-store");
  });

  it("uses the non-sensitive Core connectivity probe independently of device authentication", async () => {
    let requestUrl;
    const client = new CoreApiClient("https://guifen.example.test", async input => {
      requestUrl = String(input);
      return jsonResponse(200, { service: "guifen-core", status: "reachable", apiVersion: 1 });
    });
    const result = await client.getConnectivity();
    assert.equal(requestUrl, "https://guifen.example.test/core/v1/connectivity");
    assert.equal(result.status, "reachable");
  });

  it("preserves the global receiver when invoking a native-style fetch function", async () => {
    let observedThis;
    const nativeStyleFetch = async function (input) {
      observedThis = this;
      assert.equal(String(input), "https://guifen.example.test/core/v1/connectivity");
      return jsonResponse(200, { service: "guifen-core", status: "reachable", apiVersion: 1 });
    };
    const client = new CoreApiClient("https://guifen.example.test", nativeStyleFetch);
    await client.getConnectivity();
    assert.equal(observedThis, globalThis);
  });

  it("reads the server-declared status-query capability without guessing event resume", async () => {
    let url;
    const client = new CoreApiClient("https://guifen.example.test", async input => {
      url = String(input);
      return jsonResponse(200, {
        apiVersion: 1,
        backendProtocol: {
          mode: "request-id", protocolVersion: 1, idempotency: true,
          statusQuery: true, eventResume: false
        },
        statusSemantics: {
          notFound: "unknown", indeterminate: "unknown",
          completedIncludesAssistantMessage: true
        }
      });
    });
    const capabilities = await client.getCapabilities();
    assert.equal(url, "https://guifen.example.test/core/v1/capabilities");
    assert.equal(capabilities.backendProtocol.statusQuery, true);
    assert.equal(capabilities.backendProtocol.eventResume, false);
    assert.equal(capabilities.statusSemantics.notFound, "unknown");
  });

  it("sends messages with requestId and keeps indeterminate results explicit", async () => {
    let call;
    const client = new CoreApiClient("https://guifen.example.test", async (url, init) => {
      call = { url: String(url), init };
      return jsonResponse(202, {
        turn: {
          id: "turn-1", conversationId: "conversation-1", requestId: "request-1",
          status: "indeterminate", errorCode: "MODEL_UNKNOWN",
          createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:01.000Z", completedAt: null
        },
        assistantMessage: null
      });
    });

    const result = await client.sendMessage("conversation-1", "request-1", "你好");
    assert.equal(call.url, "https://guifen.example.test/core/v1/conversations/conversation-1/messages");
    assert.deepEqual(JSON.parse(call.init.body), { requestId: "request-1", content: "你好" });
    assert.equal(result.turn.status, "indeterminate");
    assert.equal(result.assistantMessage, null);
  });

  it("surfaces structured API errors without leaking request payloads", async () => {
    const client = new CoreApiClient("https://guifen.example.test", async () =>
      jsonResponse(409, { error: "IDENTITY_NOT_ACTIVE" }));
    await assert.rejects(
      client.createConversation(),
      error => error instanceof CoreApiError &&
        error.status === 409 && error.code === "IDENTITY_NOT_ACTIVE"
    );
  });

  it("classifies browser fetch rejection without exposing the underlying error", async () => {
    const client = new CoreApiClient("https://guifen.example.test", async () => {
      throw new TypeError("Failed to fetch");
    });
    await assert.rejects(
      client.getRequest("request-1"),
      error => error instanceof CoreApiError &&
        error.status === 0 && error.code === "CORE_FETCH_REJECTED" &&
        error.path === "/core/v1/requests/request-1" &&
        !error.message.includes("Failed to fetch")
    );
  });

  it("classifies aborted and unexpected fetch failures separately", async () => {
    const aborted = new CoreApiClient("https://guifen.example.test", async () => {
      throw new DOMException("aborted", "AbortError");
    });
    await assert.rejects(
      aborted.getRequest("request-1"),
      error => error instanceof CoreApiError &&
        error.status === 0 && error.code === "CORE_REQUEST_ABORTED" &&
        error.path === "/core/v1/requests/request-1"
    );

    const unexpected = new CoreApiClient("https://guifen.example.test", async () => {
      throw new Error("private transport detail");
    });
    await assert.rejects(
      unexpected.getRequest("request-1"),
      error => error instanceof CoreApiError &&
        error.status === 0 && error.code === "CORE_FETCH_FAILED" &&
        error.path === "/core/v1/requests/request-1" &&
        !error.message.includes("private transport detail")
    );
  });

  it("requests Core conversation history with an encoded ID, bounded page size and optional cursor", async () => {
    const calls = [];
    const client = new CoreApiClient("https://guifen.example.test", async (url, init) => {
      calls.push({ url: String(url), init });
      return jsonResponse(200, { messages: [] });
    });

    await client.getMessages("conversation/with spaces");
    await client.getMessages("conversation-2", 25, 81);

    assert.equal(
      calls[0].url,
      "https://guifen.example.test/core/v1/conversations/conversation%2Fwith%20spaces/messages?limit=100",
    );
    assert.equal(calls[0].init.method, "GET");
    assert.equal(calls[0].init.credentials, "include");
    assert.equal(calls[0].init.cache, "no-store");
    assert.equal(calls[0].init.redirect, "error");
    assert.equal(calls[0].init.body, undefined);

    const secondUrl = new URL(calls[1].url);
    assert.equal(secondUrl.pathname, "/core/v1/conversations/conversation-2/messages");
    assert.equal(secondUrl.searchParams.get("limit"), "25");
    assert.equal(secondUrl.searchParams.get("beforeSequence"), "81");
  });


  it("posts an explicit abandon-delivery disposition without exposing or changing device credentials", async () => {
    const calls = [];
    const disposition = {
      id: "disposition-1", turnId: "turn-1", action: "abandon_delivery",
      reason: "不再等待", createdAt: "2026-12-20T00:00:00.000Z",
    };
    const client = new CoreApiClient("https://guifen.example.test", async (url, init) => {
      calls.push({ url: String(url), init });
      return jsonResponse(200, { deliveryDisposition: disposition });
    });
    const result = await client.abandonDelivery("request/1", "不再等待");
    assert.deepEqual(result.deliveryDisposition, disposition);
    assert.equal(calls[0].url, "https://guifen.example.test/core/v1/requests/request%2F1/disposition");
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].init.credentials, "include");
    assert.equal(calls[0].init.cache, "no-store");
    assert.deepEqual(JSON.parse(calls[0].init.body), {
      action: "abandon_delivery", reason: "不再等待",
    });
    assert.equal(calls[0].init.headers.get("authorization"), null);
  });

  it("rejects non-origin base URLs and insecure remote origins", () => {
    assert.throws(() => new CoreApiClient("https://example.test/path"), /CORE_API_BASE_MUST_BE_ORIGIN/);
    assert.throws(() => new CoreApiClient("http://example.test"), /CORE_API_HTTPS_REQUIRED/);
  });
});
