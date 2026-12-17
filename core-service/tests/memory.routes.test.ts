import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { DeviceService } from "../src/device/device.service.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";
import { buildApp } from "../src/app.js";

const directories: string[] = [];
const allowedOrigin = "https://guifen.example.test";
const memoryScopes = ["dialogue:read", "dialogue:write", "memory:read", "memory:write"] as const;

function setup(scopes: typeof memoryScopes | ["dialogue:read", "dialogue:write"] = memoryScopes) {
  const directory = mkdtempSync(join(tmpdir(), "guifen-memory-routes-"));
  directories.push(directory);
  const databasePath = join(directory, "core.sqlite");
  const database = openDatabase(databasePath);
  const devices = new DeviceService(database);
  const actor = { actorType: "user" as const, actorId: "host-admin" };
  const principalId = devices.provisionPrincipal(actor);
  const pairing = devices.createPairingCode(principalId, "Web Satellite", actor, [...scopes]);
  const dialogue = new DialogueService(database);
  const conversation = dialogue.createConversation(principalId);
  const source = dialogue.acceptUserMessage(principalId, conversation.id, "source-remember-1", "我喜欢中文交流。");
  const correctionSource = dialogue.acceptUserMessage(principalId, conversation.id, "source-correct-1", "我更正一下，我更喜欢自然的中文交流。");
  const otherPrincipalId = devices.provisionPrincipal(actor);
  const otherConversation = dialogue.createConversation(otherPrincipalId);
  const otherSource = dialogue.acceptUserMessage(otherPrincipalId, otherConversation.id, "source-other-1", "这是另一个 principal 的消息。");
  database.close();
  const app = buildApp({ databasePath, logger: false, allowedOrigin });
  return {
    app,
    pairing,
    principalId,
    sourceMessageId: source.userMessage.id,
    correctionMessageId: correctionSource.userMessage.id,
    otherPrincipalMessageId: otherSource.userMessage.id
  };
}

