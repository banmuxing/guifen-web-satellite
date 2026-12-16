import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isCoreUnauthorized,
  loadCoreSession,
} from "./CoreSessionBootstrap.ts";

describe("Core session bootstrap", () => {
  it("stops after /me returns 401 and does not request authenticated capabilities", async () => {
    const calls = [];
    const unauthorized = { status: 401, code: "DEVICE_AUTH_REQUIRED" };
    const api = {
      async getMe() {
        calls.push("me");
        throw unauthorized;
      },
      async getCapabilities() {
        calls.push("capabilities");
        throw new Error("must not be called");
      },
    };

    await assert.rejects(loadCoreSession(api), error => error === unauthorized);
    assert.deepEqual(calls, ["me"]);
    assert.equal(isCoreUnauthorized(unauthorized), true);
  });

  it("requests capabilities only after /me authenticates successfully", async () => {
    const calls = [];
    const device = {
      id: "device-1",
      deviceName: "Approved browser",
      scopes: ["dialogue:read", "dialogue:write"],
      createdAt: "2026-01-01T00:00:00.000Z",
      lastUsedAt: null,
      expiresAt: "2027-01-01T00:00:00.000Z",
    };
    const capabilities = {
      apiVersion: 1,
      backendProtocol: {
        mode: "request-id",
        protocolVersion: 1,
        idempotency: true,
        statusQuery: true,
        eventResume: false,
      },
      statusSemantics: {
        notFound: "unknown",
        indeterminate: "unknown",
        completedIncludesAssistantMessage: true,
      },
    };
    const api = {
      async getMe() {
        calls.push("me");
        return { device };
      },
      async getCapabilities() {
        calls.push("capabilities");
        return capabilities;
      },
    };

    const result = await loadCoreSession(api);
    assert.deepEqual(calls, ["me", "capabilities"]);
    assert.equal(result.device, device);
    assert.equal(result.capabilities, capabilities);
  });

  it("preserves a capabilities failure after successful authentication", async () => {
    const failure = { status: 503, code: "CORE_UNAVAILABLE" };
    const api = {
      async getMe() {
        return { device: {} };
      },
      async getCapabilities() {
        throw failure;
      },
    };

    await assert.rejects(loadCoreSession(api), error => error === failure);
    assert.equal(isCoreUnauthorized(failure), false);
  });

  it("recognizes an unauthorized API error by its HTTP status without instanceof", () => {
    assert.equal(isCoreUnauthorized({ status: 401, code: "DEVICE_AUTH_REQUIRED" }), true);
    assert.equal(isCoreUnauthorized(new Error("unauthorized")), false);
    assert.equal(isCoreUnauthorized({ status: 403, code: "DEVICE_SCOPE_REQUIRED" }), false);
    assert.equal(isCoreUnauthorized(null), false);
  });
});
