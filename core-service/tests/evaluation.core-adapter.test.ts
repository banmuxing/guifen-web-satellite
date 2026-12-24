import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  CoreEvaluationAdapter,
  CoreEvaluationAdapterError,
  createEvaluationRequestId
} from "../src/evaluation/core-adapter.js";

function fixture(t: { after(callback: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "guifen-core-adapter-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return {
    artifacts: join(root, "artifacts"),
    config: {
      baseUrl: "http://guifen-core-eval:8788",
      allowedHostnames: ["guifen-core-eval"],
      deviceToken: "a".repeat(43),
      allowedOrigin: "http://evaluation.test",
      conversationId: "00000000-0000-4000-8000-000000000001",
      runId: "evaluation-run-1",
      artifactDirectory: join(root, "artifacts"),
      requestTimeoutMs: 1000,
      pollIntervalMs: 0,
      maxPollAttempts: 2
    }
  };
}

function capabilities(commitSha?: string) {
  return new Response(JSON.stringify({
    ...(commitSha ? { build: { commitSha } } : {}),
    backendProtocol: { mode: "request-id", idempotency: true, statusQuery: true },
    statusSemantics: { notFound: "unknown", indeterminate: "unknown" }
  }), { status: 200 });
}

function completed(requestId: string, status = "completed") {
  return new Response(JSON.stringify({
    turn: { id: "turn-1", requestId, status },
    assistantMessage: status === "completed"
      ? { id: "message-1", role: "assistant", content: "grounded test answer" }
      : null
  }), { status: 200 });
}

function completedEvidence(researchExecutions: unknown[] = [{
  id: "tool-execution-1", sequenceNo: 0, toolId: "read_public_page", status: "succeeded",
  startedAt: "2026-12-23T00:00:00.100Z", completedAt: "2026-12-23T00:00:00.500Z",
  durationMs: 400, errorCode: null, resultSha256: "a".repeat(64), reused: false,
  targetUrl: "https://example.com/"
}]) {
  return new Response(JSON.stringify({
    evidenceVersion: 1,
    turn: { status: "completed", errorCode: null, createdAt: "2026-12-23T00:00:00.000Z", completedAt: "2026-12-23T00:00:01.000Z" },
    modelInvocation: {
      status: "completed", provider: "deepseek", model: "deepseek-flash", durationMs: 900,
      usage: { inputTokens: 21, outputTokens: 13, totalTokens: 34, cacheHitInputTokens: 0, cacheMissInputTokens: 21, reasoningTokens: null }
    },
    researchExecutions,
    billing: { status: "unavailable", actualCostMicros: null }
  }), { status: 200 });
}

function completedDeterministicEvidence() {
  return new Response(JSON.stringify({
    evidenceVersion: 1,
    turn: { status: "completed", errorCode: null, createdAt: "2026-12-24T12:25:53.770Z", completedAt: "2026-12-24T12:25:53.790Z" },
    modelInvocation: {
      status: "completed", provider: "core", model: "deterministic-clarification", durationMs: 1,
      usage: { inputTokens: null, outputTokens: null, totalTokens: null, cacheHitInputTokens: null, cacheMissInputTokens: null, reasoningTokens: null }
    },
    researchExecutions: [],
    billing: { status: "not_applicable", actualCostMicros: 0, reason: "NO_EXTERNAL_PROVIDER_INVOCATION" }
  }), { status: 200 });
}

test("bootstraps the journal-assigned conversation before the first model message", async t => {
  const f = fixture(t);
  const calls: string[] = [];
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    ensureConversation: true,
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      calls.push(method + " " + url.pathname);
      if (url.pathname === "/core/v1/capabilities") return capabilities();
      if (url.pathname === "/core/v1/conversations") {
        assert.equal(method, "POST");
        assert.equal(new Headers(init?.headers).get("origin"), "http://evaluation.test");
        assert.equal(new Headers(init?.headers).get("cookie"), "__Secure-guifen_core=" + "a".repeat(43));
        const body = JSON.parse(String(init?.body));
        assert.equal(body.id, f.config.conversationId);
        return new Response(JSON.stringify({ conversation: { id: body.id } }), { status: 201 });
      }
      if (url.pathname.endsWith("/messages")) {
        const body = JSON.parse(String(init?.body));
        return completed(body.requestId);
      }
      if (url.pathname.endsWith("/evidence")) return completedEvidence();
      throw new Error("unexpected request: " + url.pathname);
    }
  });
  const result = await adapter.executeCase("case-bootstrap", "A grounded test prompt");
  assert.equal(result.requestId, createEvaluationRequestId(f.config.runId, "case-bootstrap", "A grounded test prompt"));
  assert.deepEqual(calls.slice(0, 3), [
    "GET /core/v1/capabilities",
    "POST /core/v1/conversations",
    "POST /core/v1/conversations/" + f.config.conversationId + "/messages"
  ]);
});

