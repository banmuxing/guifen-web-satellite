import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../src/database.js";
import { ResearchExecutionRepository } from "../src/cognition/research-execution.repository.js";

test("persists bounded research tool execution metadata without raw query or page content", () => {
  const database = openDatabase(":memory:");
  const repository = new ResearchExecutionRepository(database);
  const id = repository.begin("request-a", 0, "read_public_page", {
    url: "https://example.com/releases?release=2026&access_token=do-not-store#private-fragment",
    secretQuery: "private user content"
  });
  repository.complete(id, {
    toolId: "read_public_page",
    ok: true,
    trust: "untrusted_public_data",
    data: {
      sourceType: "html",
      url: "https://example.com/releases",
      title: "Release notes",
      statusCode: 200,
      contentType: "text/html",
      rawContentType: "text/html; charset=utf-8",
      responseBytes: 256,
      candidateCharacters: { main: 42, article: 42, document: 60 },
      extractionMethod: "main",
      contentCharacters: 42,
      contentUtf8Bytes: null,
      contentSha256: null,
      textCharacters: null,
      textUtf8Bytes: null,
      textSha256: null,
      contentTruncated: false,
      excerptTruncated: false,
      fetchedAt: "2026-12-20T17:48:36.928Z",
      text: "private page body"
    },
    durationMs: 12
  }, false);
  const row = database.prepare("SELECT * FROM research_tool_executions WHERE id = ?").get(id) as Record<string, unknown>;
  assert.equal(row.status, "succeeded");
  assert.equal(row.target_url, "https://example.com/releases?release=2026&access_token=REDACTED");
  assert.equal(String(row.target_url).includes("do-not-store"), false);
  assert.equal(String(row.target_url).includes("access_token=REDACTED"), true);
  assert.equal(row.reused, 0);
  assert.equal(String(row.result_summary_json).includes("private page body"), false);
  assert.deepEqual(JSON.parse(String(row.result_summary_json)), {
    ok: true,
    durationMs: 12,
    sourceType: "html",
    statusCode: 200,
    contentType: "text/html",
    contentCharacters: 42,
    contentTruncated: false,
    excerptTruncated: false,
    extractionMethod: "main",
    publicPage: {
      url: "https://example.com/releases",
      sourceType: "html",
      statusCode: 200,
      contentType: "text/html",
      rawContentType: "text/html; charset=utf-8",
      responseBytes: 256,
      title: "Release notes",
      extractionMethod: "main",
      candidateCharacters: { main: 42, article: 42, document: 60 },
      contentCharacters: 42,
      contentUtf8Bytes: null,
      contentSha256: null,
      textCharacters: null,
      textUtf8Bytes: null,
      textSha256: null,
      contentTruncated: false,
      excerptTruncated: false,
      fetchedAt: "2026-12-20T17:48:36.928Z"
    }
  });
  assert.equal(String(row.input_sha256).includes("private user content"), false);
  database.close();
});

