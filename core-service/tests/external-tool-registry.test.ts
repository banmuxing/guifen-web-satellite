import assert from "node:assert/strict";
import test from "node:test";
import { ExternalToolRegistry } from "../src/external-tools/external-tool.registry.js";
import { validatePublicHttpsUrl } from "../src/external-tools/public-url-policy.js";

const context = { requestId: "tool-test-1", signal: new AbortController().signal };

test("registers and executes only explicitly public-read tools", async () => {
  const registry = new ExternalToolRegistry();
  registry.register({
    id: "public_lookup",
    description: "Read public information",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", properties: {} },
    inputSchema: (value): value is { query: string } =>
      typeof value === "object" && value !== null &&
      "query" in value && typeof value.query === "string",
    execute: async input => ({ result: input.query })
  });
  const result = await registry.execute("public_lookup", { query: "hello" }, context, 0);
  assert.equal(result.ok, true);
  assert.equal(result.trust, "untrusted_public_data");
});

test("rejects duplicate tool IDs and invalid input", async () => {
  const registry = new ExternalToolRegistry();
  const tool = {
    id: "public_lookup",
    description: "Read public information",
    permission: "public_read" as const,
    trust: "untrusted_public_data" as const,
    parameters: { type: "string" },
    inputSchema: (value: unknown): value is string => typeof value === "string",
    execute: async (value: string) => value
  };
  registry.register(tool);
  assert.throws(() => registry.register(tool), /EXTERNAL_TOOL_ALREADY_REGISTERED/);
  assert.equal((await registry.execute("public_lookup", 7, context, 0)).error, "TOOL_INPUT_INVALID");
});

test("enforces per-turn call limits and bounds tool output", async () => {
  const registry = new ExternalToolRegistry();
  registry.register({
    id: "oversized_output",
    description: "Test bounded output",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", properties: {} },
    inputSchema: (value): value is null => value === null,
    execute: async () => "x".repeat(13_000)
  });
  assert.equal((await registry.execute("oversized_output", null, context, 7)).error, "TOOL_OUTPUT_TOO_LARGE");
  assert.equal((await registry.execute("oversized_output", null, context, 8)).error, "TOOL_PERMISSION_DENIED");
  assert.equal((await registry.execute("oversized_output", null, context, 0)).error, "TOOL_OUTPUT_TOO_LARGE");
});

test("validates public HTTPS URLs and rejects local/private targets", () => {
  assert.equal(validatePublicHttpsUrl("https://example.com/docs").hostname, "example.com");
  for (const value of [
    "http://example.com",
    "https://localhost",
    "https://printer.local",
    "https://127.0.0.1",
    "https://10.0.0.5",
    "https://192.168.1.1",
    "https://[::1]",
    "https://user:pass@example.com",
    "https://example.com:8443"
  ]) assert.throws(() => validatePublicHttpsUrl(value), value);
});

test("enforces a hard deadline even when a tool ignores cancellation", async () => {
  const registry = new ExternalToolRegistry({
    allowedPermissions: new Set(["public_read"]),
    maxCallsPerTurn: 2,
    defaultTimeoutMs: 5,
    maxTimeoutMs: 5,
    maxOutputCharacters: 100
  });
  registry.register({
    id: "never_finishes",
    description: "Simulate a hung tool",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", properties: {} },
    inputSchema: (value): value is null => value === null,
    execute: async () => new Promise<string>(() => undefined)
  });
  const result = await registry.execute("never_finishes", null, context, 0);
  assert.equal(result.ok, false);
  assert.equal(result.error, "TOOL_TIMEOUT");
});

test("reports caller cancellation separately from timeout", async () => {
  const registry = new ExternalToolRegistry();
  const abort = new AbortController();
  registry.register({
    id: "cancelled_tool",
    description: "Wait until cancelled",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", properties: {} },
    inputSchema: (value): value is null => value === null,
    execute: async (_input, executionContext) => new Promise<string>((_resolve, reject) => {
      executionContext.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    })
  });
  const pending = registry.execute("cancelled_tool", null, { requestId: "cancel-test", signal: abort.signal }, 0);
  abort.abort();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.error, "TOOL_CANCELLED");
});


test("reports unexpected tool exceptions as execution failures", async () => {
  const registry = new ExternalToolRegistry();
  registry.register({
    id: "failing_tool",
    description: "Simulate a provider failure",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", properties: {} },
    inputSchema: (value): value is null => value === null,
    execute: async () => { throw new Error("private transport detail"); }
  });
  const result = await registry.execute("failing_tool", null, context, 0);
  assert.equal(result.error, "TOOL_EXECUTION_FAILED");
  assert.equal(JSON.stringify(result).includes("private transport detail"), false);
});