test("refuses to submit when the isolated Core build does not match the pinned run plan", async t => {
  const f = fixture(t);
  let posts = 0;
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    expectedCoreCommitSha: "b".repeat(40),
    fetchImpl: async (input, init) => {
      if (String(input).endsWith("/core/v1/capabilities")) return capabilities("a".repeat(40));
      if (init?.method === "POST") posts += 1;
      throw new Error("unexpected request");
    }
  });
  await assert.rejects(
    adapter.executeCase("case-build-mismatch", "A prompt"),
    (error: unknown) => error instanceof CoreEvaluationAdapterError &&
      error.outcome === "not_accepted" && error.code === "CORE_EVALUATION_BUILD_COMMIT_MISMATCH"
  );
  assert.equal(posts, 0);
});

test("fails closed when a pinned run plan targets a Core without build identity", async t => {
  const f = fixture(t);
  let posts = 0;
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    expectedCoreCommitSha: "a".repeat(40),
    fetchImpl: async (input, init) => {
      if (String(input).endsWith("/core/v1/capabilities")) return capabilities();
      if (init?.method === "POST") posts += 1;
      throw new Error("unexpected request");
    }
  });
  await assert.rejects(
    adapter.executeCase("case-build-unknown", "A prompt"),
    (error: unknown) => error instanceof CoreEvaluationAdapterError &&
      error.outcome === "not_accepted" && error.code === "CORE_EVALUATION_BUILD_IDENTITY_UNAVAILABLE"
  );
  assert.equal(posts, 0);
});

test("uses an explicit isolated hostname allowlist and rejects public production URLs", t => {
  const f = fixture(t);
  assert.throws(() => new CoreEvaluationAdapter({
    ...f.config, baseUrl: "http://guifen.nidie.uk:9443",
    allowedHostnames: ["guifen.nidie.uk"],
    fetchImpl: fetch
  }), /TARGET_NOT_ALLOWLISTED/);
});

test("rejects non-origin allowedOrigin values before network access", t => {
  const f = fixture(t);
  for (const allowedOrigin of [
    "http://evaluation.test/path",
    "http://user:pass@evaluation.test",
    "http://evaluation.test?redirect=https://example.com",
    "http://evaluation.test/"
  ]) {
    assert.throws(() => new CoreEvaluationAdapter({
      ...f.config, allowedOrigin,
      fetchImpl: async () => { throw new Error("must not connect"); }
    }), /AUTH_CONFIGURATION_INVALID/);
  }
});

test("rejects an artifact-directory symlink into the source repository without changing its permissions", t => {
  const f = fixture(t);
  const repositoryMode = statSync(process.cwd()).mode & 0o777;
  symlinkSync(process.cwd(), f.config.artifactDirectory);
  assert.throws(() => new CoreEvaluationAdapter({
    ...f.config,
    fetchImpl: async () => { throw new Error("must not connect"); }
  }), /ARTIFACTS_MUST_BE_OUTSIDE_REPOSITORY/);
  assert.equal(statSync(process.cwd()).mode & 0o777, repositoryMode);
});

