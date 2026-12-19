import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../src/database.js";
import { ResearchExecutionRepository } from "../src/cognition/research-execution.repository.js";

test("persists bounded research tool execution metadata without raw query or page content", () => {
  const database = openDatabase(":memory:");
  const repository = new ResearchExecutionRepository(database);
  const id = repository.begin("request-a", 0, "read_public_page", {
    url: "https://example.com/releases?access_token=do-not-store#private-fragment",
    secretQuery: "private user content"
  });
  repository.complete(id, {
    toolId: "read_public_page",
    ok: true,
    trust: "untrusted_public_data",
    data: { sourceType: "html", statusCode: 200, contentType: "text/html", contentCharacters: 42, text: "private page body" },
    durationMs: 12
  }, false);
  const row = database.prepare("SELECT * FROM research_tool_executions WHERE id = ?").get(id) as Record<string, unknown>;
  assert.equal(row.status, "succeeded");
  assert.equal(row.target_url, "https://example.com/releases");
  assert.equal(String(row.target_url).includes("access_token"), false);
  assert.equal(row.reused, 0);
  assert.equal(String(row.result_summary_json).includes("private page body"), false);
  assert.deepEqual(JSON.parse(String(row.result_summary_json)), {
    ok: true, durationMs: 12, sourceType: "html", statusCode: 200,
    contentType: "text/html", contentCharacters: 42
  });
  assert.equal(String(row.input_sha256).includes("private user content"), false);
  database.close();
});

test("marks an interrupted pending tool execution indeterminate on recovery", () => {
  const database = openDatabase(":memory:");
  const repository = new ResearchExecutionRepository(database);
  const id = repository.begin("request-b", 0, "web_search", { query: "public query" });
  assert.equal(repository.recoverPending(), 1);
  const row = database.prepare("SELECT status, error_code FROM research_tool_executions WHERE id = ?").get(id) as {
    status: string; error_code: string
  };
  assert.deepEqual(row, { status: "indeterminate", error_code: "CORE_RESTART_DURING_TOOL_EXECUTION" });
  database.close();
});
