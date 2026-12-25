import type {
  ExternalToolDefinition,
  ExternalToolExecutionContext,
  ExternalToolPolicy,
  ExternalToolResult
} from "./external-tool.types.js";
import { MAX_EXTERNAL_TOOL_CALLS_PER_TURN } from "./external-tool.types.js";
import { validatePublicHttpsUrl } from "./public-url-policy.js";

const DEFAULT_POLICY: ExternalToolPolicy = {
  allowedPermissions: new Set(["public_read"]),
  maxCallsPerTurn: MAX_EXTERNAL_TOOL_CALLS_PER_TURN,
  defaultTimeoutMs: 8_000,
  maxTimeoutMs: 15_000,
  maxOutputCharacters: 10_000,
  maxOutputCharactersByTool: { read_public_page: 400_000 }
};

const SAFE_DIAGNOSTIC_CODES = new Set([
  "EXTERNAL_URL_INVALID", "EXTERNAL_URL_NOT_ALLOWED",
  "PUBLIC_WEB_DNS_TIMEOUT", "PUBLIC_WEB_DNS_INVALID", "PUBLIC_WEB_DNS_LOOKUP_FAILED",
  "PUBLIC_WEB_DNS_PIN_MISMATCH", "PUBLIC_WEB_DESTINATION_NOT_ALLOWED",
  "PUBLIC_WEB_REQUEST_CANCELLED", "PUBLIC_WEB_REQUEST_TIMEOUT", "PUBLIC_WEB_TLS_FAILED",
  "PUBLIC_WEB_RESPONSE_ABORTED", "PUBLIC_WEB_RESPONSE_INCOMPLETE",
  "PUBLIC_WEB_CONNECTION_FAILED", "PUBLIC_WEB_RESPONSE_TOO_LARGE",
  "PUBLIC_WEB_REDIRECT_NOT_ALLOWED", "PUBLIC_WEB_REDIRECT_INVALID", "PUBLIC_WEB_UPSTREAM_HTTP_ERROR",
  "PUBLIC_WEB_CONTENT_TYPE_NOT_ALLOWED", "PUBLIC_WEB_CONTENT_QUALITY_INSUFFICIENT", "PUBLIC_WEB_CONTENT_EMPTY",
  "PUBLIC_WEB_CONTENT_INCOMPLETE", "PUBLIC_WEB_URL_CREDENTIALS_NOT_ALLOWED",
  "PUBLIC_WEB_READ_FAILED", "GITHUB_API_RATE_LIMITED", "GITHUB_API_AUTH_REQUIRED",
  "GITHUB_API_FORBIDDEN", "GITHUB_API_RESOURCE_NOT_FOUND",
  "GITHUB_API_UPSTREAM_ERROR", "GITHUB_API_RESPONSE_TYPE_INVALID",
  "GITHUB_API_RESPONSE_INVALID", "GITHUB_API_RELEASE_METADATA_INCOMPLETE",
  "GITHUB_API_TAG_NOT_FOUND", "GITHUB_API_NO_RELEASE_OR_TAG_DATA", "GITHUB_API_RESULT_TOO_LARGE",
  "GITHUB_API_ENDPOINT_NOT_SUPPORTED",
  "WEB_SEARCH_TIMEOUT", "WEB_SEARCH_CANCELLED", "WEB_SEARCH_UPSTREAM_HTTP_ERROR",
  "WEB_SEARCH_RESPONSE_TOO_LARGE", "WEB_SEARCH_RESPONSE_EMPTY",
  "WEB_SEARCH_RESPONSE_INVALID", "WEB_SEARCH_RESPONSE_TYPE_INVALID",
  "WEB_SEARCH_QUERY_INVALID", "SEARXNG_CONFIGURATION_INVALID", "SEARXNG_BASE_URL_INVALID"
]);