test("persists a completed answer privately and reports that Core request API exposes no tool trace", async t => {
  const f = fixture(t);
  const calls: string[] = [];
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    fetchImpl: async (input, init) => {
      const url = String(input);
      calls.push((init?.method ?? "GET") + " " + new URL(url).pathname);
      if (url.endsWith("/core/v1/capabilities")) return capabilities();
      if (url.endsWith("/messages")) {
        assert.equal(init?.method, "POST");
        assert.equal(new Headers(init.headers).get("cookie"), "__Secure-guifen_core=" + "a".repeat(43));
        assert.equal(new Headers(init.headers).get("origin"), "http://evaluation.test");
        const body = JSON.parse(String(init.body));
        assert.match(body.requestId, /^eval-[a-f0-9]{48}$/);
        assert.equal(body.content, "What is two plus two?");
        return completed(body.requestId);
      }
      if (url.endsWith("/evidence")) return completedEvidence();
      throw new Error("unexpected request");
    }
  });
  const result = await adapter.executeCase("case-1", "What is two plus two?");
  assert.equal(result.traceStatus, "available");
  assert.equal(result.traceRefs.length, 1);
  assert.equal(result.tokenUsage?.inputTokens, 21);
  const trace = JSON.parse(readFileSync(result.traceRefs[0]!, "utf8"));
  assert.equal(trace.research_executions[0].toolId, "read_public_page");
  const artifact = JSON.parse(readFileSync(result.rawAnswerRef, "utf8"));
  assert.equal(artifact.answer, "grounded test answer");
  assert.equal(artifact.case_id, "case-1");
  assert.equal(artifact.request_id, result.requestId);
  assert.deepEqual(calls.map(x => x.split(" ")[0]), ["GET", "POST", "GET"]);
});

test("copies sanitized failed-page diagnostics into the immutable trace artifact", async t => {
  const f = fixture(t);
  const diagnostics = {
    requestedUrl: "https://httpbin.org/redirect-to",
    redirects: [{ statusCode: 302, from: "https://httpbin.org/redirect-to", to: "https://example.com/" }],
    publicPage: {
      url: "https://example.com/", statusCode: 200, contentType: "text/html",
      rawContentType: "text/html; charset=utf-8", responseBytes: 1256,
      qualityStatus: "rejected", extractedCharacters: 95, extractionMethod: "document"
    }
  };
  const failedExecution = {
    id: "tool-execution-failed", sequenceNo: 0, toolId: "read_public_page", status: "failed",
    startedAt: "2026-12-24T14:33:47.286Z", completedAt: "2026-12-24T14:33:53.271Z",
    durationMs: 5983, errorCode: "PUBLIC_WEB_CONTENT_QUALITY_INSUFFICIENT",
    resultSha256: "b".repeat(64), reused: false, targetUrl: "https://httpbin.org/redirect-to",
    publicDiagnostics: diagnostics
  };
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    requireEvidence: true,
    expectedProvider: "deepseek",
    expectedModel: "deepseek-flash",
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/core/v1/capabilities")) return capabilities();
      if (url.endsWith("/messages")) {
        const requestId = JSON.parse(String(init?.body)).requestId;
        return completed(requestId);
      }
      if (url.endsWith("/evidence")) return completedEvidence([failedExecution]);
      throw new Error("unexpected request");
    }
  });
  const result = await adapter.executeCase("case-failed-page-diagnostics", "Audit a failed HTML redirect");
  const trace = JSON.parse(readFileSync(result.traceRefs[0]!, "utf8"));
  assert.deepEqual(trace.research_executions[0].publicDiagnostics, diagnostics);
  assert.equal(trace.research_executions[0].errorCode, "PUBLIC_WEB_CONTENT_QUALITY_INSUFFICIENT");
});

