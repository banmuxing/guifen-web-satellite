import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync,
  renameSync, writeFileSync
} from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

export interface CoreEvaluationAdapterConfig {
  readonly baseUrl: string;
  readonly allowedHostnames: readonly string[];
  readonly deviceToken: string;
  readonly allowedOrigin: string;
  readonly conversationId: string;
  readonly ensureConversation?: boolean;
  readonly runId: string;
  readonly artifactDirectory: string;
  readonly expectedProvider?: string;
  readonly expectedModel?: string;
  readonly expectedCoreCommitSha?: string;
  readonly requireEvidence?: boolean;
  readonly requestTimeoutMs?: number;
  readonly pollIntervalMs?: number;
  readonly maxPollAttempts?: number;
  readonly fetchImpl?: typeof fetch;
}

export interface CoreEvaluationExecution {
  readonly requestId: string;
  readonly turnId: string;
  readonly rawAnswerRef: string;
  readonly traceRefs: readonly string[];
  readonly traceStatus: "available" | "unavailable";
  readonly tokenUsage: {
    readonly inputTokens: number | null;
    readonly outputTokens: number | null;
    readonly totalTokens: number | null;
    readonly cacheHitInputTokens: number | null;
    readonly cacheMissInputTokens: number | null;
    readonly reasoningTokens: number | null;
  } | null;
  readonly latencyMs: number;
}

export class CoreEvaluationAdapterError extends Error {
  constructor(
    readonly code: string,
    readonly outcome: "not_accepted" | "terminal_failure" | "indeterminate"
  ) {
    super(code);
    this.name = "CoreEvaluationAdapterError";
  }
}

interface CoreTurn {
  id: string;
  requestId: string;
  status: "accepted" | "processing" | "indeterminate" | "completed" | "failed";
  errorCode?: string | null;
}

interface CoreMessage {
  id: string;
  role: string;
  content: string;
}

interface RequestStatusBody {
  turn?: CoreTurn;
  assistantMessage?: CoreMessage | null;
}

function safeSegment(value: string): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(value)) {
    throw new Error("CORE_EVALUATION_IDENTIFIER_INVALID");
  }
  return value;
}

export function createEvaluationRequestId(runId: string, caseId: string, prompt: string): string {
  safeSegment(runId);
  safeSegment(caseId);
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 32_000) {
    throw new Error("CORE_EVALUATION_PROMPT_INVALID");
  }
  const digest = createHash("sha256").update(runId + "\0" + caseId + "\0" + prompt, "utf8").digest("hex").slice(0, 48);
  return "eval-" + digest;
}