test("copies the permission policy and rejects invalid policy limits", async () => {
  const permissions = new Set<"public_read">(["public_read"]);
  const policy = {
    allowedPermissions: permissions,
    maxCallsPerTurn: 2,
    defaultTimeoutMs: 100,
    maxTimeoutMs: 200,
    maxOutputCharacters: 100
  };
  const registry = new ExternalToolRegistry(policy);
  permissions.clear();
  registry.register({
    id: "policy_copy",
    description: "Verify defensive policy copy",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", properties: {} },
    inputSchema: (value): value is null => value === null,
    execute: async () => "ok"
  });
  assert.equal((await registry.execute("policy_copy", null, context, 0)).ok, true);
  assert.throws(() => new ExternalToolRegistry({
    ...policy,
    maxTimeoutMs: 0
  }), /EXTERNAL_TOOL_POLICY_INVALID/);
});

test("bounds serialized output by UTF-8 bytes rather than JavaScript characters", async () => {
  const registry = new ExternalToolRegistry({
    allowedPermissions: new Set(["public_read"]),
    maxCallsPerTurn: 2,
    defaultTimeoutMs: 100,
    maxTimeoutMs: 200,
    maxOutputCharacters: 8
  });
  registry.register({
    id: "multibyte_output",
    description: "Verify UTF-8 byte bound",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", properties: {} },
    inputSchema: (value): value is null => value === null,
    execute: async () => "你好你好"
  });
  assert.equal((await registry.execute("multibyte_output", null, context, 0)).error, "TOOL_OUTPUT_TOO_LARGE");
});

test("preserves allowlisted research diagnostics without leaking raw exception text", async () => {
  const registry = new ExternalToolRegistry();
  registry.register({
    id: "page_reader",
    description: "Read a public page",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", properties: {} },
    inputSchema: (value): value is null => value === null,
    execute: async () => { throw new Error("PUBLIC_WEB_CONTENT_INCOMPLETE"); }
  });
  const result = await registry.execute("page_reader", null, context, 0);
  assert.equal(result.ok, false);
  assert.equal(result.error, "PUBLIC_WEB_CONTENT_INCOMPLETE");

  const generic = new ExternalToolRegistry();
  generic.register({
    id: "private_failure",
    description: "Do not expose transport details",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", properties: {} },
    inputSchema: (value): value is null => value === null,
    execute: async () => { throw new Error("secret-hostname-and-token"); }
  });
  const hidden = await generic.execute("private_failure", null, context, 0);
  assert.equal(hidden.error, "TOOL_EXECUTION_FAILED");
  assert.equal(JSON.stringify(hidden).includes("secret-hostname-and-token"), false);
});

test("preserves only validated public GitHub API diagnostics on tool failures", async () => {
  const registry = new ExternalToolRegistry();
  registry.register({
    id: "github_reader",
    description: "Read public GitHub metadata",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", properties: {} },
    inputSchema: (value): value is null => value === null,
    execute: async () => {
      const error = new Error("GITHUB_API_UPSTREAM_HTTP_ERROR_415") as Error & { publicDiagnostics?: unknown };
      error.publicDiagnostics = {
        apiRequests: [
          {
            url: "https://api.github.com/repos/example/project/releases",
            statusCode: 415,
            contentType: "text/html",
            resultKind: "http_error",
            errorCode: "GITHUB_API_UPSTREAM_HTTP_ERROR_415"
          },
          {
            url: "http://127.0.0.1/private",
            statusCode: 200,
            contentType: "application/json",
            resultKind: "object"
          }
        ]
      };
      throw error;
    }
  });
  const result = await registry.execute("github_reader", null, context, 0);
  assert.equal(result.ok, false);
  assert.equal(result.error, "GITHUB_API_UPSTREAM_HTTP_ERROR_415");
  assert.deepEqual(result.data, {
    apiRequests: [{
      url: "https://api.github.com/repos/example/project/releases",
      statusCode: 415,
      contentType: "text/html",
      resultKind: "http_error",
      errorCode: "GITHUB_API_UPSTREAM_HTTP_ERROR_415"
    }]
  });
});


test("default external-tool output budget can carry a bounded full page extraction", async () => {
  const tools = new ExternalToolRegistry();
  const pageText = "正文内容".repeat(3_000);
  tools.register({
    id: "read_public_page",
    description: "bounded page reader",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
    inputSchema: (value): value is { url: string } =>
      typeof value === "object" && value !== null && "url" in value && typeof value.url === "string",
    execute: async () => ({ text: pageText })
  });
  const result = await tools.execute("read_public_page", { url: "https://example.com" }, {
    requestId: "bounded-page-output",
    signal: new AbortController().signal
  }, 0);
  assert.equal(result.ok, true);
  assert.equal((result.data as { text: string }).text, pageText);
});