test("live runner mode fails closed when Core trace evidence is unavailable", async t => {
  const f = fixture(t);
  let posts = 0;
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    requireEvidence: true,
    expectedProvider: "deepseek",
    expectedModel: "deepseek-flash",
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/core/v1/capabilities")) return capabilities();
      if (url.endsWith("/messages")) {
        posts += 1;
        const requestId = JSON.parse(String(init?.body)).requestId;
        return completed(requestId);
      }
      if (url.endsWith("/evidence")) return new Response("{}", { status: 404 });
      throw new Error("unexpected request");
    }
  });
  await assert.rejects(adapter.executeCase("case-no-evidence", "A prompt"), /CORE_EVALUATION_EVIDENCE_UNAVAILABLE/);
  assert.equal(posts, 1);
});

test("captures deterministic Core clarification evidence without claiming a DeepSeek call", async t => {
  const f = fixture(t);
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    requireEvidence: true,
    expectedProvider: "deepseek",
    expectedModel: "deepseek-flash",
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/core/v1/capabilities")) return capabilities();
      if (url.endsWith("/messages")) {
        const requestId = JSON.parse(String(init?.body)).requestId;
        return completed(requestId);
      }
      if (url.endsWith("/evidence")) return completedDeterministicEvidence();
      throw new Error("unexpected request");
    }
  });
  const result = await adapter.executeCase("case-deterministic-clarification", "A prompt missing its software name");
  assert.equal(result.traceStatus, "available");
  assert.equal(result.traceRefs.length, 1);
  assert.equal(result.tokenUsage?.inputTokens, null);
  const trace = JSON.parse(readFileSync(result.traceRefs[0]!, "utf8"));
  assert.equal(trace.execution_kind, "deterministic_core");
  assert.equal(trace.provider, "core");
  assert.equal(trace.model, "deterministic-clarification");
  assert.deepEqual(trace.research_executions, []);
  assert.deepEqual(trace.billing, {
    status: "not_applicable",
    actualCostMicros: 0,
    reason: "NO_EXTERNAL_PROVIDER_INVOCATION"
  });
});

test("reuses an identical private answer artifact after a crash before journal settlement", async t => {
  const f = fixture(t);
  let posts = 0;
  let statusReads = 0;
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/core/v1/capabilities")) return capabilities();
      if (url.endsWith("/messages")) {
        posts += 1;
        const requestId = JSON.parse(String(init?.body)).requestId;
        return completed(requestId);
      }
      if (url.includes("/core/v1/requests/") && !url.endsWith("/evidence")) {
        statusReads += 1;
        const requestId = url.slice(url.lastIndexOf("/") + 1);
        return completed(decodeURIComponent(requestId));
      }
      if (url.endsWith("/evidence")) return completedEvidence();
      throw new Error("unexpected request");
    }
  });
  const first = await adapter.executeCase("case-crash-after-answer", "A prompt");
  const recovered = await adapter.reconcileCase("case-crash-after-answer", "A prompt");
  assert.equal(recovered.requestId, first.requestId);
  assert.equal(recovered.rawAnswerRef, first.rawAnswerRef);
  assert.equal(readFileSync(recovered.rawAnswerRef, "utf8").includes("grounded test answer"), true);
  assert.equal(posts, 1);
  assert.equal(statusReads, 1);
});

test("tightens an existing artifact directory to owner-only permissions", async t => {
  const f = fixture(t);
  mkdirSync(f.artifacts, { recursive: true, mode: 0o755 });
  chmodSync(f.artifacts, 0o755);
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/core/v1/capabilities")) return capabilities();
      if (url.endsWith("/messages")) {
        const requestId = JSON.parse(String(init?.body)).requestId;
        return completed(requestId);
      }
      throw new Error("unexpected request");
    }
  });
  const result = await adapter.executeCase("private-artifact-case", "A prompt");
  assert.equal(statSync(f.artifacts).mode & 0o777, 0o700);
  assert.equal(statSync(result.rawAnswerRef).mode & 0o777, 0o600);
});

