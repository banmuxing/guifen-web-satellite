import { createHash, randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";
import type { ExternalToolResult } from "../external-tools/external-tool.types.js";
import { validatePublicHttpsUrl } from "../external-tools/public-url-policy.js";

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function safeTargetUrl(input: unknown): string | null {
  if (typeof input !== "object" || input === null || !("url" in input) ||
      typeof (input as { url?: unknown }).url !== "string") return null;
  try {
    const url = validatePublicHttpsUrl((input as { url: string }).url);
    url.search = "";
    url.hash = "";
    return url.toString().slice(0, 500);
  } catch {
    return null;
  }
}

function summarize(result: ExternalToolResult): string {
  const data = typeof result.data === "object" && result.data !== null
    ? result.data as Record<string, unknown>
    : {};
  const summary: Record<string, unknown> = {
    ok: result.ok,
    durationMs: result.durationMs,
    ...(result.error ? { errorCode: result.error.slice(0, 120) } : {}),
    ...(typeof data.sourceType === "string" ? { sourceType: data.sourceType } : {}),
    ...(typeof data.statusCode === "number" ? { statusCode: data.statusCode } : {}),
    ...(typeof data.contentType === "string" ? { contentType: data.contentType.slice(0, 100) } : {}),
    ...(typeof data.contentCharacters === "number" ? { contentCharacters: data.contentCharacters } : {}),
    ...(Array.isArray(data.results) ? { resultCount: data.results.length } : {})
  };
  if (Array.isArray(data.apiRequests)) {
    summary.apiRequests = data.apiRequests.slice(0, 8).map(item => {
      if (typeof item !== "object" || item === null) return null;
      const request = item as Record<string, unknown>;
      let requestUrl: string | null = null;
      if (typeof request.url === "string") {
        try {
          const url = validatePublicHttpsUrl(request.url);
          url.search = "";
          url.hash = "";
          requestUrl = url.toString().slice(0, 500);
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
    const result = this.database.prepare(`
      UPDATE research_tool_executions
      SET status = 'indeterminate',
          error_code = 'CORE_RESTART_DURING_TOOL_EXECUTION',
          completed_at = ?
      WHERE status = 'pending'
    `).run(new Date().toISOString());
    return result.changes;
  }

  begin(invocationId: string, sequenceNo: number, toolId: string, input: unknown): string {
    const id = randomUUID();
    const serialized = JSON.stringify(input ?? null);
    const targetUrl = safeTargetUrl(input);
    this.database.prepare(`
      INSERT INTO research_tool_executions (
        id, invocation_id, sequence_no, tool_id, input_sha256, target_url,
        status, started_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(id, invocationId, sequenceNo, toolId, sha256(serialized), targetUrl, new Date().toISOString());
    return id;
  }

  complete(id: string, result: ExternalToolResult, reused: boolean): void {
    const serialized = JSON.stringify(result);
    this.database.prepare(`
      UPDATE research_tool_executions
      SET status = ?, reused = ?, completed_at = ?, duration_ms = ?,
          error_code = ?, result_sha256 = ?, result_summary_json = ?
      WHERE id = ? AND status = 'pending'
    `).run(
      result.ok ? "succeeded" : "failed",
      reused ? 1 : 0,
      new Date().toISOString(),
      Math.max(0, Math.floor(result.durationMs)),
      result.ok ? null : (result.error ?? "TOOL_EXECUTION_FAILED").slice(0, 120),
      sha256(serialized),
      summarize(result),
      id
    );
  }
}
