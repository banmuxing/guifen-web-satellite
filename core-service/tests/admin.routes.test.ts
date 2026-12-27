import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { buildApp } from "../src/app.js";
import { openDatabase } from "../src/database.js";
import { DeviceService } from "../src/device/device.service.js";
import { MemoryDeletionLedger } from "../src/memory/memory.deletion-ledger.js";
import { MemoryRepository } from "../src/memory/memory.repository.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";
import { TaskPlanRepository } from "../src/planning/task-plan.repository.js";

const directories: string[] = [];
const origin = "http://127.0.0.1:8788";
const password = "local-only-admin-password";

function setup(options: { credentialMasterKey?: Uint8Array } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "guifen-core-admin-"));
  directories.push(directory);
  const databasePath = join(directory, "core.sqlite");
  const database = openDatabase(databasePath);
  const devices = new DeviceService(database);
  const principalId = devices.provisionPrincipal({ actorType: "user", actorId: "test-bootstrap" });
  database.close();
  const app = buildApp({ databasePath, logger: false, credentialMasterKey: options.credentialMasterKey });
  return { app, principalId, databasePath };
}

function localHeaders(extra: Record<string, string> = {}) {
  return {
    host: "127.0.0.1:8788",
    origin,
    ...extra
  };
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("Core LAN administration", () => {
  it("redirects the LAN root URL to the Core management center", async () => {
    const state = setup();
    const response = await state.app.inject({
      method: "GET", url: "/", remoteAddress: "192.168.0.42"
    });
    assert.equal(response.statusCode, 302);
    assert.equal(response.headers.location, "/admin");
    await state.app.close();
  });

  it("denies non-LAN clients before serving the management page or API", async () => {
    const state = setup();
    const page = await state.app.inject({
      method: "GET", url: "/admin", remoteAddress: "203.0.113.20"
    });
    assert.equal(page.statusCode, 403);
    assert.deepEqual(page.json(), { error: "CORE_ADMIN_LAN_ONLY" });

    const api = await state.app.inject({
      method: "GET", url: "/admin/api/session", remoteAddress: "203.0.113.20"
    });
    assert.equal(api.statusCode, 403);
    await state.app.close();
  });

  it("allows clients on the configured Unraid LAN subnet", async () => {
    const state = setup();
    const response = await state.app.inject({
      method: "GET", url: "/admin", remoteAddress: "192.168.0.42"
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.headers["content-type"] as string, /text\/html/);
    await state.app.close();
  });

  it("allows clients on the configured WireGuard home-access subnet", async () => {
    const state = setup();
    const response = await state.app.inject({
      method: "GET", url: "/admin", remoteAddress: "10.100.0.2"
    });
    assert.equal(response.statusCode, 200);
    await state.app.close();
  });

  it("does not allow addresses outside the explicitly trusted WireGuard subnet", async () => {
    const state = setup();
    const response = await state.app.inject({
      method: "GET", url: "/admin", remoteAddress: "10.100.1.2"
    });
    assert.equal(response.statusCode, 403);
    await state.app.close();
  });

  it("does not treat Docker bridge addresses as trusted LAN clients by default", async () => {
    const state = setup();
    const response = await state.app.inject({
      method: "GET", url: "/admin", remoteAddress: "172.20.0.4"
    });
    assert.equal(response.statusCode, 403);
    await state.app.close();
  });

  it("bootstraps one administrator, manages principals and devices, and revokes sessions on logout", async () => {
    const state = setup();
    const session = await state.app.inject({
      method: "GET", url: "/admin/api/session",
      headers: localHeaders(), remoteAddress: "127.0.0.1"
    });
    assert.equal(session.statusCode, 200);
    assert.deepEqual(session.json(), { setupRequired: true, authenticated: false });

    const setupResponse = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: localHeaders(), remoteAddress: "127.0.0.1",
      payload: { password }
    });
    assert.equal(setupResponse.statusCode, 200);
    const cookie = (setupResponse.headers["set-cookie"] as string).split(";")[0]!;
    assert.match(cookie, /^guifen_core_admin=[A-Za-z0-9_-]{43}$/);
    assert.match(setupResponse.headers["set-cookie"] as string, /HttpOnly/);
    assert.match(setupResponse.headers["set-cookie"] as string, /SameSite=Strict/);

    const overview = await state.app.inject({
      method: "GET", url: "/admin/api/overview",
      headers: localHeaders({ cookie }), remoteAddress: "127.0.0.1"
    });
    assert.equal(overview.statusCode, 200);
    assert.equal(overview.json().schemaVersion, 34);
    assert.equal(overview.json().health.status, "ready");

    const principals = await state.app.inject({
      method: "GET", url: "/admin/api/principals",
      headers: localHeaders({ cookie }), remoteAddress: "127.0.0.1"
    });
    assert.equal(principals.statusCode, 200);
    assert.equal(principals.json().principals[0].id, state.principalId);

    const pairing = await state.app.inject({
      method: "POST", url: "/admin/api/principals/" + state.principalId + "/pairing-codes",
      headers: localHeaders({ cookie }), remoteAddress: "127.0.0.1",
      payload: { deviceName: "Test browser", scopes: ["dialogue:read", "dialogue:write"] }
    });
    assert.equal(pairing.statusCode, 201);
    assert.match(pairing.json().pairingCode, /^[A-Za-z0-9_-]{32}$/);

    const db = openDatabase(state.databasePath);
    const stored = db.prepare("SELECT code_hash FROM device_pairing_codes").get() as { code_hash: string };
    assert.notEqual(stored.code_hash, pairing.json().pairingCode);
    assert.equal(stored.code_hash.length, 64);
    db.close();

    const duplicateSetup = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: localHeaders(), remoteAddress: "127.0.0.1",
      payload: { password }
    });
    assert.equal(duplicateSetup.statusCode, 409);

    const logout = await state.app.inject({
      method: "POST", url: "/admin/api/logout",
      headers: localHeaders({ cookie }), remoteAddress: "127.0.0.1"
    });
    assert.equal(logout.statusCode, 204);

    const denied = await state.app.inject({
      method: "GET", url: "/admin/api/principals",
      headers: localHeaders({ cookie }), remoteAddress: "127.0.0.1"
    });
    assert.equal(denied.statusCode, 401);

    const login = await state.app.inject({
      method: "POST", url: "/admin/api/login",
      headers: localHeaders(), remoteAddress: "127.0.0.1",
      payload: { password }
    });
    assert.equal(login.statusCode, 200);
    await state.app.close();
  });

  it("requires the browser Origin on setup and every state-changing admin action", async () => {
    const state = setup();
    const noOrigin = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: { host: "127.0.0.1:8788" }, remoteAddress: "127.0.0.1",
      payload: { password }
    });
    assert.equal(noOrigin.statusCode, 403);
    assert.deepEqual(noOrigin.json(), { error: "CORE_ADMIN_ORIGIN_REJECTED" });
    await state.app.close();
  });

  it("rejects weak passwords and wrong login attempts", async () => {
    const state = setup();
    const weak = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: localHeaders(), remoteAddress: "127.0.0.1",
      payload: { password: "short" }
    });
    assert.equal(weak.statusCode, 400);
    const setupResponse = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: localHeaders(), remoteAddress: "127.0.0.1",
      payload: { password }
    });
    assert.equal(setupResponse.statusCode, 200);
    const wrong = await state.app.inject({
      method: "POST", url: "/admin/api/login",
      headers: localHeaders(), remoteAddress: "127.0.0.1",
      payload: { password: "incorrect-password" }
    });
    assert.equal(wrong.statusCode, 401);
    await state.app.close();
  });
  it("protects growth management APIs, validates provenance, and serves the unified admin UI", async () => {
    const state = setup();
    const unauthorized = await state.app.inject({
      method: "GET", url: "/admin/api/identity",
      headers: localHeaders(), remoteAddress: "127.0.0.1"
    });
    assert.equal(unauthorized.statusCode, 401);

    const setupResponse = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: localHeaders(), remoteAddress: "127.0.0.1",
      payload: { password }
    });
    assert.equal(setupResponse.statusCode, 200);
    const cookie = (setupResponse.headers["set-cookie"] as string).split(";")[0]!;
    const headers = localHeaders({ cookie });

    const page = await state.app.inject({
      method: "GET", url: "/admin",
      headers: { host: "127.0.0.1:8788" }, remoteAddress: "127.0.0.1"
    });
    assert.equal(page.statusCode, 200);
    assert.match(page.body, /Identity 人格版本/);
    assert.match(page.body, /Memory 记忆列表/);
    assert.match(page.body, /成长数据中心/);
    assert.match(page.body, /统一成长时间线/);

    const identity = await state.app.inject({
      method: "GET", url: "/admin/api/identity",
      headers, remoteAddress: "127.0.0.1"
    });
    assert.equal(identity.statusCode, 200);
    assert.equal(identity.json().current, null);
    assert.equal(identity.json().versions[0].status, "draft");

    const wrongHash = await state.app.inject({
      method: "POST", url: "/admin/api/identity/1/review",
      headers, remoteAddress: "127.0.0.1",
      payload: { expectedHash: "0".repeat(64), confirmation: "REVIEW v1" }
    });
    assert.equal(wrongHash.statusCode, 409);
    assert.equal(wrongHash.json().error, "IDENTITY_CONTENT_HASH_CONFIRMATION_MISMATCH");

    const memoryList = await state.app.inject({
      method: "GET", url: "/admin/api/memories?principalId=" + state.principalId,
      headers, remoteAddress: "127.0.0.1"
    });
    assert.equal(memoryList.statusCode, 200);
    assert.equal(memoryList.json().count, 0);

    const analytics = await state.app.inject({
      method: "GET", url: "/admin/api/analytics?principalId=" + state.principalId,
      headers, remoteAddress: "127.0.0.1"
    });
    assert.equal(analytics.statusCode, 200);
    assert.match(analytics.json().metricPolicy, /不计算或生成成长评分/);

    const timeline = await state.app.inject({
      method: "GET", url: "/admin/api/timeline?principalId=" + state.principalId,
      headers, remoteAddress: "127.0.0.1"
    });
    assert.equal(timeline.statusCode, 200);

    const created = await state.app.inject({
      method: "POST", url: "/admin/api/growth-events",
      headers, remoteAddress: "127.0.0.1",
      payload: {
        principalId: state.principalId,
        eventType: "preference_formed",
        subject: "开源硬件",
        summary: "桂芬儿开始对开源硬件产生兴趣。",
        evidenceKind: "dialogue_message",
        evidenceRef: "not-a-real-message",
        occurredAt: new Date().toISOString()
      }
    });
    assert.equal(created.statusCode, 201);
    assert.equal(created.json().event.verificationStatus, "unverified");

    const verify = await state.app.inject({
      method: "POST", url: "/admin/api/growth-events/" + created.json().event.id + "/verify",
      headers, remoteAddress: "127.0.0.1",
      payload: { confirmation: "VERIFY GROWTH EVENT " + created.json().event.id }
    });
    assert.equal(verify.statusCode, 409);
    assert.equal(verify.json().error, "GROWTH_EVIDENCE_NOT_FOUND_OR_NOT_OWNED_OR_NOT_COMPLETED_USER_MESSAGE");

    const events = await state.app.inject({
      method: "GET", url: "/admin/api/growth-events?principalId=" + state.principalId,
      headers, remoteAddress: "127.0.0.1"
    });
    assert.equal(events.statusCode, 200);
    assert.equal(events.json().events[0].actorType, "agent");
    assert.equal(events.json().events[0].actorId, "guifen");
    const unifiedTimeline = await state.app.inject({
      method: "GET", url: "/admin/api/timeline?principalId=" + state.principalId,
      headers, remoteAddress: "127.0.0.1"
    });
    assert.equal(unifiedTimeline.statusCode, 200);
    assert.equal(unifiedTimeline.json().schemaVersion, 1);
    const growthEvent = unifiedTimeline.json().events.find((event: { eventType: string }) => event.eventType === "growth.preference_formed");
    assert.ok(growthEvent);
    assert.equal(growthEvent.visibility, "admin_only");
    assert.equal(growthEvent.redactionState, "none");
    assert.equal(growthEvent.evidenceRefs[0].ref, "not-a-real-message");
    assert.equal(events.json().events[0].verificationStatus, "unverified");

    const pairing = await state.app.inject({
      method: "POST", url: "/admin/api/principals/" + state.principalId + "/pairing-codes",
      headers, remoteAddress: "127.0.0.1",
      payload: {
        deviceName: "Memory delete permission test",
        scopes: ["dialogue:read", "dialogue:write", "memory:read", "memory:delete"]
      }
    });
    assert.equal(pairing.statusCode, 201);

    await state.app.close();
  });


  it("requires exact hash and explicit confirmation for identity activation through the admin API", async () => {
    const state = setup();
    const setupResponse = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: localHeaders(), remoteAddress: "127.0.0.1",
      payload: { password }
    });
    assert.equal(setupResponse.statusCode, 200);
    const cookie = (setupResponse.headers["set-cookie"] as string).split(";")[0]!;
    const headers = localHeaders({ cookie });

    const before = await state.app.inject({
      method: "GET", url: "/admin/api/identity",
      headers, remoteAddress: "127.0.0.1"
    });
    assert.equal(before.statusCode, 200);
    assert.equal(before.json().current, null);
    const draft = before.json().versions.find((version: { version: number }) => version.version === 1);
    assert.ok(draft);
    assert.equal(draft.status, "draft");
    assert.match(draft.contentHash, /^[a-f0-9]{64}$/);

    const activationBeforeReview = await state.app.inject({
      method: "POST", url: "/admin/api/identity/1/activate",
      headers, remoteAddress: "127.0.0.1",
      payload: { expectedHash: draft.contentHash, confirmation: "ACTIVATE v1" }
    });
    assert.equal(activationBeforeReview.statusCode, 409);
    assert.equal(activationBeforeReview.json().error, "IDENTITY_INVALID_STATUS_TRANSITION");

    const wrongReviewHash = await state.app.inject({
      method: "POST", url: "/admin/api/identity/1/review",
      headers, remoteAddress: "127.0.0.1",
      payload: { expectedHash: "0".repeat(64), confirmation: "REVIEW v1" }
    });
    assert.equal(wrongReviewHash.statusCode, 409);
    assert.equal(wrongReviewHash.json().error, "IDENTITY_CONTENT_HASH_CONFIRMATION_MISMATCH");

    const reviewed = await state.app.inject({
      method: "POST", url: "/admin/api/identity/1/review",
      headers, remoteAddress: "127.0.0.1",
      payload: { expectedHash: draft.contentHash, confirmation: "REVIEW v1" }
    });
    assert.equal(reviewed.statusCode, 200);
    assert.equal(reviewed.json().version.status, "review");

    const wrongActivationHash = await state.app.inject({
      method: "POST", url: "/admin/api/identity/1/activate",
      headers, remoteAddress: "127.0.0.1",
      payload: { expectedHash: "0".repeat(64), confirmation: "ACTIVATE v1" }
    });
    assert.equal(wrongActivationHash.statusCode, 409);
    assert.equal(wrongActivationHash.json().error, "IDENTITY_CONTENT_HASH_CONFIRMATION_MISMATCH");

    const wrongConfirmation = await state.app.inject({
      method: "POST", url: "/admin/api/identity/1/activate",
      headers, remoteAddress: "127.0.0.1",
      payload: { expectedHash: draft.contentHash, confirmation: "ACTIVATE v2" }
    });
    assert.equal(wrongConfirmation.statusCode, 400);
    assert.equal(wrongConfirmation.json().error, "IDENTITY_ACTIVATION_CONFIRMATION_REQUIRED");

    const activated = await state.app.inject({
      method: "POST", url: "/admin/api/identity/1/activate",
      headers, remoteAddress: "127.0.0.1",
      payload: { expectedHash: draft.contentHash, confirmation: "ACTIVATE v1" }
    });
    assert.equal(activated.statusCode, 200);
    assert.equal(activated.json().version.status, "active");
    assert.equal(activated.json().version.contentHash, draft.contentHash);
    assert.equal(activated.json().current.version, 1);

    const after = await state.app.inject({
      method: "GET", url: "/admin/api/identity",
      headers, remoteAddress: "127.0.0.1"
    });
    assert.equal(after.statusCode, 200);
    assert.equal(after.json().current.version, 1);
    assert.ok(after.json().events.some((event: { eventType: string; versionId: string }) =>
      event.eventType === "activated" && event.versionId === draft.id
    ));

    await state.app.close();
  });


  it("creates a rollback draft from an archived identity without changing the active identity", async () => {
    const state = setup();
    const setupResponse = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: localHeaders(), remoteAddress: "127.0.0.1",
      payload: { password }
    });
    assert.equal(setupResponse.statusCode, 200);
    const cookie = (setupResponse.headers["set-cookie"] as string).split(";")[0]!;
    const headers = localHeaders({ cookie });

    const initial = await state.app.inject({
      method: "GET", url: "/admin/api/identity",
      headers, remoteAddress: "127.0.0.1"
    });
    const v1 = initial.json().versions.find((version: { version: number }) => version.version === 1);
    assert.ok(v1);

    const reviewV1 = await state.app.inject({
      method: "POST", url: "/admin/api/identity/1/review",
      headers, remoteAddress: "127.0.0.1",
      payload: { expectedHash: v1.contentHash, confirmation: "REVIEW v1" }
    });
    assert.equal(reviewV1.statusCode, 200);

    const activateV1 = await state.app.inject({
      method: "POST", url: "/admin/api/identity/1/activate",
      headers, remoteAddress: "127.0.0.1",
      payload: { expectedHash: v1.contentHash, confirmation: "ACTIVATE v1" }
    });
    assert.equal(activateV1.statusCode, 200);

    const createV2 = await state.app.inject({
      method: "POST", url: "/admin/api/identity/drafts",
      headers, remoteAddress: "127.0.0.1",
      payload: { document: v1.document, summary: "Create a second version for rollback route coverage." }
    });
    assert.equal(createV2.statusCode, 201);
    const v2 = createV2.json().version;

    const reviewV2 = await state.app.inject({
      method: "POST", url: "/admin/api/identity/2/review",
      headers, remoteAddress: "127.0.0.1",
      payload: { expectedHash: v2.contentHash, confirmation: "REVIEW v2" }
    });
    assert.equal(reviewV2.statusCode, 200);

    const activateV2 = await state.app.inject({
      method: "POST", url: "/admin/api/identity/2/activate",
      headers, remoteAddress: "127.0.0.1",
      payload: { expectedHash: v2.contentHash, confirmation: "ACTIVATE v2" }
    });
    assert.equal(activateV2.statusCode, 200);

    const wrongHash = await state.app.inject({
      method: "POST", url: "/admin/api/identity/1/rollback-draft",
      headers, remoteAddress: "127.0.0.1",
      payload: { expectedHash: "0".repeat(64), confirmation: "ROLLBACK DRAFT FROM v1" }
    });
    assert.equal(wrongHash.statusCode, 409);
    assert.equal(wrongHash.json().error, "IDENTITY_CONTENT_HASH_CONFIRMATION_MISMATCH");

    const wrongConfirmation = await state.app.inject({
      method: "POST", url: "/admin/api/identity/1/rollback-draft",
      headers, remoteAddress: "127.0.0.1",
      payload: { expectedHash: v1.contentHash, confirmation: "ROLLBACK DRAFT FROM v2" }
    });
    assert.equal(wrongConfirmation.statusCode, 400);
    assert.equal(wrongConfirmation.json().error, "IDENTITY_ROLLBACK_CONFIRMATION_REQUIRED");

    const rollback = await state.app.inject({
      method: "POST", url: "/admin/api/identity/1/rollback-draft",
      headers, remoteAddress: "127.0.0.1",
      payload: { expectedHash: v1.contentHash, confirmation: "ROLLBACK DRAFT FROM v1" }
    });
    assert.equal(rollback.statusCode, 201);
    assert.equal(rollback.json().version.version, 3);
    assert.equal(rollback.json().version.status, "draft");
    assert.equal(rollback.json().version.source, "rollback-from-v1");
    assert.deepEqual(rollback.json().version.document, v1.document);

    const after = await state.app.inject({
      method: "GET", url: "/admin/api/identity",
      headers, remoteAddress: "127.0.0.1"
    });
    assert.equal(after.statusCode, 200);
    assert.equal(after.json().current.version, 2);
    assert.equal(after.json().versions.find((version: { version: number }) => version.version === 1).status, "archived");
    assert.equal(after.json().versions.find((version: { version: number }) => version.version === 2).status, "active");
    assert.equal(after.json().versions.find((version: { version: number }) => version.version === 3).status, "draft");
    assert.ok(after.json().events.some((event: { eventType: string }) => event.eventType === "rolled_back"));

    await state.app.close();
  });


  it("enforces the confirmed Memory lifecycle through the LAN admin HTTP routes and preserves deletion audit without restoring content", async () => {
    const state = setup();
    const seedDatabase = openDatabase(state.databasePath);
    const repository = new MemoryRepository(
      seedDatabase,
      new MemoryDeletionLedger(seedDatabase, join(dirname(state.databasePath), "memory-deletion-ledger.jsonl"))
    );
    const now = new Date().toISOString();
    const createProposed = (suffix: string, content: string) => repository.createProposedMemory({
      principalId: state.principalId,
      memoryType: "preference",
      sensitivity: "ordinary",
      content,
      confidence: 0.8,
      importance: 70,
      changeReason: "isolated LAN admin lifecycle test",
      sources: [{
        sourceKind: "user_explicit",
        sourceType: "core_event",
        sourceRef: "admin-memory-test-" + suffix,
        sourceCapturedAt: now,
        extractionMethod: "isolated-admin-route-test"
      }]
    });
    const first = createProposed("first", "临时测试记忆：原始偏好内容");
    const second = createProposed("second", "临时测试记忆：待撤回内容");
    seedDatabase.close();

    try {
      const setupResponse = await state.app.inject({
        method: "POST", url: "/admin/api/setup",
        headers: localHeaders(), remoteAddress: "127.0.0.1",
        payload: { password }
      });
      assert.equal(setupResponse.statusCode, 200);
      const cookie = (setupResponse.headers["set-cookie"] as string).split(";")[0]!;
      const headers = localHeaders({ cookie });

      const listed = await state.app.inject({
        method: "GET",
        url: "/admin/api/memories?principalId=" + state.principalId,
        headers, remoteAddress: "127.0.0.1"
      });
      assert.equal(listed.statusCode, 200);
      assert.equal(listed.json().count, 2);
      assert.ok(listed.json().items.every((entry: { item: { status: string } }) => entry.item.status === "proposed"));

      const wrongConfirmation = await state.app.inject({
        method: "POST",
        url: "/admin/api/memories/" + first.item.id + "/confirm",
        headers, remoteAddress: "127.0.0.1",
        payload: { principalId: state.principalId, confirmation: "CONFIRM MEMORY wrong-id" }
      });
      assert.equal(wrongConfirmation.statusCode, 400);
      assert.equal(wrongConfirmation.json().error, "MEMORY_CONFIRMATION_REQUIRED");

      const confirmed = await state.app.inject({
        method: "POST",
        url: "/admin/api/memories/" + first.item.id + "/confirm",
        headers, remoteAddress: "127.0.0.1",
        payload: { principalId: state.principalId, confirmation: "CONFIRM MEMORY " + first.item.id }
      });
      assert.equal(confirmed.statusCode, 200);
      assert.equal(confirmed.json().memory.item.status, "active");
      assert.equal(confirmed.json().memory.currentVersion.confirmationState, "user_confirmed");

      const corrected = await state.app.inject({
        method: "PATCH",
        url: "/admin/api/memories/" + first.item.id,
        headers, remoteAddress: "127.0.0.1",
        payload: {
          principalId: state.principalId,
          content: "临时测试记忆：修正后的偏好内容",
          reason: "隔离测试验证纠正会追加版本",
          confirmation: "CORRECT MEMORY " + first.item.id
        }
      });
      assert.equal(corrected.statusCode, 200);
      assert.equal(corrected.json().memory.currentVersion.content, "临时测试记忆：修正后的偏好内容");
      assert.equal(corrected.json().memory.currentVersion.versionNo, 3);

      const secondRetracted = await state.app.inject({
        method: "POST",
        url: "/admin/api/memories/" + second.item.id + "/retract",
        headers, remoteAddress: "127.0.0.1",
        payload: { principalId: state.principalId, confirmation: "RETRACT MEMORY " + second.item.id }
      });
      assert.equal(secondRetracted.statusCode, 200);
      assert.equal(secondRetracted.json().memory.status, "retracted");

      const deleted = await state.app.inject({
        method: "DELETE",
        url: "/admin/api/memories/" + first.item.id,
        headers, remoteAddress: "127.0.0.1",
        payload: {
          principalId: state.principalId,
          reasonCode: "ISOLATED_TEST_DELETE",
          confirmation: "DELETE MEMORY " + first.item.id
        }
      });
      assert.equal(deleted.statusCode, 200);
      assert.equal(deleted.json().result.deleted, true);
      assert.ok(deleted.json().deletionAudit.length > 0);

      const deletedDetail = await state.app.inject({
        method: "GET",
        url: "/admin/api/memories/" + first.item.id + "?principalId=" + state.principalId,
        headers, remoteAddress: "127.0.0.1"
      });
      assert.equal(deletedDetail.statusCode, 200);
      assert.equal(deletedDetail.json().deleted, true);
      assert.equal(deletedDetail.json().memory, null);
      assert.deepEqual(deletedDetail.json().versions, []);
      assert.deepEqual(deletedDetail.json().events, []);
      assert.ok(deletedDetail.json().deletionAudit.length > 0);
      assert.equal(JSON.stringify(deletedDetail.json()).includes("修正后的偏好内容"), false);

      const remaining = await state.app.inject({
        method: "GET",
        url: "/admin/api/memories?principalId=" + state.principalId,
        headers, remoteAddress: "127.0.0.1"
      });
      assert.equal(remaining.statusCode, 200);
      assert.equal(remaining.json().count, 1);
      assert.equal(remaining.json().items[0].item.id, second.item.id);
      assert.equal(remaining.json().items[0].item.status, "retracted");
    } finally {
      await state.app.close();
    }
  });

});