test("a lost submission response queries the same request ID and never resubmits", async t => {
  const f = fixture(t);
  let posts = 0;
  let statusQueries = 0;
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    fetchImpl: async input => {
      const url = String(input);
      if (url.endsWith("/core/v1/capabilities")) return capabilities();
      if (url.endsWith("/messages")) {
        posts += 1;
        throw new Error("connection reset after request dispatch");
      }
      if (url.includes("/core/v1/requests/")) {
        statusQueries += 1;
        return new Response(JSON.stringify({ error: "DIALOGUE_RESOURCE_NOT_FOUND" }), { status: 404 });
      }
      throw new Error("unexpected request");
    }
  });
  await assert.rejects(
    adapter.executeCase("case-uncertain", "Do not send this twice"),
    (error: unknown) => error instanceof CoreEvaluationAdapterError &&
      error.outcome === "indeterminate" && error.code === "CORE_EVALUATION_REQUEST_STATUS_UNKNOWN"
  );
  assert.equal(posts, 1);
  assert.equal(statusQueries, 1);
});

test("polls a 202 submission through the authoritative request status endpoint", async t => {
  const f = fixture(t);
  let posts = 0;
  let statuses = 0;
  let requestId = "";
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/core/v1/capabilities")) return capabilities();
      if (url.endsWith("/messages")) {
        posts += 1;
        requestId = JSON.parse(String(init?.body)).requestId;
        return new Response(JSON.stringify({
          turn: { id: "turn-1", requestId, status: "processing" },
          assistantMessage: null
        }), { status: 202 });
      }
      if (url.includes("/core/v1/requests/") && !url.endsWith("/evidence")) {
        statuses += 1;
        return completed(requestId);
      }
      throw new Error("unexpected request");
    }
  });
  const result = await adapter.executeCase("case-async", "A prompt");
  assert.equal(result.turnId, "turn-1");
  assert.equal(posts, 1);
  assert.equal(statuses, 1);
});

test("does not treat malformed protocol metadata as permission to submit", async t => {
  const f = fixture(t);
  let posts = 0;
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    fetchImpl: async (input, init) => {
      if (String(input).endsWith("/core/v1/capabilities")) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (init?.method === "POST") posts += 1;
      return new Response(JSON.stringify({}), { status: 200 });
    }
  });
  await assert.rejects(adapter.executeCase("case-1", "A prompt"), /PROTOCOL_UNSUPPORTED/);
  assert.equal(posts, 0);
});

test("derives a stable unique request ID for each run and case", () => {
  const first = createEvaluationRequestId("run-a", "case-1", "same prompt");
  assert.equal(first, createEvaluationRequestId("run-a", "case-1", "same prompt"));
  assert.notEqual(first, createEvaluationRequestId("run-a", "case-1", "changed prompt"));
  assert.notEqual(first, createEvaluationRequestId("run-a", "case-2", "same prompt"));
  assert.notEqual(first, createEvaluationRequestId("run-b", "case-1", "same prompt"));
  assert.match(first, /^eval-[a-f0-9]{48}$/);
});

test("treats an idempotency conflict as uncertain and never resubmits", async t => {
  const f = fixture(t);
  let posts = 0;
  let statuses = 0;
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    fetchImpl: async input => {
      const url = String(input);
      if (url.endsWith("/core/v1/capabilities")) return capabilities();
      if (url.endsWith("/messages")) {
        posts += 1;
        return new Response(JSON.stringify({ error: "DIALOGUE_IDEMPOTENCY_CONFLICT" }), { status: 409 });
      }
      if (url.includes("/core/v1/requests/")) {
        statuses += 1;
        return new Response(JSON.stringify({ error: "DIALOGUE_RESOURCE_NOT_FOUND" }), { status: 404 });
      }
      throw new Error("unexpected request");
    }
  });
  await assert.rejects(
    adapter.executeCase("case-conflict", "A prompt"),
    (error: unknown) => error instanceof CoreEvaluationAdapterError &&
      error.outcome === "indeterminate"
  );
  assert.equal(posts, 1);
  assert.equal(statuses, 1);
});

