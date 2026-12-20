import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { openDatabase } from "../src/database.js";
import { ResearchExecutionRepository } from "../src/cognition/research-execution.repository.js";
import { ModelRequestAuditRepository } from "../src/model/model-request-audit.repository.js";
import { DeepSeekAdapter, type FetchLike } from "../src/model/deepseek.adapter.js";
import type { ModelRequest } from "../src/model/model.types.js";
import { readPublicPage } from "../src/research/page-reader.js";
import { createResearchTools } from "../src/research/research.tools.js";
import type { PublicHttpOptions, PublicHttpResponse } from "../src/research/public-http.js";

test("end-to-end: Docker Hub linked README is read, returned, audited in SQLite and present in the actual model HTTP body", async () => {
  const hubUrl = "https://hub.docker.com/_/postgres";
  const readmeUrl = "https://raw.githubusercontent.com/docker-library/docs/master/postgres/README.md";
  const readme = [
    "# PostgreSQL Official Image",
    "The PostgreSQL image initializes a database when the data directory is empty.",
    "For PostgreSQL 18 and above, PGDATA defaults to /var/lib/postgresql/18/docker.",
    "For PostgreSQL 17 and below, mount the data volume at /var/lib/postgresql/data.",
    "Initialization scripts under /docker-entrypoint-initdb.d run only when the data directory is empty."
  ].join("\n\n");
  const hubHtml = '<!doctype html><html><head><title>postgres - Official Image | Docker Hub</title></head><body>' +
    '<div>postgres Docker Official Image.</div>' +
    '<p>The full description can be found at <a href="' + readmeUrl.replace("https://raw.githubusercontent.com/", "https://github.com/").replace("/master/", "/tree/master/") + '">README</a>.</p>' +
    '</body></html>';
  const hubResponse: PublicHttpResponse = {
    statusCode: 200, headers: { "content-type": "text/html; charset=utf-8" },
    body: new TextEncoder().encode(hubHtml), url: hubUrl
  };
  const readmeResponse: PublicHttpResponse = {
    statusCode: 200, headers: { "content-type": "text/plain; charset=utf-8" },
    body: new TextEncoder().encode(readme), url: readmeUrl
  };
  const requested: string[] = [];
  const requestPage = async (url: string, _options: PublicHttpOptions): Promise<PublicHttpResponse> => {
    requested.push(url);
    if (url === hubUrl) return hubResponse;
    if (url === readmeUrl) return readmeResponse;
    throw new Error("unexpected page request");
  };

  const page = await readPublicPage(hubUrl, undefined, requestPage);
  assert.deepEqual(requested, [hubUrl, readmeUrl]);
  assert.equal(page.extractionMethod, "linked-content");
  assert.equal(page.linkedContentSource?.discoveryMethod, "explicit-link");
  assert.equal(page.linkedContentSource?.url, readmeUrl);
  assert.equal(page.sourceEvidence?.length, 2);
  assert.equal(page.sourceEvidence?.[0]?.deliveredSha256, null);
  assert.match(page.text, /PGDATA defaults to \/var\/lib\/postgresql\/18\/docker/);

  const tools = createResearchTools(undefined, { readPublicPage: async () => page });
  const readTool = tools.find(tool => tool.id === "read_public_page");
  assert.ok(readTool);
  const toolData = await readTool.execute({ url: hubUrl }, {
    requestId: "linked-readme-e2e", signal: new AbortController().signal
  }) as Record<string, unknown>;
  assert.equal(toolData.extractionMethod, "linked-content");
  assert.equal((toolData.linkedContentSource as Record<string, unknown>).discoveryMethod, "explicit-link");
  assert.equal((toolData.sourceEvidence as unknown[]).length, 2);

  const database = openDatabase(":memory:");
  try {
    const researchAudit = new ResearchExecutionRepository(database);
    const executionId = researchAudit.begin("linked-readme-e2e", 0, "read_public_page", { url: hubUrl });
    const toolResult = {
      toolId: "read_public_page", ok: true, trust: "untrusted_public_data" as const,
      data: toolData, durationMs: 25
    };
    researchAudit.complete(executionId, toolResult, false);
    const storedExecution = database.prepare(
      "SELECT result_summary_json FROM research_tool_executions WHERE id = ?"
    ).get(executionId) as { result_summary_json: string };
    const storedSummary = JSON.parse(storedExecution.result_summary_json) as Record<string, unknown>;
    assert.equal((storedSummary.linkedContentSource as Record<string, unknown>).url, readmeUrl);
    assert.equal((storedSummary.linkedContentSource as Record<string, unknown>).discoveryMethod, "explicit-link");
    assert.equal((storedSummary.sourceEvidence as unknown[]).length, 2);
    assert.equal(storedExecution.result_summary_json.includes(readme), false);

    const toolMessage = JSON.stringify(toolResult);
    const modelRequest: ModelRequest = {
      requestId: "linked-readme-e2e",
      model: "deepseek-flash",
      messages: [
        { role: "system", content: "Use the supplied public page evidence." },
        { role: "tool", toolCallId: "readme-call", content: toolMessage }
      ],
      maxOutputTokens: 128, reasoning: "disabled", stream: false, timeoutMs: 1_000
    };
    const modelAudit = new ModelRequestAuditRepository(database);
    const hooks = modelAudit.begin(modelRequest, "deepseek");
    let actualHttpBody = "";
    const fakeFetch: FetchLike = async (_input, init) => {
      actualHttpBody = String(init?.body ?? "");
      return new Response(JSON.stringify({
        id: "linked-readme-provider-response",
        model: "deepseek-flash",
        choices: [{ message: { content: "已读取官方 README。", role: "assistant" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 100, completion_tokens: 12, total_tokens: 112 }
      }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const adapter = new DeepSeekAdapter({ apiKey: "test-only", modelId: "deepseek-flash" }, fakeFetch);
    const response = await adapter.generate({ ...modelRequest, audit: hooks });
    hooks.onComplete(response);

    const wire = JSON.parse(actualHttpBody) as { messages: Array<{ role: string; content?: string }> };
    const wireTool = wire.messages.find(message => message.role === "tool");
    assert.ok(wireTool?.content);
    const wireResult = JSON.parse(wireTool.content) as { data: { text: string; sourceEvidence: Array<Record<string, unknown>> } };
    assert.match(wireResult.data.text, /For PostgreSQL 17 and below/);
    assert.deepEqual(wireResult.data.sourceEvidence, toolData.sourceEvidence);

    const audit = database.prepare(
      "SELECT request_body_bytes, request_body_sha256, delivery_integrity_match, public_page_source_hashes_json, wire_public_page_source_hashes_json FROM model_request_audits WHERE request_id = ?"
    ).get(modelRequest.requestId) as Record<string, unknown>;
    assert.equal(audit.request_body_bytes, Buffer.byteLength(actualHttpBody, "utf8"));
    assert.equal(audit.request_body_sha256, createHash("sha256").update(actualHttpBody, "utf8").digest("hex"));
    assert.equal(audit.delivery_integrity_match, 1, JSON.stringify({ sourceHashes: audit.public_page_source_hashes_json, wireHashes: audit.wire_public_page_source_hashes_json, bodyBytes: audit.request_body_bytes, actualBodyBytes: Buffer.byteLength(actualHttpBody, "utf8") }));
    assert.deepEqual(JSON.parse(String(audit.public_page_source_hashes_json)), JSON.parse(String(audit.wire_public_page_source_hashes_json)));
    const hashes = JSON.parse(String(audit.public_page_source_hashes_json)) as Array<Record<string, unknown>>;
    assert.equal(hashes.length, 2);
    assert.equal(hashes[0]?.deliveredSha256, null);
    assert.equal(hashes[1]?.url, readmeUrl);
    assert.equal(typeof hashes[1]?.extractedSha256, "string");
    assert.equal(typeof hashes[1]?.deliveredSha256, "string");
    assert.equal(wireResult.data.text.includes(readme), true);
    assert.equal(JSON.stringify(audit).includes(readme), false);
  } finally {
    database.close();
  }
});