test("retains only safe GitHub Releases pagination in execution audit URLs", () => {
  const database = openDatabase(":memory:");
  const repository = new ResearchExecutionRepository(database);
  const requestedUrl = "https://api.github.com/repos/example/project/releases?per_page=10&page=2&access_token=do-not-store";
  const id = repository.begin("request-github-api", 0, "read_github_releases", { url: requestedUrl });
  repository.complete(id, {
    toolId: "read_github_releases",
    ok: true,
    trust: "untrusted_public_data",
    data: {
      sourceType: "github_api",
      apiRequests: [{
        url: requestedUrl,
        statusCode: 200,
        contentType: "application/json",
        resultKind: "empty_array",
        itemCount: 0,
        responsePreview: "[]"
      }]
    },
    durationMs: 9
  }, false);
  const row = database.prepare("SELECT target_url, result_summary_json FROM research_tool_executions WHERE id = ?").get(id) as {
    target_url: string; result_summary_json: string
  };
  const expectedSafeUrl = "https://api.github.com/repos/example/project/releases?per_page=10&page=2";
  assert.equal(row.target_url, expectedSafeUrl);
  const summary = JSON.parse(row.result_summary_json) as { apiRequests?: Array<{ url: string }> };
  assert.equal(summary.apiRequests?.[0]?.url, expectedSafeUrl);
  assert.equal(row.target_url.includes("access_token"), false);
  assert.equal(row.result_summary_json.includes("do-not-store"), false);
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

test("retains bounded structured GitHub release evidence in the execution audit", () => {
  const database = openDatabase(":memory:");
  const repository = new ResearchExecutionRepository(database);
  const id = repository.begin("request-release-records", 0, "read_github_releases", {
    url: "https://api.github.com/repos/example/project/releases?per_page=10"
  });
  const evidence = JSON.stringify({
    record_type: "github_releases_api_collection", returned_count: 10,
    entries: [{ tag_name: "v1.2.3", name: "Release", published_at: "2026-12-19T00:00:00Z",
      prerelease: false, draft: false, html_url: "https://github.com/example/project/releases/tag/v1.2.3" }]
  });
  repository.complete(id, {
    toolId: "read_github_releases", ok: true, trust: "untrusted_public_data",
    data: { sourceType: "github_api", text: evidence, contentCharacters: evidence.length },
    durationMs: 11
  }, false);
  const row = database.prepare("SELECT result_summary_json FROM research_tool_executions WHERE id = ?").get(id) as { result_summary_json: string };
  const summary = JSON.parse(row.result_summary_json) as { apiEvidenceExcerpt?: string };
  assert.equal(summary.apiEvidenceExcerpt, evidence);
  database.close();
});

test("persists bounded failed public-page extraction diagnostics", () => {
  const database = openDatabase(":memory:");
  const repository = new ResearchExecutionRepository(database);
  const id = repository.begin("request-page-failure", 0, "read_public_page", {
    url: "https://github.com/example/project/releases"
  });
  repository.complete(id, {
    toolId: "read_public_page",
    ok: false,
    error: "PUBLIC_WEB_CONTENT_INCOMPLETE",
    trust: "untrusted_public_data",
    data: {
      publicPage: {
        url: "https://github.com/example/project/releases",
        statusCode: 200,
        contentType: "text/html",
        responseBytes: 18342,
        title: "Releases · example/project",
        extractionMethod: "document",
        candidateCharacters: { main: 0, article: 0, document: 17 }
      }
    },
    durationMs: 17
  }, false);
  const row = database.prepare("SELECT result_summary_json FROM research_tool_executions WHERE id = ?").get(id) as { result_summary_json: string };
  const summary = JSON.parse(row.result_summary_json) as { publicPage?: { statusCode: number; responseBytes: number; candidateCharacters: { document: number } } };
  assert.equal(summary.publicPage?.statusCode, 200);
  assert.equal(summary.publicPage?.responseBytes, 18342);
  assert.equal(summary.publicPage?.candidateCharacters.document, 17);
  database.close();
});
test("reports Research execution totals directly from database rows for one model invocation", () => {
  const database = openDatabase(":memory:");
  const repository = new ResearchExecutionRepository(database);
  const succeeded = repository.begin("invocation-a", 0, "read_public_page", { url: "https://example.com/" });
  repository.complete(succeeded, { toolId: "read_public_page", ok: true, trust: "untrusted_public_data", data: {}, durationMs: 1 }, false);
  const failed = repository.begin("invocation-a", 1, "read_public_page", { url: "https://example.com/fail" });
  repository.complete(failed, { toolId: "read_public_page", ok: false, error: "PUBLIC_WEB_CONTENT_QUALITY_INSUFFICIENT", trust: "untrusted_public_data", data: {}, durationMs: 2 }, false);
  repository.begin("invocation-a", 2, "web_search", { query: "public query" });
  const interrupted = repository.begin("invocation-a", 3, "read_github_releases", { url: "https://api.github.com/repos/example/project/releases" });
  database.prepare("UPDATE research_tool_executions SET status = 'indeterminate', error_code = 'TEST_INTERRUPTED' WHERE id = ?").run(interrupted);
  const report = repository.formatForInvocation("invocation-a");
  assert.match(report, /执行记录总数：4；成功：1；失败：1；待完成：1；状态不确定：1/);
  assert.match(report, /read_public_page：2 条/);
  assert.match(report, /web_search：1 条/);
  assert.match(report, /read_github_releases：1 条/);
  assert.match(repository.formatForInvocation("invocation-empty"), /没有该 invocation 的 Research 工具执行记录/);
  database.close();
});

test("persists the linked official-image README provenance without storing its body", () => {
  const database = openDatabase(":memory:");
  const repository = new ResearchExecutionRepository(database);
  const id = repository.begin("request-dockerhub", 0, "read_public_page", {
    url: "https://hub.docker.com/_/postgres"
  });
  repository.complete(id, {
    toolId: "read_public_page",
    ok: true,
    trust: "untrusted_public_data",
    data: {
      sourceType: "html",
      url: "https://hub.docker.com/_/postgres",
      title: "postgres - Official Image | Docker Hub",
      statusCode: 200,
      contentType: "text/html",
      rawContentType: "text/html; charset=utf-8",
      responseBytes: 517000,
      candidateCharacters: { main: 0, article: 0, document: 199 },
      extractionMethod: "linked-content",
      linkedContentSource: {
        url: "https://raw.githubusercontent.com/docker-library/docs/master/postgres/README.md",
        discoveryMethod: "official-image-path",
        title: "PostgreSQL Official Image",
        statusCode: 200,
        contentType: "text/plain; charset=utf-8",
        responseBytes: 30200,
        contentCharacters: 30000,
        contentTruncated: false,
        fetchedAt: "2026-12-20T20:00:00.000Z"
      },
      contentCharacters: 30000,
      contentTruncated: false,
      text: "private PostgreSQL image documentation body"
    },
    durationMs: 2000
  }, false);
  const row = database.prepare("SELECT result_summary_json FROM research_tool_executions WHERE id = ?").get(id) as {
    result_summary_json: string
  };
  const summary = JSON.parse(row.result_summary_json) as {
    linkedContentSource?: { url: string; discoveryMethod: string; contentCharacters: number };
  };
  assert.deepEqual(summary.linkedContentSource, {
    url: "https://raw.githubusercontent.com/docker-library/docs/master/postgres/README.md",
    discoveryMethod: "official-image-path",
    title: "PostgreSQL Official Image",
    statusCode: 200,
    contentType: "text/plain; charset=utf-8",
    responseBytes: 30200,
    contentCharacters: 30000,
    contentTruncated: false,
    fetchedAt: "2026-12-20T20:00:00.000Z"
  });
  assert.equal(row.result_summary_json.includes("private PostgreSQL image documentation body"), false);
  database.close();
});

test("persists failed page redirect provenance while removing URL query credentials", () => {
  const database = openDatabase(":memory:");
  const repository = new ResearchExecutionRepository(database);
  const id = repository.begin("request-page-redirect-failure", 0, "read_public_page", {
    url: "https://docs.example.test/start?access_token=private"
  });
  repository.complete(id, {
    toolId: "read_public_page",
    ok: false,
    error: "PUBLIC_WEB_CONTENT_TYPE_NOT_ALLOWED",
    trust: "untrusted_public_data",
    data: {
      requestedUrl: "https://docs.example.test/start",
      redirects: [{
        statusCode: 302,
        from: "https://docs.example.test/start",
        to: "https://httpbin.org/get"
      }],
      publicPage: {
        url: "https://httpbin.org/get",
        statusCode: 200,
        contentType: "application/json",
        rawContentType: "application/json; charset=utf-8",
        responseBytes: 11
      }
    },
    durationMs: 12
  }, false);
  const row = database.prepare("SELECT target_url, result_summary_json FROM research_tool_executions WHERE id = ?").get(id) as {
    target_url: string; result_summary_json: string
  };
  const summary = JSON.parse(row.result_summary_json) as {
    requestedUrl?: string;
    redirects?: Array<{ statusCode: number; from: string; to: string }>;
    publicPage?: { url: string; statusCode: number; contentType: string; rawContentType: string; responseBytes: number };
  };
  assert.equal(row.target_url, "https://docs.example.test/start?access_token=REDACTED");
  assert.equal(summary.requestedUrl, "https://docs.example.test/start");
  assert.deepEqual(summary.redirects, [{
    statusCode: 302,
    from: "https://docs.example.test/start",
    to: "https://httpbin.org/get"
  }]);
  assert.deepEqual(summary.publicPage, {
    url: "https://httpbin.org/get",
    statusCode: 200,
    contentType: "application/json",
    rawContentType: "application/json; charset=utf-8",
    responseBytes: 11,
    title: null,
    qualityStatus: null,
    extractedCharacters: null,
    extractionMethod: null
  });
  assert.equal(row.result_summary_json.includes("private"), false);
  const evidence = repository.listEvaluationEvidence("request-page-redirect-failure");
  assert.equal(evidence.length, 1);
  assert.deepEqual(evidence[0]?.publicDiagnostics, {
    requestedUrl: "https://docs.example.test/start",
    redirects: [{
      statusCode: 302,
      from: "https://docs.example.test/start",
      to: "https://httpbin.org/get"
    }],
    publicPage: {
      url: "https://httpbin.org/get",
      statusCode: 200,
      contentType: "application/json",
      rawContentType: "application/json; charset=utf-8",
      responseBytes: 11,
      title: null,
      qualityStatus: null,
      extractedCharacters: null,
      extractionMethod: null
    }
  });
  database.close();
});

test("omits malformed redirect arrays instead of persisting them as no-redirect evidence", () => {
  const database = openDatabase(":memory:");
  const repository = new ResearchExecutionRepository(database);
  const id = repository.begin("request-malformed-redirects", 0, "read_public_page", {
    url: "https://docs.example.com/start"
  });
  repository.complete(id, {
    toolId: "read_public_page",
    ok: false,
    error: "PUBLIC_WEB_CONTENT_TYPE_NOT_ALLOWED",
    trust: "untrusted_public_data",
    data: {
      requestedUrl: "https://docs.example.com/start",
      redirects: [{ statusCode: 302, from: "https://docs.example.com/start", to: "http://127.0.0.1/private" }],
      publicPage: { url: "https://docs.example.com/start", statusCode: 302, contentType: "text/html", responseBytes: 0 }
    },
    durationMs: 1
  }, false);
  const row = database.prepare("SELECT result_summary_json FROM research_tool_executions WHERE id = ?").get(id) as { result_summary_json: string };
  const summary = JSON.parse(row.result_summary_json) as Record<string, unknown>;
  assert.equal("redirects" in summary, false);
  database.close();
});
