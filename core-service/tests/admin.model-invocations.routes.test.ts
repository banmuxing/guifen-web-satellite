import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { openDatabase } from "../src/database.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";
import { CognitionRepository } from "../src/cognition/cognition.repository.js";

test("invocation history exposes safe metadata without prompt or request identifiers", async () => {
  const directory = mkdtempSync(join(tmpdir(), "guifen-model-invocations-"));
  const databasePath = join(directory, "core.sqlite");
  const app = buildApp({ databasePath, logger: false });
  const database = openDatabase(databasePath);
  try {
    const dialogue = new DialogueService(database);
    dialogue.provisionPrincipal("invocation-test-principal");
    const conversation = dialogue.createConversation("invocation-test-principal", "private title");
    const accepted = dialogue.acceptUserMessage(
      "invocation-test-principal", conversation.id, "sensitive-request-id", "private prompt text"
    );
    const cognition = new CognitionRepository(database);
    const claim = cognition.claimInvocation("invocation-test-principal", accepted.turn.id, {
      identityVersion: 1,
      identityContentHash: "a".repeat(64),
      projectionVersion: 1,
      projectionHash: "b".repeat(64)
    });
    database.prepare(`
      UPDATE model_invocations SET
        status = 'completed', provider = 'deepseek', model = 'deepseek-flash',
        provider_response_id = 'sensitive-provider-response',
        input_tokens = 10, output_tokens = 5, total_tokens = 15,
        cache_hit_input_tokens = 3, cache_miss_input_tokens = 7,
        duration_ms = 350, completed_at = ?
      WHERE id = ?
    `).run(new Date().toISOString(), claim.invocation.id);

    const setup = await app.inject({
      method: "POST", url: "/admin/api/setup",
      headers: { host: "127.0.0.1:8788", origin: "http://127.0.0.1:8788" },
      remoteAddress: "127.0.0.1", payload: { password: "local-only-admin-password" }
    });
    assert.equal(setup.statusCode, 200);
    const cookie = (setup.headers["set-cookie"] as string).split(";")[0]!;
    const result = await app.inject({
      method: "GET", url: "/admin/api/model/invocations?limit=10&offset=0",
      headers: { host: "127.0.0.1:8788", origin: "http://127.0.0.1:8788", cookie },
      remoteAddress: "127.0.0.1"
    });
    assert.equal(result.statusCode, 200);
    assert.equal(result.json().total, 1);
    assert.equal(result.json().invocations[0].model, "deepseek-flash");
    assert.equal(result.json().invocations[0].inputTokens, 10);
    assert.equal(result.json().invocations[0].durationMs, 350);
    const serialized = JSON.stringify(result.json());
    assert.equal(serialized.includes("private prompt text"), false);
    assert.equal(serialized.includes("sensitive-request-id"), false);
    assert.equal(serialized.includes("sensitive-provider-response"), false);
  } finally {
    database.close();
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