function safeToolError(error: unknown): string {
  if (!(error instanceof Error)) return "TOOL_EXECUTION_FAILED";
  const code = error.message;
  if (SAFE_DIAGNOSTIC_CODES.has(code)) return code;
  const prefix = ["PUBLIC_WEB_UPSTREAM_HTTP_ERROR_", "GITHUB_API_UPSTREAM_HTTP_ERROR_", "WEB_SEARCH_UPSTREAM_HTTP_ERROR_"].find(value => code.startsWith(value));
  const status = prefix ? code.slice(prefix.length) : "";
  if (prefix && status.length === 3 && [...status].every(character => character >= "0" && character <= "9") && Number(status) >= 100 && Number(status) <= 599) return code;
  const cause = "cause" in error && typeof error.cause === "object" && error.cause !== null
    ? error.cause as Record<string, unknown> : {};
  const systemCode = "code" in error && typeof error.code === "string"
    ? error.code
    : typeof cause.code === "string" ? cause.code : "";
  if (["ENOTFOUND", "EAI_AGAIN", "ENODATA"].includes(systemCode)) return "PUBLIC_WEB_DNS_LOOKUP_FAILED";
  if (systemCode.startsWith("ERR_TLS") || systemCode.startsWith("CERT_")) return "PUBLIC_WEB_TLS_FAILED";
  if (["ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH"].includes(systemCode)) return "PUBLIC_WEB_CONNECTION_FAILED";
  return "TOOL_EXECUTION_FAILED";
}

const SENSITIVE_QUERY_KEY = /(?:access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|client[_-]?secret|password|passwd|secret|authorization|credential|session|cookie|signature|(^|[_-])sig($|[_-]))/iu;

function redactSensitiveQueryValues(url: URL): void {
  for (const key of new Set(url.searchParams.keys())) {
    if (!SENSITIVE_QUERY_KEY.test(key)) continue;
    const values = url.searchParams.getAll(key);
    url.searchParams.delete(key);
    for (const _value of values) url.searchParams.append(key, "REDACTED");
  }
}

function safeDiagnosticHttpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2_048) return null;
  try {
    const url = validatePublicHttpsUrl(value);
    redactSensitiveQueryValues(url);
    url.hash = "";
    return url.toString().slice(0, 500);
  } catch {
    return null;
  }
}

function safePublicRedirects(value: unknown): Array<{ statusCode: number; from: string; to: string }> | null {
  if (!Array.isArray(value) || value.length > 4) return null;
  const redirects = value.flatMap(item => {
    if (typeof item !== "object" || item === null) return [];
    const redirect = item as Record<string, unknown>;
    const statusCode = redirect.statusCode;
    const from = safeDiagnosticHttpsUrl(redirect.from);
    const to = safeDiagnosticHttpsUrl(redirect.to);
    if (!from || !to || !Number.isInteger(statusCode) ||
        ![301, 302, 303, 307, 308].includes(Number(statusCode))) return [];
    return [{ statusCode: Number(statusCode), from, to }];
  });
  // A partially rejected redirect array is incomplete evidence, not proof of no redirect.
  return redirects.length === value.length ? redirects : null;
}

