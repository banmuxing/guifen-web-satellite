import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { DeviceService } from "../src/device/device.service.js";
import { IdentityService } from "../src/identity/identity.service.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";
import { CognitionRepository } from "../src/cognition/cognition.repository.js";
import { buildApp } from "../src/app.js";

const directories: string[] = [];
const allowedOrigin = "https://guifen.example.test";

function setup(options: { activeIdentity?: boolean; pendingTurn?: boolean; deferredModelResponse?: Promise<Response>; onModelCall?: () => void; buildCommitSha?: string } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "guifen-dialogue-routes-"));
  directories.push(directory);
  const databasePath = join(directory, "core.sqlite");
  const database = openDatabase(databasePath);

  if (options.activeIdentity !== false) {
    const identity = new IdentityService(database);
    identity.submitForReview(1, "test-admin");
    identity.activate(1, "test-admin");
  }

  const devices = new DeviceService(database);
  const actor = { actorType: "user" as const, actorId: "host-admin" };
  const principalA = devices.provisionPrincipal(actor);
  const pairingA = devices.createPairingCode(principalA, "Browser A", actor);
  const tokenA = devices.consumePairingCode(pairingA.pairingCode).token;
  let pendingRequestId: string | null = null;
  if (options.pendingTurn) {
    const dialogue = new DialogueService(database);
    const conversation = dialogue.createConversation(principalA, "Pending recovery");
    const accepted = dialogue.acceptUserMessage(principalA, conversation.id, "pending-recovery-001", "上一条请求正在处理");
    dialogue.markProcessing(principalA, accepted.turn.id);
    dialogue.markIndeterminate(principalA, accepted.turn.id, "CORE_RESTART_DURING_MODEL_CALL");
    pendingRequestId = accepted.turn.requestId;
  }
  const principalB = devices.provisionPrincipal(actor);
  const pairingB = devices.createPairingCode(principalB, "Browser B", actor);
  const tokenB = devices.consumePairingCode(pairingB.pairingCode).token;
  database.close();

  let modelCalls = 0;
  const app = buildApp({
    databasePath,
    logger: false,
    allowedOrigin,
    buildCommitSha: options.buildCommitSha ?? "a".repeat(40),
    modelConfig: {
      deepseekApiKey: "test-only-key",
      deepseekBaseUrl: "https://api.deepseek.com",
      deepseekModelId: "deepseek-flash",
      defaultTimeoutMs: 10_000,
      defaultMaxOutputTokens: 256,
      defaultReasoning: "disabled"
    },
    modelFetch: async () => {
      modelCalls += 1;
      options.onModelCall?.();
      if (options.deferredModelResponse) return options.deferredModelResponse;
      return new Response(JSON.stringify({
        id: "test-response-id",
        model: "deepseek-flash",
        choices: [{
          message: { content: "桂芬儿：收到，我在呢。" },
          finish_reason: "stop"
        }],
        usage: {
          prompt_tokens: 20,
          completion_tokens: 12,
          total_tokens: 32,
          prompt_cache_hit_tokens: 0,
          prompt_cache_miss_tokens: 20
        }
      }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
  });
  return {
    app,
    tokenA,
    tokenB,
    principalA,
    principalB,
    pendingRequestId,
    getModelCalls: () => modelCalls
  };
}

function cookie(token: string) {
  return "__Secure-guifen_core=" + token;
}
function writeHeaders(token: string, origin = allowedOrigin) {
  return { cookie: cookie(token), origin };
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("Core principal-scoped dialogue HTTP routes", () => {
  it("exposes authenticated request-id and status-query capabilities without claiming event resume", async () => {
    const state = setup();
    const unauthenticated = await state.app.inject({
      method: "GET",
      url: "/core/v1/capabilities"
    });
    assert.equal(unauthenticated.statusCode, 401);

    const response = await state.app.inject({
      method: "GET",
      url: "/core/v1/capabilities",
      headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.deepEqual(response.json().build, { commitSha: "a".repeat(40) });
    assert.deepEqual(response.json().backendProtocol, {
      mode: "request-id",
      protocolVersion: 1,
      idempotency: true,
      statusQuery: true,
      eventResume: false
    });
    assert.deepEqual(response.json().statusSemantics, {
      notFound: "unknown",
      indeterminate: "unknown",
      completedIncludesAssistantMessage: true
    });
    assert.equal(state.getModelCalls(), 0);
    await state.app.close();
  });

  it("creates and lists conversations without exposing principal IDs", async () => {
    const state = setup();
    const created = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations",
      headers: writeHeaders(state.tokenA),
      payload: { title: "桂芬儿对话" }
    });
    assert.equal(created.statusCode, 201);
    assert.equal(created.headers["cache-control"], "no-store");
    const conversation = created.json().conversation;
    assert.equal(conversation.title, "桂芬儿对话");
    assert.equal("principalId" in conversation, false);
    assert.equal("nextSequence" in conversation, false);

    const listed = await state.app.inject({
      method: "GET",
      url: "/core/v1/conversations",
      headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(listed.statusCode, 200);
    assert.equal(listed.json().conversations.length, 1);
    assert.equal(listed.json().conversations[0].id, conversation.id);
    assert.equal(state.getModelCalls(), 0);

    await state.app.close();
  });

  it("creates a caller-assigned conversation idempotently and rejects cross-principal reuse", async () => {
    const state = setup();
    const id = "00000000-0000-4000-8000-000000000099";
    const first = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations",
      headers: writeHeaders(state.tokenA),
      payload: { id, title: "Evaluation case" }
    });
    assert.equal(first.statusCode, 201);
    assert.equal(first.json().conversation.id, id);

    const replay = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations",
      headers: writeHeaders(state.tokenA),
      payload: { id, title: "A different title must not replace the original" }
    });
    assert.equal(replay.statusCode, 201);
    assert.deepEqual(replay.json().conversation, first.json().conversation);

    const foreign = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations",
      headers: writeHeaders(state.tokenB),
      payload: { id, title: "Must not cross principals" }
    });
    assert.equal(foreign.statusCode, 409);
    assert.equal(foreign.json().error, "DIALOGUE_CONVERSATION_ID_CONFLICT");
    assert.equal(state.getModelCalls(), 0);
    await state.app.close();
  });

  it("completes a message and replays the same requestId without another model call", async () => {
    const state = setup();
    const created = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations",
      headers: writeHeaders(state.tokenA),
      payload: {}
    });
    const conversationId = created.json().conversation.id;
    const payload = { requestId: "browser-request-001", content: "你好，桂芬儿" };

    const first = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations/" + conversationId + "/messages",
      headers: writeHeaders(state.tokenA),
      payload
    });
    assert.equal(first.statusCode, 200);
    assert.equal(first.json().turn.status, "completed");
    assert.equal(first.json().assistantMessage.content, "桂芬儿：收到，我在呢。");
    assert.equal("principalId" in first.json().turn, false);
    assert.equal("requestFingerprint" in first.json().turn, false);
    assert.equal("invocation" in first.json(), false);
    assert.equal(state.getModelCalls(), 1);

    const replay = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations/" + conversationId + "/messages",
      headers: writeHeaders(state.tokenA),
      payload
    });
    assert.equal(replay.statusCode, 200);
    assert.equal(replay.json().turn.id, first.json().turn.id);
    assert.equal(replay.json().assistantMessage.id, first.json().assistantMessage.id);
    assert.equal(state.getModelCalls(), 1);

    const conflict = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations/" + conversationId + "/messages",
      headers: writeHeaders(state.tokenA),
      payload: { requestId: payload.requestId, content: "另一条消息" }
    });
    assert.equal(conflict.statusCode, 409);
    assert.equal(conflict.json().error, "DIALOGUE_IDEMPOTENCY_CONFLICT");
    assert.equal(state.getModelCalls(), 1);

    const history = await state.app.inject({
      method: "GET",
      url: "/core/v1/conversations/" + conversationId + "/messages",
      headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(history.statusCode, 200);
    assert.equal(history.json().messages.length, 2);

    const turn = await state.app.inject({
      method: "GET",
      url: "/core/v1/turns/" + first.json().turn.id,
      headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(turn.statusCode, 200);
    assert.equal(turn.json().turn.status, "completed");

    const recovery = await state.app.inject({
      method: "GET",
      url: "/core/v1/requests/" + payload.requestId,
      headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(recovery.statusCode, 200);
    assert.equal(recovery.json().turn.id, first.json().turn.id);
    assert.equal(recovery.json().assistantMessage.content, "桂芬儿：收到，我在呢。");
    await state.app.close();
  });

  it("exposes principal-scoped model usage evidence without inventing billing or leaking foreign requests", async () => {
    const state = setup();
    const created = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations",
      headers: writeHeaders(state.tokenA),
      payload: {}
    });
    const conversationId = created.json().conversation.id;
    const sent = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations/" + conversationId + "/messages",
      headers: writeHeaders(state.tokenA),
      payload: { requestId: "evidence-request-001", content: "请完成一条用于审计的测试消息" }
    });
    assert.equal(sent.statusCode, 200);

    const unauthenticated = await state.app.inject({
      method: "GET",
      url: "/core/v1/requests/evidence-request-001/evidence"
    });
    assert.equal(unauthenticated.statusCode, 401);

    const own = await state.app.inject({
      method: "GET",
      url: "/core/v1/requests/evidence-request-001/evidence",
      headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(own.statusCode, 200);
    assert.equal(own.headers["cache-control"], "no-store");
    assert.equal(own.json().evidenceVersion, 1);
    assert.equal(own.json().turn.status, "completed");
    assert.equal(own.json().modelInvocation.status, "completed");
    assert.equal(own.json().modelInvocation.provider, "deepseek");
    assert.equal(own.json().modelInvocation.model, "deepseek-flash");
    assert.equal(own.json().modelInvocation.usage.inputTokens, 20);
    assert.equal(own.json().modelInvocation.usage.outputTokens, 12);
    assert.deepEqual(own.json().researchExecutions, []);
    assert.deepEqual(own.json().billing, {
      status: "unavailable",
      actualCostMicros: null,
      reason: "CORE_DOES_NOT_PERSIST_AUTHENTICATED_PROVIDER_CHARGE"
    });
    assert.equal("principalId" in own.json(), false);
    assert.equal("providerResponseId" in own.json().modelInvocation, false);

    const foreign = await state.app.inject({
      method: "GET",
      url: "/core/v1/requests/evidence-request-001/evidence",
      headers: { cookie: cookie(state.tokenB) }
    });
    assert.equal(foreign.statusCode, 404);

    const missing = await state.app.inject({
      method: "GET",
      url: "/core/v1/requests/evidence-unknown/evidence",
      headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(missing.statusCode, 404);
    assert.equal(state.getModelCalls(), 1);
    await state.app.close();
  });

  it("exposes deterministic clarification as completed Core evidence without provider billing", async () => {
    const state = setup();
    const created = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations",
      headers: writeHeaders(state.tokenA),
      payload: {}
    });
    const conversationId = created.json().conversation.id;
    const sent = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations/" + conversationId + "/messages",
      headers: writeHeaders(state.tokenA),
      payload: {
        requestId: "deterministic-clarification-001",
        content: "请核验某软件最新稳定版本：列出官方来源、发布日期、是否预发布，并区分 Tag 与 Release。"
      }
    });
    assert.equal(sent.statusCode, 200);
    assert.equal(sent.json().turn.status, "completed");
    assert.match(sent.json().assistantMessage.content, /你想核验的是哪款软件/);
    assert.equal(state.getModelCalls(), 0);

    const evidence = await state.app.inject({
      method: "GET",
      url: "/core/v1/requests/deterministic-clarification-001/evidence",
      headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(evidence.statusCode, 200);
    assert.equal(evidence.json().turn.status, "completed");
    assert.equal(evidence.json().modelInvocation.status, "completed");
    assert.equal(evidence.json().modelInvocation.provider, "core");
    assert.equal(evidence.json().modelInvocation.model, "deterministic-clarification");
    assert.equal(evidence.json().modelInvocation.usage.inputTokens, null);
    assert.deepEqual(evidence.json().researchExecutions, []);
    assert.deepEqual(evidence.json().billing, {
      status: "not_applicable",
      actualCostMicros: 0,
      reason: "NO_EXTERNAL_PROVIDER_INVOCATION"
    });
    await state.app.close();
  });

  it("accepts long CJK text within the declared 16,000-character message limit", async () => {
    const state = setup();
    const created = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations",
      headers: writeHeaders(state.tokenA),
      payload: {}
    });
    const conversationId = created.json().conversation.id;
    const content = "测".repeat(12_000);
    const response = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations/" + conversationId + "/messages",
      headers: writeHeaders(state.tokenA),
      payload: { requestId: "large-cjk-message-001", content }
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().turn.status, "completed");
    assert.equal(state.getModelCalls(), 1);

    const history = await state.app.inject({
      method: "GET",
      url: "/core/v1/conversations/" + conversationId + "/messages",
      headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(history.statusCode, 200);
    assert.equal(history.json().messages[0].content.length, 12_000);
    await state.app.close();
  });

  it("isolates conversation and turn reads by the authenticated principal", async () => {
    const state = setup();
    const created = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations",
      headers: writeHeaders(state.tokenA),
      payload: {}
    });
    const conversationId = created.json().conversation.id;

    const foreignHistory = await state.app.inject({
      method: "GET",
      url: "/core/v1/conversations/" + conversationId + "/messages",
      headers: { cookie: cookie(state.tokenB) }
    });
    assert.equal(foreignHistory.statusCode, 404);

    const send = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations/" + conversationId + "/messages",
      headers: writeHeaders(state.tokenA),
      payload: { requestId: "principal-isolation-1", content: "测试隔离" }
    });
    const turnId = send.json().turn.id;
    const foreignTurn = await state.app.inject({
      method: "GET",
      url: "/core/v1/turns/" + turnId,
      headers: { cookie: cookie(state.tokenB) }
    });
    assert.equal(foreignTurn.statusCode, 404);

    const foreignRequest = await state.app.inject({
      method: "GET",
      url: "/core/v1/requests/principal-isolation-1",
      headers: { cookie: cookie(state.tokenB) }
    });
    assert.equal(foreignRequest.statusCode, 404);

    const foreignList = await state.app.inject({
      method: "GET",
      url: "/core/v1/conversations",
      headers: { cookie: cookie(state.tokenB) }
    });
    assert.equal(foreignList.statusCode, 200);
    assert.equal(foreignList.json().conversations.length, 0);
    await state.app.close();
  });

  it("rejects cross-Origin writes before storing messages or calling the model", async () => {
    const state = setup();
    const created = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations",
      headers: writeHeaders(state.tokenA),
      payload: {}
    });
    const conversationId = created.json().conversation.id;
    const response = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations/" + conversationId + "/messages",
      headers: writeHeaders(state.tokenA, "https://attacker.example"),
      payload: { requestId: "cross-origin-1", content: "不应被接收" }
    });
    assert.equal(response.statusCode, 403);
    assert.equal(state.getModelCalls(), 0);

    const history = await state.app.inject({
      method: "GET",
      url: "/core/v1/conversations/" + conversationId + "/messages",
      headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(history.json().messages.length, 0);
    await state.app.close();
  });

  it("does not accept or send a message when no Identity version is active", async () => {
    const state = setup({ activeIdentity: false });
    const created = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations",
      headers: writeHeaders(state.tokenA),
      payload: {}
    });
    const conversationId = created.json().conversation.id;
    const response = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations/" + conversationId + "/messages",
      headers: writeHeaders(state.tokenA),
      payload: { requestId: "identity-inactive-1", content: "你好" }
    });
    assert.equal(response.statusCode, 409);
    assert.equal(response.json().error, "IDENTITY_NOT_ACTIVE");
    assert.equal(state.getModelCalls(), 0);
    const history = await state.app.inject({
      method: "GET",
      url: "/core/v1/conversations/" + conversationId + "/messages",
      headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(history.json().messages.length, 0);
    await state.app.close();
  });

  it("recovers an indeterminate request and lets a later accepted turn enter model execution", async () => {
    const directory = mkdtempSync(join(tmpdir(), "guifen-dialogue-startup-recovery-"));
    directories.push(directory);
    const databasePath = join(directory, "core.sqlite");
    const database = openDatabase(databasePath);

    const identity = new IdentityService(database);
    identity.submitForReview(1, "test-admin");
    identity.activate(1, "test-admin");

    const devices = new DeviceService(database);
    const actor = { actorType: "user" as const, actorId: "host-admin" };
    const principalId = devices.provisionPrincipal(actor);
    const pairing = devices.createPairingCode(principalId, "Recovery Browser", actor);
    const token = devices.consumePairingCode(pairing.pairingCode).token;

    const dialogue = new DialogueService(database);
    const conversation = dialogue.createConversation(principalId, "Startup recovery");
    const accepted = dialogue.acceptUserMessage(
      principalId, conversation.id, "startup-pending-001", "Core 重启前正在处理"
    );
    const cognition = new CognitionRepository(database);
    cognition.claimInvocation(principalId, accepted.turn.id, {
      identityVersion: 1,
      identityContentHash: "test-identity-hash",
      projectionVersion: 1,
      projectionHash: "test-projection-hash"
    });
    // This later accepted turn is retained and should become executable after
    // startup converts the first invocation to terminal indeterminate history.
    const later = dialogue.acceptUserMessage(
      principalId, conversation.id, "startup-pending-002", "不能越过前一条不确定请求"
    );
    database.close();

    let modelCalls = 0;
    const app = buildApp({
      databasePath,
      logger: false,
      allowedOrigin,
      modelConfig: {
        deepseekApiKey: "test-only-key",
        deepseekBaseUrl: "https://api.deepseek.com",
        deepseekModelId: "deepseek-flash",
        defaultTimeoutMs: 10_000,
        defaultMaxOutputTokens: 256,
        defaultReasoning: "disabled"
      },
      modelFetch: async () => {
        modelCalls += 1;
        throw new Error("an indeterminate request must never be automatically retried");
      }
    });

    const headers = { cookie: cookie(token) };
    const status = await app.inject({
      method: "GET",
      url: "/core/v1/requests/startup-pending-001",
      headers
    });
    assert.equal(status.statusCode, 200);
    assert.equal(status.json().turn.status, "indeterminate");
    assert.equal(status.json().turn.errorCode, "CORE_RESTART_DURING_MODEL_CALL");
    assert.equal(status.json().userMessage.content, "Core 重启前正在处理");
    assert.equal(status.json().assistantMessage, null);

    const pending = await app.inject({
      method: "GET",
      url: "/core/v1/turns",
      headers
    });
    assert.equal(pending.statusCode, 200);
    assert.equal(pending.json().turns.length, 2);
    assert.equal(pending.json().turns[0].turn.requestId, "startup-pending-001");
    assert.equal(pending.json().turns[0].turn.status, "indeterminate");
    assert.equal(pending.json().turns[1].turn.requestId, "startup-pending-002");
    assert.equal(pending.json().turns[1].turn.status, "accepted");

    const replay = await app.inject({
      method: "POST",
      url: "/core/v1/conversations/" + conversation.id + "/messages",
      headers: { ...headers, origin: allowedOrigin },
      payload: { requestId: "startup-pending-001", content: "Core 重启前正在处理" }
    });
    assert.equal(replay.statusCode, 202);
    assert.equal(replay.json().turn.status, "indeterminate");
    assert.equal(replay.json().assistantMessage, null);

    // Replaying the same requestId repeatedly returns the same uncertain
    // result and never re-enters the model provider.
    const replayAgain = await app.inject({
      method: "POST",
      url: "/core/v1/conversations/" + conversation.id + "/messages",
      headers: { ...headers, origin: allowedOrigin },
      payload: { requestId: "startup-pending-001", content: "Core 重启前正在处理" }
    });
    assert.equal(replayAgain.statusCode, 202);
    assert.equal(replayAgain.json().turn.id, status.json().turn.id);
    assert.equal(replayAgain.json().turn.status, "indeterminate");

    // The later accepted request can proceed without rewriting or retrying
    // the recovered indeterminate request.
    const blockedLater = await app.inject({
      method: "POST",
      url: "/core/v1/conversations/" + conversation.id + "/messages",
      headers: { ...headers, origin: allowedOrigin },
      payload: { requestId: "startup-pending-002", content: "不能越过前一条不确定请求" }
    });
    assert.equal(blockedLater.statusCode, 202);
    assert.equal(blockedLater.json().turn.status, "indeterminate");
    assert.notEqual(blockedLater.json().turn.errorCode, "COGNITION_CONVERSATION_BUSY");
    assert.equal(modelCalls, 1, "the later turn must reach the model provider instead of being rejected by the old indeterminate turn");

    const laterStatus = await app.inject({
      method: "GET",
      url: "/core/v1/requests/startup-pending-002",
      headers
    });
    assert.equal(laterStatus.statusCode, 200);
    assert.equal(laterStatus.json().turn.status, "indeterminate");
    assert.equal(laterStatus.json().userMessage.content, "不能越过前一条不确定请求");
    assert.equal(laterStatus.json().assistantMessage, null);
    assert.equal(modelCalls, 1);
    await app.close();
  });

  it("lists only the authenticated principal's unresolved turns for refresh recovery", async () => {
    const state = setup({ pendingTurn: true });
    const own = await state.app.inject({
      method: "GET",
      url: "/core/v1/turns",
      headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(own.statusCode, 200);
    assert.equal(own.json().turns.length, 1);
    assert.equal(own.json().turns[0].turn.requestId, state.pendingRequestId);
    assert.equal(own.json().turns[0].turn.status, "indeterminate");
    assert.equal(own.json().turns[0].userMessage.role, "user");
    assert.equal(typeof own.json().turns[0].userMessage.content, "string");
    assert.equal("principalId" in own.json().turns[0].turn, false);
    assert.equal(Number.isSafeInteger(own.json().snapshot), true);
    assert.equal(own.json().nextCursor, null);

    const invalidCursor = await state.app.inject({
      method: "GET",
      url: "/core/v1/turns?after=not-a-number&snapshot=1",
      headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(invalidCursor.statusCode, 422);

    const foreign = await state.app.inject({
      method: "GET",
      url: "/core/v1/turns",
      headers: { cookie: cookie(state.tokenB) }
    });
    assert.equal(foreign.statusCode, 200);
    assert.equal(foreign.json().turns.length, 0);
    assert.equal(state.getModelCalls(), 0);
    await state.app.close();
  });


  it("allows an authenticated device to abandon delivery for an indeterminate request without changing execution status", async () => {
    const state = setup({ pendingTurn: true });
    const deniedOrigin = await state.app.inject({
      method: "POST",
      url: "/core/v1/requests/" + state.pendingRequestId + "/disposition",
      headers: writeHeaders(state.tokenA, "https://evil.example"),
      payload: { action: "abandon_delivery" }
    });
    assert.equal(deniedOrigin.statusCode, 403);

    const response = await state.app.inject({
      method: "POST",
      url: "/core/v1/requests/" + state.pendingRequestId + "/disposition",
      headers: writeHeaders(state.tokenA),
      payload: { action: "abandon_delivery", reason: "用户决定继续新对话" }
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().deliveryDisposition.action, "abandon_delivery");
    assert.equal(response.json().deliveryDisposition.reason, "用户决定继续新对话");
    assert.deepEqual(response.json().semantics, {
      turnStatusChanged: false, executionCancelled: false, requestResubmitted: false
    });

    const replay = await state.app.inject({
      method: "POST",
      url: "/core/v1/requests/" + state.pendingRequestId + "/disposition",
      headers: writeHeaders(state.tokenA),
      payload: { action: "abandon_delivery" }
    });
    assert.equal(replay.statusCode, 200);
    assert.equal(replay.json().deliveryDisposition.id, response.json().deliveryDisposition.id);

    const request = await state.app.inject({
      method: "GET",
      url: "/core/v1/requests/" + state.pendingRequestId,
      headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(request.statusCode, 200);
    assert.equal(request.json().turn.status, "indeterminate");
    assert.equal(request.json().deliveryDisposition.action, "abandon_delivery");
    const pending = await state.app.inject({
      method: "GET", url: "/core/v1/turns", headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(pending.statusCode, 200);
    assert.equal(pending.json().turns.length, 0);

    const foreign = await state.app.inject({
      method: "POST",
      url: "/core/v1/requests/" + state.pendingRequestId + "/disposition",
      headers: writeHeaders(state.tokenB),
      payload: { action: "abandon_delivery" }
    });
    assert.equal(foreign.statusCode, 404);
    await state.app.close();
  });

  it("rejects unauthenticated reads and invalid pagination values", async () => {
    const state = setup();
    const unauthenticated = await state.app.inject({
      method: "GET",
      url: "/core/v1/conversations"
    });
    assert.equal(unauthenticated.statusCode, 401);

    const invalidLimit = await state.app.inject({
      method: "GET",
      url: "/core/v1/conversations?limit=0",
      headers: { cookie: cookie(state.tokenA) }
    });
    assert.equal(invalidLimit.statusCode, 422);
    await state.app.close();
  });

  it("completes an in-flight request after the browser connection is aborted and replays without another model call", async () => {
    let markModelStarted!: () => void;
    const modelStarted = new Promise<void>(resolve => {
      markModelStarted = resolve;
    });
    let resolveModelResponse!: (response: Response) => void;
    const deferredModelResponse = new Promise<Response>(resolve => {
      resolveModelResponse = resolve;
    });
    const state = setup({
      deferredModelResponse,
      onModelCall: markModelStarted
    });

    const created = await state.app.inject({
      method: "POST",
      url: "/core/v1/conversations",
      headers: writeHeaders(state.tokenA),
      payload: { title: "Browser disconnect recovery" }
    });
    const conversationId = created.json().conversation.id;
    const requestId = "browser-disconnect-001";
    const address = await state.app.listen({ host: "127.0.0.1", port: 0 });
    const controller = new AbortController();

    try {
      const submission = fetch(address + "/core/v1/conversations/" + conversationId + "/messages", {
        method: "POST",
        headers: {
          cookie: cookie(state.tokenA),
          origin: allowedOrigin,
          "content-type": "application/json"
        },
        body: JSON.stringify({
          requestId,
          content: "浏览器连接中断时，模型请求仍在处理中"
        }),
        signal: controller.signal
      }).then(response => response, error => error);

      await modelStarted;
      controller.abort();
      resolveModelResponse(new Response(JSON.stringify({
        id: "disconnect-response-id",
        model: "deepseek-flash",
        choices: [{
          message: { content: "桂芬儿：连接中断后，我仍然把这次请求处理完成了。" },
          finish_reason: "stop"
        }],
        usage: {
          prompt_tokens: 24,
          completion_tokens: 18,
          total_tokens: 42,
          prompt_cache_hit_tokens: 0,
          prompt_cache_miss_tokens: 24
        }
      }), {
        status: 200,
        headers: { "content-type": "application/json" }
      }));

      const disconnected = await submission;
      assert.ok(disconnected instanceof Error, "the browser fetch should observe its aborted connection");

      const recovered = await (async (): Promise<{ turn: { id: string; status: string }; assistantMessage: { content: string } | null }> => {
        for (let attempt = 0; attempt < 30; attempt += 1) {
          const status = await fetch(address + "/core/v1/requests/" + requestId, {
            headers: { cookie: cookie(state.tokenA) }
          });
          assert.equal(status.status, 200);
          const payload = await status.json() as { turn: { id: string; status: string }; assistantMessage: { content: string } | null };
          if (payload.turn.status === "completed") return payload;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        throw new Error("the completed result should remain queryable after the client disconnects");
      })();
      assert.equal(recovered.turn.status, "completed");
      assert.equal(recovered.assistantMessage?.content, "桂芬儿：连接中断后，我仍然把这次请求处理完成了。");

      const replay = await fetch(address + "/core/v1/conversations/" + conversationId + "/messages", {
        method: "POST",
        headers: {
          cookie: cookie(state.tokenA),
          origin: allowedOrigin,
          "content-type": "application/json"
        },
        body: JSON.stringify({
          requestId,
          content: "浏览器连接中断时，模型请求仍在处理中"
        })
      });
      assert.equal(replay.status, 200);
      const replayPayload = await replay.json() as typeof recovered;
      assert.equal(replayPayload.turn.id, recovered.turn.id);
      assert.equal(replayPayload.turn.status, "completed");
      assert.equal(state.getModelCalls(), 1);

      const history = await fetch(address + "/core/v1/conversations/" + conversationId + "/messages", {
        headers: { cookie: cookie(state.tokenA) }
      });
      assert.equal(history.status, 200);
      assert.equal((await history.json() as { messages: unknown[] }).messages.length, 2);
    } finally {
      await state.app.close();
    }
  });

});