test("a polling timeout remains indeterminate and does not trigger another POST", async t => {
  const f = fixture(t);
  let posts = 0;
  let statuses = 0;
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/core/v1/capabilities")) return capabilities();
      if (url.endsWith("/messages")) {
        posts += 1;
        const requestId = JSON.parse(String(init?.body)).requestId;
        return new Response(JSON.stringify({
          turn: { id: "turn-pending", requestId, status: "processing" },
          assistantMessage: null
        }), { status: 202 });
      }
      if (url.includes("/core/v1/requests/")) {
        statuses += 1;
        const requestId = url.slice(url.lastIndexOf("/") + 1);
        return new Response(JSON.stringify({
          turn: { id: "turn-pending", requestId, status: "processing" },
          assistantMessage: null
        }), { status: 200 });
      }
      throw new Error("unexpected request");
    }
  });
  await assert.rejects(
    adapter.executeCase("case-timeout", "A prompt"),
    (error: unknown) => error instanceof CoreEvaluationAdapterError &&
      error.outcome === "indeterminate" && error.code === "CORE_EVALUATION_POLL_LIMIT_REACHED"
  );
  assert.equal(posts, 1);
  assert.equal(statuses, 2);
});

test("reconciles an uncertain journal entry with status-only GET and no POST", async t => {
  const f = fixture(t);
  let posts = 0;
  let statusReads = 0;
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    fetchImpl: async (input, init) => {
      if (init?.method === "POST") posts += 1;
      const url = String(input);
      if (url.includes("/core/v1/requests/") && !url.endsWith("/evidence")) {
        statusReads += 1;
        const requestId = url.slice(url.lastIndexOf("/") + 1);
        return completed(decodeURIComponent(requestId));
      }
      if (url.endsWith("/evidence")) return new Response(JSON.stringify({ error: "evidence unavailable" }), { status: 404 });
      throw new Error("recovery must not call any other endpoint");
    }
  });
  const result = await adapter.reconcileCase("case-recovery", "A prompt");
  assert.equal(result.requestId, createEvaluationRequestId("evaluation-run-1", "case-recovery", "A prompt"));
  assert.equal(posts, 0);
  assert.equal(statusReads, 1);
});

test("rejects malformed device tokens before any network request", t => {
  const f = fixture(t);
  assert.throws(() => new CoreEvaluationAdapter({
    ...f.config, deviceToken: "not-a-real-device-token",
    fetchImpl: async () => { throw new Error("must not connect"); }
  }), /AUTH_CONFIGURATION_INVALID/);
});

test("keeps terminal Core failures distinct from confirmed pre-acceptance rejection", async t => {
  const f = fixture(t);
  const adapter = new CoreEvaluationAdapter({
    ...f.config,
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/core/v1/capabilities")) return capabilities();
      if (url.endsWith("/messages")) {
        const requestId = JSON.parse(String(init?.body)).requestId;
        return new Response(JSON.stringify({
          turn: { id: "turn-failed", requestId, status: "processing" },
          assistantMessage: null
        }), { status: 202 });
      }
      if (url.includes("/core/v1/requests/")) {
        const requestId = url.slice(url.lastIndexOf("/") + 1);
        return new Response(JSON.stringify({
          turn: { id: "turn-failed", requestId, status: "failed" },
          assistantMessage: null
        }), { status: 200 });
      }
      throw new Error("unexpected request");
    }
  });
  await assert.rejects(
    adapter.executeCase("case-terminal-failure", "A prompt"),
    (error: unknown) => error instanceof CoreEvaluationAdapterError &&
      error.outcome === "terminal_failure"
  );
});