function safeToolFailureData(error: unknown): unknown {
  if (!(error instanceof Error) || typeof error !== "object" || error === null) return undefined;
  const diagnostics = (error as Error & { publicDiagnostics?: unknown }).publicDiagnostics;
  if (typeof diagnostics !== "object" || diagnostics === null) return undefined;
  const source = diagnostics as Record<string, unknown>;
  const output: Record<string, unknown> = {};

  if (Array.isArray(source.apiRequests)) {
    const apiRequests = source.apiRequests.slice(0, 8).flatMap(item => {
      if (typeof item !== "object" || item === null) return [];
      const value = item as Record<string, unknown>;
      if (typeof value.url !== "string" || value.url.length > 500 ||
          !Number.isInteger(value.statusCode) || Number(value.statusCode) < 100 || Number(value.statusCode) > 599 ||
          typeof value.contentType !== "string" || value.contentType.length > 100 ||
          !["empty_array", "array", "object", "http_error", "invalid_json"].includes(String(value.resultKind))) return [];
      let url: URL;
      try { url = new URL(value.url); } catch { return []; }
      if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "api.github.com" ||
          url.username || url.password) return [];
      const itemCount = Number.isSafeInteger(value.itemCount) && Number(value.itemCount) >= 0
        ? Number(value.itemCount) : undefined;
      const responsePreview = value.responsePreview === "[]" && value.resultKind === "empty_array" ? "[]" : undefined;
      const errorCode = typeof value.errorCode === "string" && /^[A-Z0-9_]{1,100}$/.test(value.errorCode)
        ? value.errorCode : undefined;
      return [{
        url: url.toString(),
        statusCode: Number(value.statusCode),
        contentType: value.contentType,
        resultKind: value.resultKind,
        ...(itemCount === undefined ? {} : { itemCount }),
        ...(responsePreview === undefined ? {} : { responsePreview }),
        ...(errorCode === undefined ? {} : { errorCode })
      }];
    });
    if (apiRequests.length > 0) output.apiRequests = apiRequests;
  }

  const requestedUrl = safeDiagnosticHttpsUrl(source.requestedUrl);
  if (requestedUrl) output.requestedUrl = requestedUrl;
  const redirects = safePublicRedirects(source.redirects);
  if (redirects !== null) output.redirects = redirects;

  if (typeof source.publicPage === "object" && source.publicPage !== null) {
    const value = source.publicPage as Record<string, unknown>;
    const url = safeDiagnosticHttpsUrl(value.url);
    const candidate = typeof value.candidateCharacters === "object" && value.candidateCharacters !== null
      ? value.candidateCharacters as Record<string, unknown> : {};
    const safeCount = (item: unknown): number | undefined =>
      Number.isSafeInteger(item) && Number(item) >= 0 && Number(item) <= 1_000_000 ? Number(item) : undefined;
    const responseBytes = safeCount(value.responseBytes);
    const mainCharacters = safeCount(candidate.main);
    const articleCharacters = safeCount(candidate.article);
    const documentCharacters = safeCount(candidate.document);
    const statusCode = Number.isInteger(value.statusCode) && Number(value.statusCode) >= 100 && Number(value.statusCode) <= 599
      ? Number(value.statusCode) : undefined;
    const contentType = typeof value.contentType === "string" && value.contentType.length <= 100
      ? value.contentType : undefined;
    const rawContentType = typeof value.rawContentType === "string" && value.rawContentType.length <= 200
      ? value.rawContentType : undefined;
    if (url || statusCode !== undefined || contentType !== undefined || responseBytes !== undefined) {
      output.publicPage = {
        ...(url ? { url } : {}),
        ...(statusCode === undefined ? {} : { statusCode }),
        ...(contentType === undefined ? {} : { contentType }),
        ...(rawContentType === undefined ? {} : { rawContentType }),
        ...(responseBytes === undefined ? {} : { responseBytes }),
        title: typeof value.title === "string" ? value.title.slice(0, 240) : null,
        qualityStatus: typeof value.qualityStatus === "string" ? value.qualityStatus.slice(0, 40) : null,
        extractedCharacters: safeCount(value.extractedCharacters) ?? null,
        extractionMethod: ["main", "article", "content", "document", "linked-content"].includes(String(value.extractionMethod))
          ? value.extractionMethod : null,
        ...(candidate.main === undefined && candidate.article === undefined && candidate.document === undefined ? {} : {
          candidateCharacters: {
            main: mainCharacters ?? 0,
            article: articleCharacters ?? 0,
            document: documentCharacters ?? 0
          }
        }),
        ...(typeof value.htmlSignatureDetected === "boolean" ? { htmlSignatureDetected: value.htmlSignatureDetected } : {}),
        ...(value.blockedRedirect === true ? { blockedRedirect: true } : {})
      };
    }
  }
  return Object.keys(output).length > 0 ? output : undefined;
}

export class ExternalToolRegistry {
  private readonly tools = new Map<string, ExternalToolDefinition<unknown, unknown>>();

  private readonly policy: ExternalToolPolicy;

  constructor(policy: ExternalToolPolicy = DEFAULT_POLICY) {
    const positiveIntegers = [
      policy.maxCallsPerTurn,
      policy.defaultTimeoutMs,
      policy.maxTimeoutMs,
      policy.maxOutputCharacters,
      ...Object.values(policy.maxOutputCharactersByTool ?? {})
    ];
    if (positiveIntegers.some(value => !Number.isSafeInteger(value) || value <= 0)) {
      throw new Error("EXTERNAL_TOOL_POLICY_INVALID");
    }
    if (policy.defaultTimeoutMs > policy.maxTimeoutMs ||
      policy.allowedPermissions.size === 0 ||
      [...policy.allowedPermissions].some(permission => permission !== "public_read")) {
      throw new Error("EXTERNAL_TOOL_POLICY_INVALID");
    }
    const outputOverrides = policy.maxOutputCharactersByTool ?? {};
    if (Object.keys(outputOverrides).some(key => !/^[a-z][a-z0-9_]{1,63}$/.test(key))) {
      throw new Error("EXTERNAL_TOOL_POLICY_INVALID");
    }
    this.policy = {
      ...policy,
      allowedPermissions: new Set(policy.allowedPermissions),
      maxOutputCharactersByTool: { ...outputOverrides }
    };
  }