function validateConfig(config: CoreEvaluationAdapterConfig): URL {
  const url = new URL(config.baseUrl);
  if (url.protocol !== "http:" || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("CORE_EVALUATION_BASE_URL_INVALID");
  }
  const hostname = url.hostname.toLowerCase();
  const allowed = config.allowedHostnames.map(value => value.toLowerCase());
  if (allowed.length === 0 || !allowed.includes(hostname) ||
      !/^(?:localhost|127\.0\.0\.1|\[::1\]|[a-z0-9.-]+\.test|[a-z0-9.-]+\.internal|guifen-core-eval)$/.test(hostname)) {
    throw new Error("CORE_EVALUATION_TARGET_NOT_ALLOWLISTED");
  }
  let origin: URL;
  try { origin = new URL(config.allowedOrigin); }
  catch { throw new Error("CORE_EVALUATION_AUTH_CONFIGURATION_INVALID"); }
  if (typeof config.deviceToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(config.deviceToken) ||
      (origin.protocol !== "http:" && origin.protocol !== "https:") ||
      origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash ||
      origin.origin !== config.allowedOrigin) {
    throw new Error("CORE_EVALUATION_AUTH_CONFIGURATION_INVALID");
  }
  safeSegment(config.runId);
  safeSegment(config.conversationId);
  if (config.expectedCoreCommitSha !== undefined && !/^[a-f0-9]{40}$/i.test(config.expectedCoreCommitSha)) {
    throw new Error("CORE_EVALUATION_EXPECTED_BUILD_COMMIT_INVALID");
  }
  if (!isAbsolute(config.artifactDirectory)) throw new Error("CORE_EVALUATION_ARTIFACT_PATH_INVALID");
  const artifactDirectory = resolve(config.artifactDirectory);
  const parent = realpathSync(dirname(artifactDirectory));
  const canonical = existsSync(artifactDirectory)
    ? realpathSync(artifactDirectory)
    : resolve(parent, artifactDirectory.slice(dirname(artifactDirectory).length + 1));
  const rel = relative(realpathSync(process.cwd()), canonical);
  if (rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel))) {
    throw new Error("CORE_EVALUATION_ARTIFACTS_MUST_BE_OUTSIDE_REPOSITORY");
  }
  const timeout = config.requestTimeoutMs ?? 15_000;
  const poll = config.pollIntervalMs ?? 500;
  const attempts = config.maxPollAttempts ?? 20;
  if (!Number.isSafeInteger(timeout) || timeout < 1000 || timeout > 120_000 ||
      !Number.isSafeInteger(poll) || poll < 0 || poll > 10_000 ||
      !Number.isSafeInteger(attempts) || attempts < 1 || attempts > 120) {
    throw new Error("CORE_EVALUATION_TIMING_CONFIGURATION_INVALID");
  }
  return url;
}

