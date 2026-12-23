import { createHash } from "node:crypto";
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
  readonly runId: string;
  readonly artifactDirectory: string;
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
  readonly traceStatus: "not_exposed_by_core_request_api";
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
    const backend = parseObject(parseObject(capabilities)?.backendProtocol);
    const semantics = parseObject(parseObject(capabilities)?.statusSemantics);
    if (backend?.mode !== "request-id" || backend.idempotency !== true ||
        backend.statusQuery !== true || semantics?.notFound !== "unknown" ||
        semantics.indeterminate !== "unknown") {
      throw new CoreEvaluationAdapterError("CORE_EVALUATION_PROTOCOL_UNSUPPORTED", "not_accepted");
    }

    let submitResponse: Response | null = null;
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
      // Never resubmit. Query the original request ID and accept only authoritative evidence.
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
        return this.persistAnswer(caseId, requestId, turn.id, message.content, startedAt);
      }
      // A 202 or malformed 2xx is resolved only by querying the same request ID.
    }

    return this.reconcileOriginalRequest(caseId, requestId, startedAt);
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
        return this.persistAnswer(caseId, requestId, turn.id, message.content, startedAt);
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

  private persistAnswer(
    caseId: string, requestId: string, turnId: string, answer: string, startedAt: number
  ): CoreEvaluationExecution {
    const requestedDirectory = resolve(this.config.artifactDirectory);
    mkdirSync(requestedDirectory, { recursive: true, mode: 0o700 });
    const directory = realpathSync(requestedDirectory);
    // mkdir's mode is ignored when the directory already exists; enforce privacy every time.
    chmodSync(directory, 0o700);
    const repository = realpathSync(process.cwd());
    const relativeDirectory = relative(repository, directory);
    if (relativeDirectory === "" ||
        (relativeDirectory !== ".." && !relativeDirectory.startsWith(".." + sep) && !isAbsolute(relativeDirectory))) {
      throw new CoreEvaluationAdapterError("CORE_EVALUATION_ARTIFACTS_MUST_BE_OUTSIDE_REPOSITORY", "indeterminate");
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
          requestId, turnId, rawAnswerRef: target, traceRefs: [],
          traceStatus: "not_exposed_by_core_request_api",
          latencyMs: Math.max(0, Date.now() - startedAt)
        };
      } catch {
        throw new CoreEvaluationAdapterError("CORE_EVALUATION_ARTIFACT_CONFLICT", "indeterminate");
      }
    }
    const temporary = target + ".tmp-" + createHash("sha256").update(requestId).digest("hex").slice(0, 12);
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
        trace_status: "not_exposed_by_core_request_api"
      }, null, 2) + "\n", "utf8");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, target);
    const directoryFd = openSync(directory, "r");
    try { fsyncSync(directoryFd); } finally { closeSync(directoryFd); }
    return {
      requestId, turnId, rawAnswerRef: target, traceRefs: [],
      traceStatus: "not_exposed_by_core_request_api",
      latencyMs: Math.max(0, Date.now() - startedAt)
    };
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