  register<TInput, TOutput>(tool: ExternalToolDefinition<TInput, TOutput>): void {
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(tool.id)) {
      throw new Error("EXTERNAL_TOOL_ID_INVALID");
    }
    if (this.tools.has(tool.id)) throw new Error("EXTERNAL_TOOL_ALREADY_REGISTERED");
    if (tool.permission !== "public_read" || tool.trust !== "untrusted_public_data") {
      throw new Error("EXTERNAL_TOOL_PERMISSION_UNSUPPORTED");
    }
    this.tools.set(tool.id, tool as ExternalToolDefinition<unknown, unknown>);
  }

  validateReadOnlyInput(toolId: string, input: unknown): boolean {
    const tool = this.tools.get(toolId);
    return Boolean(tool && tool.permission === "public_read" &&
      tool.trust === "untrusted_public_data" && tool.inputSchema(input));
  }

  list(): ReadonlyArray<Pick<ExternalToolDefinition, "id" | "description" | "permission" | "trust" | "parameters">> {
    return [...this.tools.values()].map(({ id, description, permission, trust, parameters }) => ({
      id, description, permission, trust, parameters
    }));
  }

  async execute(
    toolId: string,
    input: unknown,
    context: ExternalToolExecutionContext,
    callCount: number
  ): Promise<ExternalToolResult> {
    const startedAt = Date.now();
    const tool = this.tools.get(toolId);
    const result = (ok: boolean, error?: ExternalToolResult["error"], data?: unknown): ExternalToolResult => ({
      toolId, ok, trust: "untrusted_public_data",
      ...(data === undefined ? {} : { data }),
      ...(error === undefined ? {} : { error }),
      durationMs: Math.max(0, Date.now() - startedAt)
    });

    if (!tool) return result(false, "TOOL_NOT_FOUND");
    if (!this.policy.allowedPermissions.has(tool.permission)) return result(false, "TOOL_PERMISSION_DENIED");
    if (!Number.isInteger(callCount) || callCount < 0 || callCount >= this.policy.maxCallsPerTurn) {
      return result(false, "TOOL_PERMISSION_DENIED");
    }
    if (!tool.inputSchema(input)) return result(false, "TOOL_INPUT_INVALID");
    if (context.signal.aborted) return result(false, "TOOL_CANCELLED");

    if (tool.timeoutMs !== undefined && (!Number.isSafeInteger(tool.timeoutMs) || tool.timeoutMs <= 0)) {
      return result(false, "TOOL_EXECUTION_FAILED");
    }
    if (tool.maxOutputCharacters !== undefined &&
      (!Number.isSafeInteger(tool.maxOutputCharacters) || tool.maxOutputCharacters <= 0)) {
      return result(false, "TOOL_EXECUTION_FAILED");
    }
    const timeoutMs = Math.min(
      tool.timeoutMs ?? this.policy.defaultTimeoutMs,
      this.policy.maxTimeoutMs
    );
    const controller = new AbortController();
    const abort = () => controller.abort(context.signal.reason);
    context.signal.addEventListener("abort", abort, { once: true });

    let timeout: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    try {
      const execution = Promise.resolve().then(() =>
        tool.execute(input, { ...context, signal: controller.signal })
      );
      const deadline = new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => {
          timedOut = true;
          controller.abort(new Error("TOOL_TIMEOUT"));
          reject(new Error("TOOL_TIMEOUT"));
        }, timeoutMs);
      });
      const cancellation = new Promise<never>((_resolve, reject) => {
        controller.signal.addEventListener("abort", () => reject(new Error("TOOL_CANCELLED")), { once: true });
      });
      const data = await Promise.race([execution, deadline, cancellation]);
      let serialized: string;
      try {
        serialized = JSON.stringify(data);
      } catch {
        return result(false, "TOOL_EXECUTION_FAILED");
      }
      const policyOutputLimit = this.policy.maxOutputCharactersByTool?.[toolId] ?? this.policy.maxOutputCharacters;
      const outputLimit = Math.min(tool.maxOutputCharacters ?? policyOutputLimit, policyOutputLimit);
      if (serialized === undefined || Buffer.byteLength(serialized, "utf8") > outputLimit) {
        return result(false, "TOOL_OUTPUT_TOO_LARGE");
      }
      return result(true, undefined, data);
    } catch (error) {
      if (timedOut) return result(false, "TOOL_TIMEOUT");
      if (context.signal.aborted) return result(false, "TOOL_CANCELLED");
      return result(false, safeToolError(error), safeToolFailureData(error));
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      context.signal.removeEventListener("abort", abort);
    }
  }
}