function parseObject(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function parseTurn(body: unknown): CoreTurn | null {
  const root = parseObject(body);
  const turn = parseObject(root?.turn);
  if (!turn || typeof turn.id !== "string" || typeof turn.requestId !== "string" ||
      !["accepted", "processing", "indeterminate", "completed", "failed"].includes(String(turn.status))) {
    return null;
  }
  return turn as unknown as CoreTurn;
}

function parseAssistantMessage(body: unknown): CoreMessage | null {
  const root = parseObject(body);
  const message = parseObject(root?.assistantMessage);
  if (!message || typeof message.id !== "string" ||
      message.role !== "assistant" || typeof message.content !== "string" ||
      !message.content.trim()) return null;
  return message as unknown as CoreMessage;
}

export class CoreEvaluationAdapter {
  private readonly baseUrl: URL;
  private readonly fetchImpl: typeof fetch;
  private conversationReady = false;

  constructor(private readonly config: CoreEvaluationAdapterConfig) {
    this.baseUrl = validateConfig(config);
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async executeCase(caseIdValue: string, prompt: string): Promise<CoreEvaluationExecution> {
    const caseId = safeSegment(caseIdValue);
    if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 32_000) {
      throw new CoreEvaluationAdapterError("CORE_EVALUATION_PROMPT_INVALID", "not_accepted");
    }
    const requestId = createEvaluationRequestId(this.config.runId, caseId, prompt);
    const startedAt = Date.now();
    const headers = {
      cookie: "__Secure-guifen_core=" + this.config.deviceToken,
      accept: "application/json"
    };
    const messageUrl = new URL(
      "/core/v1/conversations/" + encodeURIComponent(this.config.conversationId) + "/messages",
      this.baseUrl
    ).toString();

    let capabilitiesResponse: Response;
    try {
      capabilitiesResponse = await this.fetchWithTimeout(
        new URL("/core/v1/capabilities", this.baseUrl).toString(),
        { method: "GET", headers, redirect: "error" }
      );
    } catch {
      throw new CoreEvaluationAdapterError("CORE_EVALUATION_CAPABILITIES_UNREACHABLE", "not_accepted");
    }
    if (!capabilitiesResponse.ok) {
      throw new CoreEvaluationAdapterError("CORE_EVALUATION_CAPABILITIES_UNAVAILABLE", "not_accepted");
    }
    let capabilities: unknown;
    try { capabilities = await capabilitiesResponse.json(); }
    catch { throw new CoreEvaluationAdapterError("CORE_EVALUATION_CAPABILITIES_INVALID", "not_accepted"); }
    const capabilityRoot = parseObject(capabilities);
    const backend = parseObject(capabilityRoot?.backendProtocol);
    const semantics = parseObject(capabilityRoot?.statusSemantics);
    if (this.config.expectedCoreCommitSha !== undefined) {
      const build = parseObject(capabilityRoot?.build);
      if (typeof build?.commitSha !== "string" || !/^[a-f0-9]{40}$/i.test(build.commitSha)) {
        throw new CoreEvaluationAdapterError("CORE_EVALUATION_BUILD_IDENTITY_UNAVAILABLE", "not_accepted");
      }
      if (build.commitSha.toLowerCase() !== this.config.expectedCoreCommitSha.toLowerCase()) {
        throw new CoreEvaluationAdapterError("CORE_EVALUATION_BUILD_COMMIT_MISMATCH", "not_accepted");
      }
    }
    if (backend?.mode !== "request-id" || backend.idempotency !== true ||
        backend.statusQuery !== true || semantics?.notFound !== "unknown" ||
        semantics.indeterminate !== "unknown") {
      throw new CoreEvaluationAdapterError("CORE_EVALUATION_PROTOCOL_UNSUPPORTED", "not_accepted");
    }

    if (this.config.ensureConversation) await this.ensureConversation(headers);

    let submitResponse: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        submitResponse = await this.fetchWithTimeout(messageUrl, {
          method: "POST",
          headers: {
            ...headers,
            origin: this.config.allowedOrigin,
            "content-type": "application/json"
          },
          body: JSON.stringify({ requestId, content: prompt }),
          redirect: "error"
        });
      } catch {
        // Never resubmit after a transport failure; reconcile the original request ID.
        break;
      }
      if (submitResponse.status !== 429) break;
      if (attempt === 1) {
        throw new CoreEvaluationAdapterError("CORE_EVALUATION_SUBMISSION_RATE_LIMITED", "not_accepted");
      }
      await this.waitForRetryAfter(submitResponse);
    }

    if (submitResponse && [400, 401, 403, 413, 422, 429].includes(submitResponse.status)) {
      throw new CoreEvaluationAdapterError("CORE_EVALUATION_SUBMISSION_REJECTED", "not_accepted");
    }
    if (submitResponse && submitResponse.status >= 200 && submitResponse.status < 300) {
      let body: unknown;
      try { body = await submitResponse.json(); }
      catch { body = null; }
      const turn = parseTurn(body);
      if (turn?.requestId === requestId && turn.status === "completed") {
        const message = parseAssistantMessage(body);
        if (!message) throw new CoreEvaluationAdapterError("CORE_EVALUATION_COMPLETED_WITHOUT_ANSWER", "indeterminate");
        return await this.persistAnswer(caseId, requestId, turn.id, message.content, startedAt);
      }
      // A 202 or malformed 2xx is resolved only by querying the same request ID.
    }

    return this.reconcileOriginalRequest(caseId, requestId, startedAt);
  }

  private async ensureConversation(headers: Record<string, string>): Promise<void> {
    if (this.conversationReady) return;
    const url = new URL("/core/v1/conversations", this.baseUrl).toString();
    let response: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        response = await this.fetchWithTimeout(url, {
          method: "POST",
          headers: {
            ...headers,
            origin: this.config.allowedOrigin,
            "content-type": "application/json"
          },
          body: JSON.stringify({ id: this.config.conversationId, title: "Evaluation" }),
          redirect: "error"
        });
      } catch {
        if (attempt === 1) {
          throw new CoreEvaluationAdapterError("CORE_EVALUATION_CONVERSATION_BOOTSTRAP_UNREACHABLE", "not_accepted");
        }
        // The endpoint is idempotent for this principal and requested ID; retrying is safe.
        continue;
      }
      if (response.status === 429 && attempt === 0) {
        await this.waitForRetryAfter(response);
        continue;
      }
      break;
    }
    if (!response?.ok) {
      const code = response?.status === 409
        ? "CORE_EVALUATION_CONVERSATION_ID_CONFLICT"
        : response?.status === 429
          ? "CORE_EVALUATION_CONVERSATION_RATE_LIMITED"
          : "CORE_EVALUATION_CONVERSATION_BOOTSTRAP_REJECTED";
      throw new CoreEvaluationAdapterError(code, "not_accepted");
    }
    let body: unknown;
    try { body = await response.json(); }
    catch { throw new CoreEvaluationAdapterError("CORE_EVALUATION_CONVERSATION_RESPONSE_INVALID", "not_accepted"); }
    const root = parseObject(body);
    const conversation = parseObject(root?.conversation);
    if (conversation?.id !== this.config.conversationId) {
      throw new CoreEvaluationAdapterError("CORE_EVALUATION_CONVERSATION_ID_MISMATCH", "not_accepted");
    }
    this.conversationReady = true;
  }

  private async waitForRetryAfter(response: Response): Promise<void> {
    const raw = response.headers.get("retry-after");
    const seconds = raw && /^\d{1,3}$/.test(raw) ? Number(raw) : 60;
    if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 120) {
      throw new CoreEvaluationAdapterError("CORE_EVALUATION_RETRY_AFTER_INVALID", "not_accepted");
    }
    await new Promise(resolveDelay => setTimeout(resolveDelay, seconds * 1000));
  }

  /** Reconcile a previously journaled request without issuing another POST. */
  async reconcileCase(caseIdValue: string, prompt: string): Promise<CoreEvaluationExecution> {
    const caseId = safeSegment(caseIdValue);
    const requestId = createEvaluationRequestId(this.config.runId, caseId, prompt);
    return this.reconcileOriginalRequest(caseId, requestId, Date.now());
  }

  private async reconcileOriginalRequest(
    caseId: string, requestId: string, startedAt: number
  ): Promise<CoreEvaluationExecution> {
    const statusUrl = new URL(
      "/core/v1/requests/" + encodeURIComponent(requestId), this.baseUrl
    ).toString();
    for (let attempt = 0; attempt < (this.config.maxPollAttempts ?? 20); attempt += 1) {
      let response: Response;
      try {
        response = await this.fetchWithTimeout(statusUrl, {
          method: "GET",
          headers: {
            cookie: "__Secure-guifen_core=" + this.config.deviceToken,
            accept: "application/json"
          },
          redirect: "error"
        });
      } catch {
        throw new CoreEvaluationAdapterError("CORE_EVALUATION_REQUEST_STATUS_UNREACHABLE", "indeterminate");
      }
      if (response.status === 404 || response.status >= 500) {
        throw new CoreEvaluationAdapterError("CORE_EVALUATION_REQUEST_STATUS_UNKNOWN", "indeterminate");
      }
      if (!response.ok) {
        throw new CoreEvaluationAdapterError("CORE_EVALUATION_REQUEST_STATUS_REJECTED", "indeterminate");
      }
      let body: unknown;
      try { body = await response.json(); }
      catch { throw new CoreEvaluationAdapterError("CORE_EVALUATION_REQUEST_STATUS_INVALID", "indeterminate"); }
      const turn = parseTurn(body);
      if (!turn || turn.requestId !== requestId) {
        throw new CoreEvaluationAdapterError("CORE_EVALUATION_REQUEST_ID_MISMATCH", "indeterminate");
      }
      if (turn.status === "completed") {
        const message = parseAssistantMessage(body);
        if (!message) throw new CoreEvaluationAdapterError("CORE_EVALUATION_COMPLETED_WITHOUT_ANSWER", "indeterminate");
        return await this.persistAnswer(caseId, requestId, turn.id, message.content, startedAt);
      }
      if (turn.status === "failed") {
        throw new CoreEvaluationAdapterError("CORE_EVALUATION_CORE_TURN_FAILED", "terminal_failure");
      }
      if (turn.status === "indeterminate") {
        throw new CoreEvaluationAdapterError("CORE_EVALUATION_CORE_TURN_INDETERMINATE", "indeterminate");
      }
      if (attempt + 1 < (this.config.maxPollAttempts ?? 20)) {
        await new Promise(resolveDelay => setTimeout(resolveDelay, this.config.pollIntervalMs ?? 500));
      }
    }
    throw new CoreEvaluationAdapterError("CORE_EVALUATION_POLL_LIMIT_REACHED", "indeterminate");
  }

  private async persistAnswer(
    caseId: string, requestId: string, turnId: string, answer: string, startedAt: number
  ): Promise<CoreEvaluationExecution> {
    const requestedDirectory = resolve(this.config.artifactDirectory);
    mkdirSync(requestedDirectory, { recursive: true, mode: 0o700 });
    const directory = realpathSync(requestedDirectory);
    const repository = realpathSync(process.cwd());
    const relativeDirectory = relative(repository, directory);
    if (relativeDirectory === "" ||
        (relativeDirectory !== ".." && !relativeDirectory.startsWith(".." + sep) && !isAbsolute(relativeDirectory))) {
      throw new CoreEvaluationAdapterError("CORE_EVALUATION_ARTIFACTS_MUST_BE_OUTSIDE_REPOSITORY", "indeterminate");
    }
    // mkdir's mode is ignored when the directory already exists; enforce privacy only after path validation.
    chmodSync(directory, 0o700);
    const evidence = await this.captureEvidence(caseId, requestId, turnId, directory);
    if (this.config.requireEvidence && !evidence.traceRef) {
      throw new CoreEvaluationAdapterError("CORE_EVALUATION_EVIDENCE_UNAVAILABLE", "indeterminate");
    }
    const filename = "answer-" + caseId.replace(/[^A-Za-z0-9._-]/g, "_") + ".json";
    const target = resolve(directory, filename);
    if (existsSync(target)) {
      try {
        const stat = lstatSync(target);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("artifact is not a regular file");
        const existing = JSON.parse(readFileSync(target, "utf8")) as Record<string, unknown>;
        if (existing.schema_version !== "1.0.0" || existing.run_id !== this.config.runId ||
            existing.case_id !== caseId || existing.request_id !== requestId ||
            existing.turn_id !== turnId || existing.answer !== answer) {
          throw new Error("artifact does not match the original request");
        }
        chmodSync(target, 0o600);
        return {
          requestId, turnId, rawAnswerRef: target,
          traceRefs: evidence.traceRef ? [evidence.traceRef] : [],
          traceStatus: evidence.traceRef ? "available" : "unavailable",
          tokenUsage: evidence.tokenUsage,
          latencyMs: Math.max(0, Date.now() - startedAt)
        };
      } catch {
        throw new CoreEvaluationAdapterError("CORE_EVALUATION_ARTIFACT_CONFLICT", "indeterminate");
      }
    }
    const temporary = target + ".tmp-" + randomUUID();
    const fd = openSync(temporary, "wx", 0o600);
    try {
      writeFileSync(fd, JSON.stringify({
        schema_version: "1.0.0",
        run_id: this.config.runId,
        case_id: caseId,
        request_id: requestId,
        turn_id: turnId,
        answer,
        captured_at: new Date().toISOString(),
        trace_status: evidence.traceRef ? "available" : "unavailable",
        trace_ref: evidence.traceRef,
        token_usage: evidence.tokenUsage
      }, null, 2) + "\n", "utf8");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, target);
    const directoryFd = openSync(directory, "r");
    try { fsyncSync(directoryFd); } finally { closeSync(directoryFd); }
    return {
      requestId, turnId, rawAnswerRef: target,
      traceRefs: evidence.traceRef ? [evidence.traceRef] : [],
      traceStatus: evidence.traceRef ? "available" : "unavailable",
      tokenUsage: evidence.tokenUsage,
      latencyMs: Math.max(0, Date.now() - startedAt)
    };
  }

  private async captureEvidence(
    caseId: string, requestId: string, turnId: string, directory: string
  ): Promise<{
    traceRef: string | null;
    tokenUsage: CoreEvaluationExecution["tokenUsage"];
  }> {
    try {
      const response = await this.fetchWithTimeout(
        new URL("/core/v1/requests/" + encodeURIComponent(requestId) + "/evidence", this.baseUrl).toString(),
        {
          method: "GET",
          headers: {
            cookie: "__Secure-guifen_core=" + this.config.deviceToken,
            accept: "application/json"
          },
          redirect: "error"
        }
      );
      if (!response.ok) return { traceRef: null, tokenUsage: null };
      const root = parseObject(await response.json());
      const turn = parseObject(root?.turn);
      const invocation = parseObject(root?.modelInvocation);
      const usage = parseObject(invocation?.usage);
      const rawExecutions = root?.researchExecutions;
      if (root?.evidenceVersion !== 1 || turn?.status !== "completed" ||
          invocation?.status !== "completed" || !usage || !Array.isArray(rawExecutions)) {
        return { traceRef: null, tokenUsage: null };
      }
      const deterministicCore = invocation.provider === "core" &&
        typeof invocation.model === "string" && [
          "deterministic-clarification",
          "deterministic-research-audit-guidance",
          "deterministic-page-provenance"
        ].includes(invocation.model);
      if (!deterministicCore && (
          (this.config.expectedProvider !== undefined && invocation.provider !== this.config.expectedProvider) ||
          (this.config.expectedModel !== undefined && invocation.model !== this.config.expectedModel))) {
        return { traceRef: null, tokenUsage: null };
      }
      if (deterministicCore && [
        "inputTokens", "outputTokens", "totalTokens",
        "cacheHitInputTokens", "cacheMissInputTokens", "reasoningTokens"
      ].some(key => usage[key] !== null)) {
        return { traceRef: null, tokenUsage: null };
      }
      const count = (value: unknown): number | null =>
        value === null ? null : Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : null;
      const tokenUsage = {
        inputTokens: count(usage.inputTokens),
        outputTokens: count(usage.outputTokens),
        totalTokens: count(usage.totalTokens),
        cacheHitInputTokens: count(usage.cacheHitInputTokens),
        cacheMissInputTokens: count(usage.cacheMissInputTokens),
        reasoningTokens: count(usage.reasoningTokens)
      };
      const executions = rawExecutions.map(value => {
        const item = parseObject(value);
        const diagnostics = parseObject(item?.publicDiagnostics);
        if (!item || (item.publicDiagnostics !== undefined && !diagnostics) ||
            typeof item.id !== "string" || !Number.isSafeInteger(item.sequenceNo) ||
            typeof item.toolId !== "string" ||
            !["pending", "succeeded", "failed", "indeterminate"].includes(String(item.status)) ||
            typeof item.startedAt !== "string" ||
            !(item.completedAt === null || typeof item.completedAt === "string") ||
            !(item.durationMs === null || (Number.isSafeInteger(item.durationMs) && Number(item.durationMs) >= 0)) ||
            !(item.errorCode === null || typeof item.errorCode === "string") ||
            !(item.resultSha256 === null || (typeof item.resultSha256 === "string" && /^[a-f0-9]{64}$/i.test(item.resultSha256))) ||
            typeof item.reused !== "boolean" ||
            !(item.targetUrl === null || (typeof item.targetUrl === "string" && item.targetUrl.startsWith("https://"))) ||
            (diagnostics !== null && (
              (diagnostics.requestedUrl !== undefined &&
                (typeof diagnostics.requestedUrl !== "string" || !diagnostics.requestedUrl.startsWith("https://"))) ||
              (diagnostics.redirects !== undefined &&
                (!Array.isArray(diagnostics.redirects) || diagnostics.redirects.length > 4 ||
                  diagnostics.redirects.some(value => {
                    const redirect = parseObject(value);
                    return !redirect || !Number.isInteger(redirect.statusCode) ||
                      ![301, 302, 303, 307, 308].includes(Number(redirect.statusCode)) ||
                      typeof redirect.from !== "string" || !redirect.from.startsWith("https://") ||
                      typeof redirect.to !== "string" || !redirect.to.startsWith("https://");
                  }))) ||
              (diagnostics.publicPage !== undefined && !parseObject(diagnostics.publicPage))
            ))) {
          throw new Error("CORE_EVALUATION_EVIDENCE_INVALID");
        }
        return {
          id: item.id,
          sequenceNo: item.sequenceNo,
          toolId: item.toolId,
          status: item.status,
          startedAt: item.startedAt,
          completedAt: item.completedAt,
          durationMs: item.durationMs,
          errorCode: item.errorCode,
          resultSha256: item.resultSha256,
          reused: item.reused,
          targetUrl: item.targetUrl,
          ...(diagnostics === null ? {} : { publicDiagnostics: diagnostics })
        };
      });
      const evidenceArtifact = {
        schema_version: "1.0.0",
        run_id: this.config.runId,
        case_id: caseId,
        request_id: requestId,
        turn_id: turnId,
        provider: typeof invocation.provider === "string" ? invocation.provider : null,
        model: typeof invocation.model === "string" ? invocation.model : null,
        execution_kind: deterministicCore ? "deterministic_core" : "provider_model",
        status: invocation.status,
        duration_ms: Number.isSafeInteger(invocation.durationMs) ? invocation.durationMs : null,
        token_usage: tokenUsage,
        research_executions: executions,
        billing: root?.billing ?? (deterministicCore
          ? { status: "not_applicable", actualCostMicros: 0, reason: "NO_EXTERNAL_PROVIDER_INVOCATION" }
          : { status: "unavailable", actualCostMicros: null }),
        captured_at: new Date().toISOString()
      };
      const tracePath = resolve(directory, "trace-" + caseId.replace(/[^A-Za-z0-9._-]/g, "_") + ".json");
      const serialized = JSON.stringify(evidenceArtifact, null, 2) + "\n";
      if (existsSync(tracePath)) {
        const stat = lstatSync(tracePath);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("CORE_EVALUATION_EVIDENCE_ARTIFACT_INVALID");
        const existing = JSON.parse(readFileSync(tracePath, "utf8")) as Record<string, unknown>;
        if (existing.run_id !== this.config.runId || existing.case_id !== caseId ||
            existing.request_id !== requestId || existing.turn_id !== turnId ||
            JSON.stringify(existing.token_usage) !== JSON.stringify(tokenUsage)) {
          throw new Error("CORE_EVALUATION_EVIDENCE_ARTIFACT_CONFLICT");
        }
        chmodSync(tracePath, 0o600);
      } else {
        const temporary = tracePath + ".tmp-" + randomUUID();
        const fd = openSync(temporary, "wx", 0o600);
        try { writeFileSync(fd, serialized, "utf8"); fsyncSync(fd); }
        finally { closeSync(fd); }
        renameSync(temporary, tracePath);
        const directoryFd = openSync(directory, "r");
        try { fsyncSync(directoryFd); } finally { closeSync(directoryFd); }
      }
      return { traceRef: tracePath, tokenUsage };
    } catch {
      return { traceRef: null, tokenUsage: null };
    }
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.requestTimeoutMs ?? 15_000);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }
  }
}
