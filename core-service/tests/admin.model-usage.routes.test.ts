import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { buildApp } from "../src/app.js";
import { openDatabase } from "../src/database.js";
import { DeviceService } from "../src/device/device.service.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";

const directories: string[] = [];
const origin = "http://127.0.0.1:8788";
const password = "local-only-admin-password";

function setup() {
  const directory = mkdtempSync(join(tmpdir(), "guifen-model-usage-"));
  directories.push(directory);
  const databasePath = join(directory, "core.sqlite");
  const database = openDatabase(databasePath);
  const devices = new DeviceService(database);
  const principalId = devices.provisionPrincipal({ actorType: "user", actorId: "test-bootstrap" });
  database.close();
  return { app: buildApp({ databasePath, logger: false }), databasePath, principalId };
}

function localHeaders(extra: Record<string, string> = {}) {
  return { host: "127.0.0.1:8788", origin, ...extra };
}

function seedInvocation(databasePath: string, principalId: string, suffix: string, values: {
  status: "completed" | "failed" | "indeterminate" | "pending";
  createdAt: string; input?: number | null; output?: number | null; total?: number | null;
  cacheHit?: number | null; cacheMiss?: number | null; reasoning?: number | null;
}) {
  const database = openDatabase(databasePath);
  const dialogue = new DialogueService(database);
  const conversation = dialogue.createConversation(principalId);
  const accepted = dialogue.acceptUserMessage(principalId, conversation.id, "usage-" + suffix, "isolated test prompt");
  database.prepare(`
    INSERT INTO model_invocations (
      id, principal_id, conversation_id, turn_id, request_id, status,
      input_tokens, output_tokens, total_tokens, cache_hit_input_tokens,
      cache_miss_input_tokens, reasoning_tokens, duration_ms,
      identity_version, identity_content_hash, projection_version, projection_hash,
      memory_context_refs_json, memory_context_policy_version, created_at, completed_at,
      provider, model
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, '[]', 0, ?, ?, ?, ?)
  `).run(
    "invocation-" + suffix, principalId, conversation.id, accepted.turn.id, "usage-" + suffix,
    values.status, values.input ?? null, values.output ?? null, values.total ?? null,
    values.cacheHit ?? null, values.cacheMiss ?? null, values.reasoning ?? null,
    values.status === "completed" ? 1250 : null,
    "a".repeat(64), "b".repeat(64), values.createdAt,
    values.status === "pending" ? null : values.createdAt,
    values.status === "completed" ? "deepseek" : null,
    values.status === "completed" ? "deepseek-chat" : null
  );
  database.close();
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("Core model usage read-only administration", () => {
  it("requires LAN admin authentication and preserves unknown usage instead of counting it as zero", async () => {
    const state = setup();
    seedInvocation(state.databasePath, state.principalId, "known", {
      status: "completed", createdAt: "2026-12-10T12:00:00.000Z",
      input: 100, output: 20, total: 120, cacheHit: 40, cacheMiss: 60, reasoning: 5
    });
    seedInvocation(state.databasePath, state.principalId, "unknown", {
      status: "failed", createdAt: "2026-12-11T12:00:00.000Z"
    });

    const unauthorized = await state.app.inject({
      method: "GET", url: "/admin/api/model/usage",
      headers: localHeaders(), remoteAddress: "127.0.0.1"
    });
    assert.equal(unauthorized.statusCode, 401);

    const session = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: localHeaders(), remoteAddress: "127.0.0.1", payload: { password }
    });
    assert.equal(session.statusCode, 200);
    const cookie = (session.headers["set-cookie"] as string).split(";")[0]!;
    const response = await state.app.inject({
      method: "GET", url: "/admin/api/model/usage",
      headers: localHeaders({ cookie }), remoteAddress: "127.0.0.1"
    });
    assert.equal(response.statusCode, 200);
    const data = response.json();
    assert.equal(data.summary.invocationCount, 2);
    assert.deepEqual(data.summary.status, { completed: 1, failed: 1, indeterminate: 0, pending: 0 });
    assert.deepEqual(data.summary.inputTokens, {
      knownTotal: 100, knownRecords: 1, unknownRecords: 1,
      meaning: "输入 Token 总量；缓存命中/未命中是其细分，不可重复相加。"
    });
    assert.deepEqual(data.summary.outputTokens, {
      knownTotal: 20, knownRecords: 1, unknownRecords: 1, meaning: "输出 Token 总量。"
    });
    assert.deepEqual(data.summary.cacheHitInputTokens, {
      knownTotal: 40, knownRecords: 1, unknownRecords: 1, meaning: "输入 Token 的缓存命中细分。"
    });
    assert.equal(data.byProviderModel.length, 2);
    assert.ok(data.byProviderModel.some((row: { provider: string }) => row.provider === "deepseek"));
    assert.ok(data.byProviderModel.some((row: { provider: string }) => row.provider === "unknown"));
    assert.equal(data.daily.length, 2);
    assert.equal(data.providerReportedSpendAvailable, false);
    assert.equal(data.costEstimate.currency, "CNY");
    assert.equal(data.costEstimate.total.unpricedCalls, 2);
    assert.equal(JSON.stringify(data).includes("isolated test prompt"), false);
    assert.equal(JSON.stringify(data).includes("requestId"), false);
    const legacyAnalytics = await state.app.inject({
      method: "GET", url: "/admin/api/analytics",
      headers: localHeaders({ cookie }), remoteAddress: "127.0.0.1"
    });
    assert.equal(legacyAnalytics.statusCode, 200);
    assert.equal(legacyAnalytics.json().model.inputTokens, 100);
    assert.equal(legacyAnalytics.json().model.inputTokensKnown, 1);
    assert.equal(legacyAnalytics.json().model.inputTokensUnknown, 1);
    await state.app.close();
  });

  it("validates date/status filters and applies inclusive UTC end dates", async () => {
    const state = setup();
    seedInvocation(state.databasePath, state.principalId, "in-range", {
      status: "completed", createdAt: "2026-12-10T23:59:59.000Z", input: 7, output: 3, total: 10
    });
    seedInvocation(state.databasePath, state.principalId, "out-range", {
      status: "completed", createdAt: "2026-12-11T00:00:00.000Z", input: 9, output: 1, total: 10
    });
    const session = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: localHeaders(), remoteAddress: "127.0.0.1", payload: { password }
    });
    const cookie = (session.headers["set-cookie"] as string).split(";")[0]!;
    const invalid = await state.app.inject({
      method: "GET", url: "/admin/api/model/usage?from=2026-02-30",
      headers: localHeaders({ cookie }), remoteAddress: "127.0.0.1"
    });
    assert.equal(invalid.statusCode, 400);
    const invalidStatus = await state.app.inject({
      method: "GET", url: "/admin/api/model/usage?status=unknown",
      headers: localHeaders({ cookie }), remoteAddress: "127.0.0.1"
    });
    assert.equal(invalidStatus.statusCode, 400);
    const filtered = await state.app.inject({
      method: "GET", url: "/admin/api/model/usage?from=2026-12-10&to=2026-12-10&status=completed",
      headers: localHeaders({ cookie }), remoteAddress: "127.0.0.1"
    });
    assert.equal(filtered.statusCode, 200);
    assert.equal(filtered.json().summary.invocationCount, 1);
    assert.equal(filtered.json().summary.totalTokens.knownTotal, 10);
    await state.app.close();
  });
});
