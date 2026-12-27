import { createHash, randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";
import type { ExternalToolResult } from "../external-tools/external-tool.types.js";
import { validatePublicHttpsUrl } from "../external-tools/public-url-policy.js";
import { normalizeGrowthCode, recordAutomaticGrowthExperience } from "../growth/growth-event.repository.js";

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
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

function safeAuditUrl(rawUrl: string): string | null {
  try {
    const url = validatePublicHttpsUrl(rawUrl);
    url.hash = "";
    const isReleasesApi = url.hostname.toLowerCase() === "api.github.com" &&
      /^\/repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/releases$/u.test(url.pathname);
    if (!isReleasesApi) redactSensitiveQueryValues(url);
    else {
      const safe = new URL(url.origin + url.pathname);
      for (const key of ["per_page", "page"]) {
        const values = url.searchParams.getAll(key);
        const pattern = key === "per_page" ? /^[1-9]\d{0,2}$/ : /^[1-9]\d{0,6}$/;
        if (values.length === 1 && pattern.test(values[0] ?? "")) {
          const number = Number(values[0]);
          if (Number.isSafeInteger(number) && (key !== "per_page" || number <= 100) && (key !== "page" || number <= 1_000_000)) {
            safe.searchParams.set(key, values[0]!);
          }
        }
      }
      return safe.toString().slice(0, 500);
    }
    return url.toString().slice(0, 500);
  } catch { return null; }
}

function safeTargetUrl(input: unknown): string | null {
  if (typeof input !== "object" || input === null || !("url" in input) ||
      typeof (input as { url?: unknown }).url !== "string") return null;
  return safeAuditUrl((input as { url: string }).url);
}

function summarize(result: ExternalToolResult): string {
  const data = typeof result.data === "object" && result.data !== null
    ? result.data as Record<string, unknown>
    : {};
  const requestedUrl = typeof data.requestedUrl === "string" ? safeAuditUrl(data.requestedUrl) : null;
  const redirects = Array.isArray(data.redirects) && data.redirects.length <= 4 ? (() => {
    const safe = data.redirects.flatMap(item => {
      if (typeof item !== "object" || item === null) return [];
      const redirect = item as Record<string, unknown>;
      const from = typeof redirect.from === "string" ? safeAuditUrl(redirect.from) : null;
      const to = typeof redirect.to === "string" ? safeAuditUrl(redirect.to) : null;
      const statusCode = redirect.statusCode;
      if (!from || !to || typeof statusCode !== "number" || !Number.isInteger(statusCode) ||
          ![301, 302, 303, 307, 308].includes(statusCode)) return [];
      return [{ statusCode, from, to }];
    });
    return safe.length === data.redirects.length ? safe : null;
  })() : null;
  const summary: Record<string, unknown> = {
    ok: result.ok,
    durationMs: result.durationMs,
    ...(requestedUrl ? { requestedUrl } : {}),
    ...(redirects === null ? {} : { redirects }),
    ...(result.error ? { errorCode: result.error.slice(0, 120) } : {}),
    ...(typeof data.sourceType === "string" ? { sourceType: data.sourceType } : {}),
    ...(typeof data.statusCode === "number" ? { statusCode: data.statusCode } : {}),
    ...(typeof data.contentType === "string" ? { contentType: data.contentType.slice(0, 100) } : {}),
    ...(typeof data.contentQuality === "string" ? { contentQuality: data.contentQuality.slice(0, 40) } : {}),
    ...(typeof data.contentCharacters === "number" ? { contentCharacters: data.contentCharacters } : {}),
    ...(typeof data.contentUtf8Bytes === "number" ? { contentUtf8Bytes: data.contentUtf8Bytes } : {}),
    ...(typeof data.contentSha256 === "string" && /^[a-f0-9]{64}$/i.test(data.contentSha256) ? { contentSha256: data.contentSha256 } : {}),
    ...(typeof data.textCharacters === "number" ? { textCharacters: data.textCharacters } : {}),
    ...(typeof data.textUtf8Bytes === "number" ? { textUtf8Bytes: data.textUtf8Bytes } : {}),
    ...(typeof data.textSha256 === "string" && /^[a-f0-9]{64}$/i.test(data.textSha256) ? { textSha256: data.textSha256 } : {}),
    ...(typeof data.contentTruncated === "boolean" ? { contentTruncated: data.contentTruncated } : {}),
    ...(typeof data.excerptTruncated === "boolean" ? { excerptTruncated: data.excerptTruncated } : {}),
    ...(typeof data.extractionMethod === "string" ? { extractionMethod: data.extractionMethod } : {}),
    ...(typeof data.linkedContentSource === "object" && data.linkedContentSource !== null ? { linkedContentSource: data.linkedContentSource } : {}),
    ...(Array.isArray(data.sourceEvidence) ? {
      sourceEvidence: data.sourceEvidence.slice(0, 16).flatMap(item => {
        if (typeof item !== "object" || item === null) return [];
        const source = item as Record<string, unknown>;
        if (typeof source.url !== "string" || typeof source.extractedSha256 !== "string" ||
            !/^[a-f0-9]{64}$/i.test(source.extractedSha256)) return [];
        return [{
          url: safeAuditUrl(source.url) ?? source.url.slice(0, 500),
          role: typeof source.role === "string" ? source.role.slice(0, 40) : "page",
          extractedCharacters: Number.isSafeInteger(source.extractedCharacters) ? Math.max(0, Number(source.extractedCharacters)) : 0,
          extractedUtf8Bytes: Number.isSafeInteger(source.extractedUtf8Bytes) ? Math.max(0, Number(source.extractedUtf8Bytes)) : 0,
          extractedSha256: source.extractedSha256,
          deliveredStartCharacter: Number.isSafeInteger(source.deliveredStartCharacter) ? Number(source.deliveredStartCharacter) : null,
          deliveredEndCharacter: Number.isSafeInteger(source.deliveredEndCharacter) ? Number(source.deliveredEndCharacter) : null,
          deliveredSha256: typeof source.deliveredSha256 === "string" && /^[a-f0-9]{64}$/i.test(source.deliveredSha256) ? source.deliveredSha256 : null
        }];
      })
    } : {}),
    ...(data.sourceType === "github_api" && typeof data.text === "string" ? { apiEvidenceExcerpt: data.text.slice(0, 9_000) } : {}),
    ...(Array.isArray(data.results) ? { resultCount: data.results.length } : {})
  };
  if ((data.sourceType === "html" || data.sourceType === "markdown" || data.sourceType === "text") &&
      typeof data.url === "string") {
    const url = safeAuditUrl(data.url);
    const candidate = typeof data.candidateCharacters === "object" && data.candidateCharacters !== null
      ? data.candidateCharacters as Record<string, unknown> : {};
    const safeCount = (value: unknown): number | undefined =>
      Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 1_000_000 ? Number(value) : undefined;
    const responseBytes = safeCount(data.responseBytes);
    const statusCode = Number.isInteger(data.statusCode) && Number(data.statusCode) >= 100 && Number(data.statusCode) <= 599
      ? Number(data.statusCode) : undefined;
    if (url && responseBytes !== undefined && statusCode !== undefined) {
      summary.publicPage = {
        url,
        sourceType: data.sourceType,
        statusCode,
        contentType: typeof data.contentType === "string" ? data.contentType.slice(0, 100) : "",
        rawContentType: typeof data.rawContentType === "string" ? data.rawContentType.slice(0, 200) : "",
        responseBytes,
        title: typeof data.title === "string" ? data.title.slice(0, 240) : null,
        extractionMethod: ["main", "article", "content", "document", "linked-content"].includes(String(data.extractionMethod)) ? data.extractionMethod : "document",
        candidateCharacters: {
          main: safeCount(candidate.main) ?? 0,
          article: safeCount(candidate.article) ?? 0,
          document: safeCount(candidate.document) ?? 0
        },
        contentCharacters: typeof data.contentCharacters === "number" ? Math.max(0, Math.floor(data.contentCharacters)) : 0,
        contentUtf8Bytes: typeof data.contentUtf8Bytes === "number" ? Math.max(0, Math.floor(data.contentUtf8Bytes)) : null,
        contentSha256: typeof data.contentSha256 === "string" && /^[a-f0-9]{64}$/i.test(data.contentSha256) ? data.contentSha256 : null,
        textCharacters: typeof data.textCharacters === "number" ? Math.max(0, Math.floor(data.textCharacters)) : null,
        textUtf8Bytes: typeof data.textUtf8Bytes === "number" ? Math.max(0, Math.floor(data.textUtf8Bytes)) : null,
        textSha256: typeof data.textSha256 === "string" && /^[a-f0-9]{64}$/i.test(data.textSha256) ? data.textSha256 : null,
        contentTruncated: data.contentTruncated === true,
        excerptTruncated: data.excerptTruncated === true,
        fetchedAt: typeof data.fetchedAt === "string" ? data.fetchedAt.slice(0, 40) : null
      };
    }
  }
  if (typeof data.publicPage === "object" && data.publicPage !== null) {
    const page = data.publicPage as Record<string, unknown>;
    const url = typeof page.url === "string" ? safeAuditUrl(page.url) : null;
    const candidate = typeof page.candidateCharacters === "object" && page.candidateCharacters !== null
      ? page.candidateCharacters as Record<string, unknown> : {};
    const safeCount = (value: unknown): number | undefined =>
      Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 1_000_000 ? Number(value) : undefined;
    const responseBytes = safeCount(page.responseBytes);
    const statusCode = Number.isInteger(page.statusCode) && Number(page.statusCode) >= 100 && Number(page.statusCode) <= 599
      ? Number(page.statusCode) : undefined;
    const contentType = typeof page.contentType === "string" ? page.contentType.slice(0, 100) : null;
    const rawContentType = typeof page.rawContentType === "string" ? page.rawContentType.slice(0, 200) : null;
    if (url || statusCode !== undefined || contentType !== null || responseBytes !== undefined) {
      summary.publicPage = {
        ...(url ? { url } : {}),
        ...(statusCode === undefined ? {} : { statusCode }),
        ...(contentType === null ? {} : { contentType }),
        ...(rawContentType === null ? {} : { rawContentType }),
        ...(responseBytes === undefined ? {} : { responseBytes }),
        title: typeof page.title === "string" ? page.title.slice(0, 240) : null,
        qualityStatus: typeof page.qualityStatus === "string" ? page.qualityStatus.slice(0, 40) : null,
        extractedCharacters: safeCount(page.extractedCharacters) ?? null,
        extractionMethod: ["main", "article", "content", "document", "linked-content"].includes(String(page.extractionMethod))
          ? page.extractionMethod : null,
        ...(page.candidateCharacters === undefined ? {} : {
          candidateCharacters: {
            main: safeCount(candidate.main) ?? 0,
            article: safeCount(candidate.article) ?? 0,
            document: safeCount(candidate.document) ?? 0
          }
        }),
        ...(typeof page.htmlSignatureDetected === "boolean" ? { htmlSignatureDetected: page.htmlSignatureDetected } : {}),
        ...(page.blockedRedirect === true ? { blockedRedirect: true } : {})
      };
    }
  }
  if (Array.isArray(data.apiRequests)) {
    summary.apiRequests = data.apiRequests.slice(0, 8).map(item => {
      if (typeof item !== "object" || item === null) return null;
      const request = item as Record<string, unknown>;
      let requestUrl: string | null = null;
      if (typeof request.url === "string") {
        try {
          requestUrl = safeAuditUrl(request.url);
        } catch { requestUrl = null; }
      }
      return {
        url: requestUrl,
        statusCode: typeof request.statusCode === "number" ? request.statusCode : null,
        contentType: typeof request.contentType === "string" ? request.contentType.slice(0, 100) : null,
        resultKind: typeof request.resultKind === "string" ? request.resultKind.slice(0, 40) : null,
        itemCount: typeof request.itemCount === "number" ? request.itemCount : null
      };
    });
  }
  return JSON.stringify(summary);
}

export class ResearchExecutionRepository {
  constructor(private readonly database: CoreDatabase) {}

  recoverPending(): number {
    const now = new Date().toISOString();
    const recover = this.database.transaction(() => {
      const pending = this.database.prepare(`
        SELECT execution.id, execution.tool_id, invocation.principal_id
        FROM research_tool_executions AS execution
        INNER JOIN model_invocations AS invocation ON invocation.id = execution.invocation_id
        WHERE execution.status = 'pending'
      `).all() as Array<{ id: string; tool_id: string; principal_id: string }>;
      const result = this.database.prepare(`
        UPDATE research_tool_executions
        SET status = 'indeterminate',
            error_code = 'CORE_RESTART_DURING_TOOL_EXECUTION',
            completed_at = ?
        WHERE status = 'pending'
      `).run(now);
      for (const row of pending) recordAutomaticGrowthExperience(this.database, {
        principalId: row.principal_id, subject: "只读工具执行中断",
        summary: "Core 重启时 " + row.tool_id + " 仍处于 pending，执行结果被标记为 indeterminate；系统不会自动重试。",
        evidenceKind: "research_tool_execution", evidenceRef: row.id,
        details: { status: "indeterminate", toolId: row.tool_id, errorCode: "CORE_RESTART_DURING_TOOL_EXECUTION" },
        occurredAt: now
      });
      return result.changes;
    });
    return recover.immediate();
  }

  begin(invocationId: string, sequenceNo: number, toolId: string, input: unknown, taskPlanStepId?: string): string {
    const id = randomUUID();
    const serialized = JSON.stringify(input ?? null);
    const targetUrl = safeTargetUrl(input);
    this.database.prepare(`
      INSERT INTO research_tool_executions (
        id, invocation_id, sequence_no, tool_id, input_sha256, target_url,
        status, started_at, task_plan_step_id
      ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run(id, invocationId, sequenceNo, toolId, sha256(serialized), targetUrl,
      new Date().toISOString(), taskPlanStepId ?? null);
    return id;
  }

  complete(id: string, result: ExternalToolResult, reused: boolean): void {
    const serialized = JSON.stringify(result);
    const now = new Date().toISOString();
    const complete = this.database.transaction(() => {
      const updated = this.database.prepare(`
        UPDATE research_tool_executions
        SET status = ?, reused = ?, completed_at = ?, duration_ms = ?,
            error_code = ?, result_sha256 = ?, result_summary_json = ?
        WHERE id = ? AND status = 'pending'
      `).run(
        result.ok ? "succeeded" : "failed",
        reused ? 1 : 0,
        now,
        Math.max(0, Math.floor(result.durationMs)),
        result.ok ? null : (result.error ?? "TOOL_EXECUTION_FAILED").slice(0, 120),
        sha256(serialized),
        summarize(result),
        id
      );
      if (updated.changes !== 1 || result.ok) return;
      const execution = this.database.prepare(`
        SELECT execution.tool_id, execution.status, execution.error_code, invocation.principal_id
        FROM research_tool_executions AS execution
        INNER JOIN model_invocations AS invocation ON invocation.id = execution.invocation_id
        WHERE execution.id = ?
      `).get(id) as { tool_id: string; status: string; error_code: string | null; principal_id: string } | undefined;
      if (!execution) return;
      recordAutomaticGrowthExperience(this.database, {
        principalId: execution.principal_id, subject: "只读工具执行失败",
        summary: execution.tool_id + " 执行失败（" + normalizeGrowthCode(execution.error_code ?? "TOOL_EXECUTION_FAILED") + "）。",
        evidenceKind: "research_tool_execution", evidenceRef: id,
        details: { status: execution.status, toolId: execution.tool_id, errorCode: normalizeGrowthCode(execution.error_code ?? "TOOL_EXECUTION_FAILED") },
        occurredAt: now
      });
    });
    complete.immediate();
  }
  /** Minimal, principal-scoped audit evidence; raw tool inputs and result bodies are never returned. */
  listEvaluationEvidence(invocationId: string): Array<{
    id: string;
    sequenceNo: number;
    toolId: string;
    status: "pending" | "succeeded" | "failed" | "indeterminate";
    startedAt: string;
    completedAt: string | null;
    durationMs: number | null;
    errorCode: string | null;
    resultSha256: string | null;
    reused: boolean;
    targetUrl: string | null;
    publicDiagnostics?: {
      requestedUrl?: string;
      redirects?: Array<{ statusCode: number; from: string; to: string }>;
      publicPage?: Record<string, unknown>;
    };
  }> {
    const rows = this.database.prepare(`
      SELECT id, sequence_no, tool_id, status, started_at, completed_at,
        duration_ms, error_code, result_sha256, reused, target_url, result_summary_json
      FROM research_tool_executions
      WHERE invocation_id = ?
      ORDER BY sequence_no ASC, started_at ASC
    `).all(invocationId) as Array<{
      id: string; sequence_no: number; tool_id: string;
      status: "pending" | "succeeded" | "failed" | "indeterminate";
      started_at: string; completed_at: string | null; duration_ms: number | null;
      error_code: string | null; result_sha256: string | null; reused: number | null;
      target_url: string | null;
      result_summary_json: string | null;
    }>;
    return rows.map(row => {
      let publicDiagnostics: {
        requestedUrl?: string;
        redirects?: Array<{ statusCode: number; from: string; to: string }>;
        publicPage?: Record<string, unknown>;
      } | undefined;
      if (row.status === "failed") try {
        const summary = JSON.parse(row.result_summary_json ?? "{}") as Record<string, unknown>;
        const diagnostics: NonNullable<typeof publicDiagnostics> = {};
        if (typeof summary.requestedUrl === "string") diagnostics.requestedUrl = summary.requestedUrl;
        if (Array.isArray(summary.redirects)) {
          diagnostics.redirects = summary.redirects as Array<{ statusCode: number; from: string; to: string }>;
        }
        if (typeof summary.publicPage === "object" && summary.publicPage !== null && !Array.isArray(summary.publicPage)) {
          diagnostics.publicPage = summary.publicPage as Record<string, unknown>;
        }
        if (Object.keys(diagnostics).length > 0) publicDiagnostics = diagnostics;
      } catch {
        // Older or malformed audit summaries remain readable without diagnostics.
      }
      return {
      id: row.id,
      sequenceNo: row.sequence_no,
      toolId: row.tool_id,
      status: row.status,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      durationMs: row.duration_ms,
      errorCode: row.error_code,
      resultSha256: row.result_sha256,
      reused: row.reused === 1,
      targetUrl: row.target_url,
      ...(publicDiagnostics === undefined ? {} : { publicDiagnostics })
    };
    });
  }

  /** Database-backed counts for this model invocation; never inferred from the in-memory tool trace. */
  formatForInvocation(invocationId: string): string {
    const rows = this.database.prepare(
      "SELECT tool_id, status, COUNT(*) AS count FROM research_tool_executions WHERE invocation_id = ? GROUP BY tool_id, status ORDER BY tool_id, status"
    ).all(invocationId) as Array<{ tool_id: string; status: string; count: number }>;
    const totals = { total: 0, succeeded: 0, failed: 0, pending: 0, indeterminate: 0 };
    const byTool = new Map<string, number>();
    for (const row of rows) {
      const count = Math.max(0, Math.floor(row.count));
      totals.total += count;
      if (row.status in totals && row.status !== "total") {
        totals[row.status as "succeeded" | "failed" | "pending" | "indeterminate"] += count;
      }
      byTool.set(row.tool_id, (byTool.get(row.tool_id) ?? 0) + count);
    }
    const lines = [
      "",
      "",
      "---",
      "**Research 数据库级审计统计（直接查询 research_tool_executions）**",
      "- invocation_id：" + invocationId,
      "- 执行记录总数：" + totals.total +
        "；成功：" + totals.succeeded +
        "；失败：" + totals.failed +
        "；待完成：" + totals.pending +
        "；状态不确定：" + totals.indeterminate + "。"
    ];
    if (byTool.size === 0) {
      lines.push("- 数据库中没有该 invocation 的 Research 工具执行记录；不能据模型回复推断工具已执行。");
    } else {
      for (const [toolId, count] of byTool) lines.push("- " + toolId + "：" + count + " 条。");
    }
    return lines.join("\n");
  }

}