test("preserves sanitized page redirect diagnostics on failure without exposing query credentials", async () => {
  const registry = new ExternalToolRegistry();
  registry.register({
    id: "page_reader_diagnostics",
    description: "Read a public page",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", properties: {} },
    inputSchema: (value): value is null => value === null,
    execute: async () => {
      const error = new Error("PUBLIC_WEB_CONTENT_TYPE_NOT_ALLOWED") as Error & { publicDiagnostics?: unknown };
      error.publicDiagnostics = {
        requestedUrl: "https://docs.example.test/start?access_token=private",
        redirects: [{
          statusCode: 302,
          from: "https://docs.example.test/start?access_token=private",
          to: "https://httpbin.org/get?session=private"
        }],
        publicPage: {
          url: "https://httpbin.org/get?session=private",
          statusCode: 200,
          contentType: "application/json",
          rawContentType: "application/json; charset=utf-8",
          responseBytes: 11,
          htmlSignatureDetected: false
        }
      };
      throw error;
    }
  });
  const result = await registry.execute("page_reader_diagnostics", null, context, 0);
  assert.equal(result.ok, false);
  assert.equal(result.error, "PUBLIC_WEB_CONTENT_TYPE_NOT_ALLOWED");
  assert.deepEqual(result.data, {
    requestedUrl: "https://docs.example.test/start?access_token=REDACTED",
    redirects: [{
      statusCode: 302,
      from: "https://docs.example.test/start?access_token=REDACTED",
      to: "https://httpbin.org/get?session=REDACTED"
    }],
    publicPage: {
      url: "https://httpbin.org/get?session=REDACTED",
      statusCode: 200,
      contentType: "application/json",
      rawContentType: "application/json; charset=utf-8",
      responseBytes: 11,
      title: null,
      qualityStatus: null,
      extractedCharacters: null,
      extractionMethod: null,
      htmlSignatureDetected: false
    }
  });
  assert.equal(JSON.stringify(result).includes("private"), false);
});

test("preserves the specific HTML content-quality failure code and sanitized diagnostics", async () => {
  const registry = new ExternalToolRegistry();
  registry.register({
    id: "short_html_page",
    description: "Read a short HTML page",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", properties: {} },
    inputSchema: (value): value is null => value === null,
    execute: async () => {
      const error = new Error("PUBLIC_WEB_CONTENT_QUALITY_INSUFFICIENT") as Error & { publicDiagnostics?: unknown };
      error.publicDiagnostics = {
        requestedUrl: "https://httpbin.org/redirect-to?url=private",
        redirects: [{ statusCode: 302, from: "https://httpbin.org/redirect-to?url=private", to: "https://example.com/" }],
        publicPage: {
          url: "https://example.com/",
          statusCode: 200,
          contentType: "text/html",
          rawContentType: "text/html; charset=utf-8",
          responseBytes: 1256,
          qualityStatus: "rejected",
          extractedCharacters: 95,
          extractionMethod: "document"
        }
      };
      throw error;
    }
  });
  const result = await registry.execute("short_html_page", null, context, 0);
  assert.equal(result.ok, false);
  assert.equal(result.error, "PUBLIC_WEB_CONTENT_QUALITY_INSUFFICIENT");
  assert.deepEqual(result.data, {
    requestedUrl: "https://httpbin.org/redirect-to?url=private",
    redirects: [{ statusCode: 302, from: "https://httpbin.org/redirect-to?url=private", to: "https://example.com/" }],
    publicPage: {
      url: "https://example.com/",
      statusCode: 200,
      contentType: "text/html",
      rawContentType: "text/html; charset=utf-8",
      responseBytes: 1256,
      title: null,
      qualityStatus: "rejected",
      extractedCharacters: 95,
      extractionMethod: "document"
    }
  });
});
 
test("does not turn a partially invalid redirect trace into an empty redirect list", async () => {
  const registry = new ExternalToolRegistry();
  registry.register({
    id: "partial_redirect_trace",
    description: "Return partial redirect diagnostics",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: { type: "object", properties: {} },
    inputSchema: (value): value is null => value === null,
    execute: async () => {
      const error = new Error("PUBLIC_WEB_CONTENT_TYPE_NOT_ALLOWED") as Error & { publicDiagnostics?: unknown };
      error.publicDiagnostics = {
        requestedUrl: "https://docs.example.com/start",
        redirects: [
          { statusCode: 302, from: "https://docs.example.com/start", to: "https://example.com/final" },
          { statusCode: 302, from: "http://127.0.0.1/private", to: "https://example.com/blocked" }
        ],
        publicPage: { url: "https://example.com/final", statusCode: 200, contentType: "application/json", responseBytes: 2 }
      };
      throw error;
    }
  });
  const result = await registry.execute("partial_redirect_trace", null, context, 0);
  assert.equal(result.ok, false);
  assert.equal(typeof result.data, "object");
  assert.equal("redirects" in (result.data as Record<string, unknown>), false);
});