async function pair(state: ReturnType<typeof setup>): Promise<string> {
  const response = await state.app.inject({
    method: "POST",
    url: "/core/v1/pair",
    headers: { origin: allowedOrigin },
    payload: { pairingCode: state.pairing.pairingCode }
  });
  assert.equal(response.statusCode, 201);
  return (response.headers["set-cookie"] as string).split(";")[0]!;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("Core Memory HTTP API", () => {
  it("requires an explicitly memory-scoped device and preserves source provenance", async () => {
    const state = setup(["dialogue:read", "dialogue:write"]);
    const cookie = await pair(state);
    const denied = await state.app.inject({
      method: "GET",
      url: "/core/v1/memories",
      headers: { cookie }
    });
    assert.equal(denied.statusCode, 403);
    await state.app.close();

    const full = setup(["dialogue:read", "dialogue:write", "memory:read", "memory:write", "memory:delete"]);
    const fullCookie = await pair(full);
    const created = await full.app.inject({
      method: "POST",
      url: "/core/v1/memories",
      headers: { cookie: fullCookie, origin: allowedOrigin },
      payload: {
        memoryType: "preference",
        sensitivity: "ordinary",
        content: "用户喜欢中文交流。",
        importance: 70,
        sourceMessageId: full.sourceMessageId
      }
    });
    assert.equal(created.statusCode, 201);
    const memory = created.json().memory;
    assert.equal(memory.currentVersion.confirmationState, "explicit_remember_request");
    assert.equal(memory.item.status, "active");
    assert.equal(memory.sources[0].sourceRef, full.sourceMessageId);
    assert.equal(memory.sources[0].validationStatus, "verified");

    const listed = await full.app.inject({
      method: "GET",
      url: "/core/v1/memories",
      headers: { cookie: fullCookie }
    });
    assert.equal(listed.statusCode, 200);
    assert.equal(listed.json().memories.length, 1);
    assert.equal(listed.json().memories[0].currentVersion.content, "用户喜欢中文交流。");

    const searched = await full.app.inject({
      method: "GET",
      url: "/core/v1/memories/search?q=" + encodeURIComponent("中文交流"),
      headers: { cookie: fullCookie }
    });
    assert.equal(searched.statusCode, 200);
    assert.equal(searched.json().results.length, 1);

    const corrected = await full.app.inject({
      method: "PATCH",
      url: "/core/v1/memories/" + memory.item.id,
      headers: { cookie: fullCookie, origin: allowedOrigin },
      payload: {
        content: "用户更喜欢自然的中文交流。",
        importance: 80,
        sourceMessageId: full.correctionMessageId
      }
    });
    assert.equal(corrected.statusCode, 200);
    assert.equal(corrected.json().memory.currentVersion.versionNo, 3);
    assert.equal(corrected.json().memory.currentVersion.content, "用户更喜欢自然的中文交流。");

    const removed = await full.app.inject({
      method: "DELETE",
      url: "/core/v1/memories/" + memory.item.id,
      headers: { cookie: fullCookie, origin: allowedOrigin }
    });
    assert.equal(removed.statusCode, 200);
    assert.equal(removed.json().result.deleted, true);
    assert.ok(removed.json().result.tombstoneCount >= 2);
    await full.app.close();
  });

  it("requires the separate memory:delete scope even when memory:write is granted", async () => {
    const state = setup(["dialogue:read", "dialogue:write", "memory:read", "memory:write"]);
    const cookie = await pair(state);
    const response = await state.app.inject({
      method: "DELETE",
      url: "/core/v1/memories/00000000-0000-4000-8000-000000000001",
      headers: { cookie, origin: allowedOrigin }
    });
    assert.equal(response.statusCode, 403);
    assert.equal(response.json().error, "DEVICE_SCOPE_REQUIRED");
    await state.app.close();
  });

  it("allows memory:delete without granting memory:write", async () => {
    const state = setup(["dialogue:read", "dialogue:write", "memory:read", "memory:delete"]);
    const cookie = await pair(state);
    const response = await state.app.inject({
      method: "DELETE",
      url: "/core/v1/memories/00000000-0000-4000-8000-000000000001",
      headers: { cookie, origin: allowedOrigin }
    });
    assert.equal(response.statusCode, 404);
    assert.equal(response.json().error, "MEMORY_NOT_FOUND");
    await state.app.close();
  });

  it("rejects cross-principal source references and writes without an allowed Origin", async () => {
    const state = setup();
    const cookie = await pair(state);
    const wrongOrigin = await state.app.inject({
      method: "POST",
      url: "/core/v1/memories",
      headers: { cookie, origin: "https://attacker.example" },
      payload: {
        memoryType: "preference",
        sensitivity: "ordinary",
        content: "不应写入",
        sourceMessageId: state.sourceMessageId
      }
    });
    assert.equal(wrongOrigin.statusCode, 403);

    const crossPrincipal = await state.app.inject({
      method: "POST",
      url: "/core/v1/memories",
      headers: { cookie, origin: allowedOrigin },
      payload: {
        memoryType: "preference",
        sensitivity: "ordinary",
        content: "不应跨 principal 保存",
        sourceMessageId: state.otherPrincipalMessageId
      }
    });
    assert.equal(crossPrincipal.statusCode, 422);
    assert.equal(crossPrincipal.json().error, "MEMORY_SOURCE_NOT_FOUND_OR_NOT_OWNED");

    const missingOrigin = await state.app.inject({
      method: "POST",
      url: "/core/v1/memories",
      headers: { cookie },
      payload: {
        memoryType: "preference",
        sensitivity: "ordinary",
        content: "不应写入",
        sourceMessageId: state.sourceMessageId
      }
    });
    assert.equal(missingOrigin.statusCode, 403);
    await state.app.close();
  });

  it("does not allow the web API to store sensitive or secret memories", async () => {
    const state = setup();
    const cookie = await pair(state);
    const response = await state.app.inject({
      method: "POST",
      url: "/core/v1/memories",
      headers: { cookie, origin: allowedOrigin },
      payload: {
        memoryType: "personal_fact",
        sensitivity: "secret",
        content: "不应保存",
        sourceMessageId: state.sourceMessageId
      }
    });
    assert.equal(response.statusCode, 400);
    await state.app.close();
  });
});