describe("Core management navigation", () => {
  it("groups growth pages under one expandable navigation entry", async () => {
    const state = setup();
    const response = await state.app.inject({
      method: "GET", url: "/admin", remoteAddress: "192.168.0.42"
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /aria-label="Core 管理导航"/);
    assert.match(response.body, /<details class="nav-group" id="growthNavGroup">/);
    assert.match(response.body, /data-page="analytics">成长数据/);
    assert.match(response.body, /data-page="timeline">成长时间线/);
    assert.match(response.body, /data-page="growth">成长事件/);
    assert.match(response.body, /function showPage\(name\)/);
    assert.match(response.body, /growthNavGroup/);
    await state.app.close();
  });

  it("does not claim that the current management center only supports device management", async () => {
    const state = setup();
    const response = await state.app.inject({
      method: "GET", url: "/admin", remoteAddress: "192.168.0.42"
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /统一管理身份、记忆、成长、设备与审计/);
    assert.doesNotMatch(response.body, /当前版本仅提供设备管理/);
    await state.app.close();
  });
});


describe("Core model center UI", () => {
  it("shows provider credential controls without embedding or displaying secrets", async () => {
    const state = setup();
    const response = await state.app.inject({
      method: "GET", url: "/admin", headers: localHeaders(), remoteAddress: "127.0.0.1"
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /data-page="model"/);
    assert.match(response.body, /id="modelCredentialForm"/);
    assert.match(response.body, /id="modelApiKey" type="password"/);
    assert.match(response.body, /id="deleteModelCredential"/);
    assert.match(response.body, /保存、替换或删除密钥都不会触发模型调用/);
    assert.doesNotMatch(response.body, /sk-[A-Za-z0-9]{20,}/);
    await state.app.close();
  });
});

describe("Core model provider credential administration", () => {
  it("stores a provider key encrypted and never returns secret material", async () => {
    const masterKey = Buffer.from("0123456789abcdef0123456789abcdef", "utf8");
    const state = setup({ credentialMasterKey: masterKey });
    const unauthorized = await state.app.inject({
      method: "GET", url: "/admin/api/model/providers",
      headers: localHeaders(), remoteAddress: "127.0.0.1"
    });
    assert.equal(unauthorized.statusCode, 401);

    const setupResponse = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: localHeaders(), remoteAddress: "127.0.0.1",
      payload: { password }
    });
    assert.equal(setupResponse.statusCode, 200);
    const cookie = (setupResponse.headers["set-cookie"] as string).split(";")[0]!;
    const headers = localHeaders({ cookie });

    const listed = await state.app.inject({
      method: "GET", url: "/admin/api/model/providers",
      headers, remoteAddress: "127.0.0.1"
    });
    assert.equal(listed.statusCode, 200);
    assert.equal(listed.json().masterKeyAvailable, true);
    assert.equal(listed.json().providers[0].configured, false);

    const secret = "test-provider-key-never-return-this";
    const saved = await state.app.inject({
      method: "PUT", url: "/admin/api/model/providers/deepseek/credential",
      headers, remoteAddress: "127.0.0.1",
      payload: { apiKey: secret }
    });
    assert.equal(saved.statusCode, 200);
    assert.equal(saved.json().provider.configured, true);
    assert.equal(saved.json().provider.credentialAccessible, true);
    assert.equal(JSON.stringify(saved.json()).includes(secret), false);

    const db = openDatabase(state.databasePath);
    const stored = db.prepare("SELECT ciphertext, nonce, auth_tag FROM model_credentials WHERE provider_id = 'deepseek'")
      .get() as { ciphertext: string; nonce: string; auth_tag: string };
    assert.equal(JSON.stringify(stored).includes(secret), false);
    const audit = db.prepare("SELECT action, actor_id FROM model_credential_audits").get() as { action: string; actor_id: string };
    assert.deepEqual(audit, { action: "created", actor_id: "lan-admin" });
    db.close();

    const listedAgain = await state.app.inject({
      method: "GET", url: "/admin/api/model/providers",
      headers, remoteAddress: "127.0.0.1"
    });
    const responseText = JSON.stringify(listedAgain.json());
    assert.equal(listedAgain.json().providers[0].configured, true);
    assert.equal(responseText.includes(secret), false);
    assert.equal(responseText.includes("ciphertext"), false);
    assert.equal(responseText.includes("nonce"), false);

    const deleted = await state.app.inject({
      method: "DELETE", url: "/admin/api/model/providers/deepseek/credential",
      headers, remoteAddress: "127.0.0.1",
      payload: { confirmation: "DELETE PROVIDER KEY" }
    });
    assert.equal(deleted.statusCode, 409);
    assert.equal(deleted.json().error, "CORE_ACTIVE_PROVIDER_CREDENTIAL_REQUIRED");
    const stillConfigured = await state.app.inject({
      method: "GET", url: "/admin/api/model/providers", headers, remoteAddress: "127.0.0.1"
    });
    assert.equal(stillConfigured.json().providers[0].configured, true);
    await state.app.close();
  });

  it("reports credentials as locked and refuses writes when no master key is configured", async () => {
    const state = setup();
    const setupResponse = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: localHeaders(), remoteAddress: "127.0.0.1",
      payload: { password }
    });
    const cookie = (setupResponse.headers["set-cookie"] as string).split(";")[0]!;
    const headers = localHeaders({ cookie });

    const listed = await state.app.inject({
      method: "GET", url: "/admin/api/model/providers",
      headers, remoteAddress: "127.0.0.1"
    });
    assert.equal(listed.statusCode, 200);
    assert.equal(listed.json().masterKeyAvailable, false);
    assert.equal(listed.json().providers[0].configured, false);
    assert.equal(listed.json().providers[0].credentialAccessible, false);

    const saved = await state.app.inject({
      method: "PUT", url: "/admin/api/model/providers/deepseek/credential",
      headers, remoteAddress: "127.0.0.1",
      payload: { apiKey: "must-not-be-stored" }
    });
    assert.equal(saved.statusCode, 503);
    assert.deepEqual(saved.json(), { error: "CORE_CREDENTIAL_MASTER_KEY_UNAVAILABLE" });
    await state.app.close();
  });

  it("rejects unsupported providers, empty keys, and unconfirmed deletion", async () => {
    const state = setup({ credentialMasterKey: Buffer.from("0123456789abcdef0123456789abcdef", "utf8") });
    const setupResponse = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: localHeaders(), remoteAddress: "127.0.0.1",
      payload: { password }
    });
    const cookie = (setupResponse.headers["set-cookie"] as string).split(";")[0]!;
    const headers = localHeaders({ cookie });

    const unsupported = await state.app.inject({
      method: "PUT", url: "/admin/api/model/providers/unknown/credential",
      headers, remoteAddress: "127.0.0.1",
      payload: { apiKey: "secret" }
    });
    assert.equal(unsupported.statusCode, 404);

    const empty = await state.app.inject({
      method: "PUT", url: "/admin/api/model/providers/deepseek/credential",
      headers, remoteAddress: "127.0.0.1",
      payload: { apiKey: "   " }
    });
    assert.equal(empty.statusCode, 400);

    const unconfirmed = await state.app.inject({
      method: "DELETE", url: "/admin/api/model/providers/deepseek/credential",
      headers, remoteAddress: "127.0.0.1",
      payload: { confirmation: "yes" }
    });
    assert.equal(unconfirmed.statusCode, 400);
    await state.app.close();
  });
});
  it("keeps task plan inspection and state transitions behind LAN admin authentication", async () => {
    const state = setup();
    const database = openDatabase(state.databasePath);
    const dialogue = new DialogueService(database);
    const conversation = dialogue.createConversation(state.principalId);
    const turn = dialogue.acceptUserMessage(state.principalId, conversation.id, "admin-plan-source", "制定计划").turn;
    const plans = new TaskPlanRepository(database);
    const plan = plans.createProposedPlan({
      principalId: state.principalId, conversationId: conversation.id, sourceTurnId: turn.id,
      goal: "管理员计划路由测试",
      steps: [
        { stepNo: 1, title: "第一步", description: "读取现状", dependencies: [], verificationCriteria: ["记录存在"], requiredCapability: "reasoning", riskLevel: "read_only" },
        { stepNo: 2, title: "第二步", description: "核验结果", dependencies: [1], verificationCriteria: ["证据存在"], requiredCapability: "public_read", riskLevel: "read_only", toolIntent: { toolId: "read_public_page", arguments: { url: "https://example.com" } } }
      ],
      plannerPolicyVersion: 1, providerId: "fake", modelId: "fake-model"
    });
    database.close();

    const unauthorized = await state.app.inject({
      method: "GET", url: "/admin/api/task-plans?principalId=" + state.principalId,
      headers: localHeaders(), remoteAddress: "127.0.0.1"
    });
    assert.equal(unauthorized.statusCode, 401);

    const login = await state.app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: localHeaders(), remoteAddress: "127.0.0.1", payload: { password }
    });
    assert.equal(login.statusCode, 200);
    const cookie = (login.headers["set-cookie"] as string).split(";")[0]!;
    const listed = await state.app.inject({
      method: "GET", url: "/admin/api/task-plans?principalId=" + state.principalId,
      headers: localHeaders({ cookie }), remoteAddress: "127.0.0.1"
    });
    assert.equal(listed.statusCode, 200);
    assert.equal(listed.json().plans[0].id, plan.id);

    const accepted = await state.app.inject({
      method: "POST", url: "/admin/api/task-plans/" + plan.id + "/accept",
      headers: localHeaders({ cookie }), remoteAddress: "127.0.0.1",
      payload: { principalId: state.principalId, expectedHash: plan.planSha256, confirmation: "ACCEPT PLAN " + plan.id }
    });
    assert.equal(accepted.statusCode, 200);
    assert.equal(accepted.json().plan.status, "active");
    await state.app.close();
  });

