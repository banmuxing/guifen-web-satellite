import { createHash, randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";
import type { ModelRequest, ModelRequestAuditHooks, ModelResponse, ModelStreamEvent } from "./model.types.js";
import { estimateOllamaSerializedTokens } from "./ollama-context-budget.js";

type AuditRow = {
  id: string; request_id: string; attempt_no: number; provider_id: string; model_id: string;
  stream: number; max_output_tokens: number | null; estimated_input_tokens: number | null; token_estimation_method: string | null;
  message_count: number; message_characters: number; message_utf8_bytes: number;
  tool_message_count: number; tool_message_characters: number; tool_message_utf8_bytes: number;
  public_page_count: number; public_page_extracted_characters: number; public_page_extracted_utf8_bytes: number | null;
  public_page_extracted_sha256: string | null; public_page_source_hashes_json: string; public_page_delivered_characters: number;
  public_page_delivered_utf8_bytes: number; public_page_delivered_sha256: string | null;
  request_body_bytes: number | null; request_body_sha256: string | null;
  wire_message_count: number | null; wire_tool_message_count: number | null;
  wire_tool_message_characters: number | null; wire_tool_message_utf8_bytes: number | null;
  wire_public_page_count: number | null; wire_public_page_delivered_characters: number | null;
  wire_public_page_delivered_utf8_bytes: number | null; wire_public_page_delivered_sha256: string | null;
  wire_public_page_source_hashes_json: string;
  wire_context_manifest_json: string; wire_context_manifest_sha256: string | null;
  wire_context_memory_refs_json: string; wire_context_manifest_version: number;
  delivery_integrity_match: number | null; dispatch_status: string;
  http_status: number | null; provider_response_id: string | null; input_tokens: number | null;
  output_tokens: number | null; total_tokens: number | null; error_kind: string | null; error_code: string | null;
  offered_tool_names_json: string; native_web_search_enabled: number; wire_tool_names_json: string;
  wire_native_web_search_enabled: number; wire_tool_choice: string | null; response_finish_reason: string | null;
  response_tool_call_count: number | null; response_tool_names_json: string; provider_native_tool_calls_json: string;
  response_citation_count: number | null; response_research_source_count: number | null;
  started_at: string; dispatched_at: string | null; http_response_at: string | null; completed_at: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
function safeProviderId(value: string): string {
  return /^[a-z0-9_-]{1,40}$/i.test(value) ? value : "unknown";
}
function safeModelId(value: string): string {
  return typeof value === "string" ? value.slice(0, 128) : "unknown";
}

function estimatePromptTokens(body: string): number {
  try {
    const parsed: unknown = JSON.parse(body);
    if (isRecord(parsed) && Array.isArray(parsed.messages)) {
      const payload = JSON.stringify({
        messages: parsed.messages,
        ...(Array.isArray(parsed.tools) && parsed.tools.length ? { tools: parsed.tools } : {})
      });
      return estimateOllamaSerializedTokens(payload, parsed.messages.length);
    }
  } catch { /* Fall through to a bounded diagnostic estimate of the body. */ }
  return estimateOllamaSerializedTokens(body);
}


type WireContextManifestEntry = {
  index: number;
  role: string;
  kind: string;
  characters: number;
  utf8Bytes: number;
  sha256: string;
};

function classifyWireContextMessage(message: Record<string, unknown>, index: number, latestUserIndex: number): string {
  const role = typeof message.role === "string" ? message.role : "unknown";
  const content = typeof message.content === "string" ? message.content : "";
  if (role === "system") {
    if (index === 0) return "safety";
    if (index === 1) return "identity";
    if (content.includes("以下是 Core 从用户已确认的长期记忆中检索到的资料")) return "memory";
    if (content.includes("以下是历史对话的提取式摘要") ||
        content.includes("以下是从用户已确认的项目与承诺记忆生成的状态快照")) return "continuity";
    return "system_other";
  }
  if (role === "user") return index === latestUserIndex ? "current_user" : "history_user";
  if (role === "assistant") return Array.isArray(message.tool_calls) ? "assistant_tool_calls" : "history_assistant";
  if (role === "tool") return "tool_result";
  return "other";
}

function parseMemoryRefsFromWireContent(content: string): string[] {
  const marker = content.indexOf("\n[");
  if (marker < 0) return [];
  try {
    const entries: unknown = JSON.parse(content.slice(marker + 1));
    if (!Array.isArray(entries)) return [];
    return entries.slice(0, 5).flatMap(entry =>
      isRecord(entry) && typeof entry.memoryId === "string" && entry.memoryId.length <= 80
        ? [entry.memoryId] : []
    );
  } catch {
    return [];
  }
}

function buildWireContextManifest(messages: unknown[]): {
  manifest: WireContextManifestEntry[];
  memoryRefs: string[];
} {
  const latestUserIndex = messages.reduce<number>((latest, value, index) =>
    isRecord(value) && value.role === "user" ? index : latest, -1);
  const manifest: WireContextManifestEntry[] = [];
  const memoryRefs = new Set<string>();
  for (const [index, value] of messages.entries()) {
    if (!isRecord(value)) continue;
    const role = typeof value.role === "string" ? value.role : "unknown";
    const serializedContent = typeof value.content === "string"
      ? value.content
      : value.content === null || value.content === undefined ? "" : JSON.stringify(value.content) ?? "";
    manifest.push({
      index,
      role,
      kind: classifyWireContextMessage(value, index, latestUserIndex),
      characters: Array.from(serializedContent).length,
      utf8Bytes: Buffer.byteLength(serializedContent, "utf8"),
      sha256: sha256(serializedContent)
    });
    if (role === "system" && manifest.at(-1)?.kind === "memory") {
      for (const memoryId of parseMemoryRefsFromWireContent(serializedContent)) memoryRefs.add(memoryId);
    }
  }
  return { manifest, memoryRefs: [...memoryRefs].slice(0, 5) };
}


function parseInvocationMemoryRefs(value: string): string[] | null {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return null;
    return [...new Set(parsed.flatMap(item =>
      isRecord(item) && typeof item.memoryId === "string" && item.memoryId.length <= 80
        ? [item.memoryId] : []
    ))].sort();
  } catch {
    return null;
  }
}

export class ModelRequestAuditRepository {
  constructor(private readonly database: CoreDatabase) {}

  begin(request: ModelRequest, providerId: string): ModelRequestAuditHooks {
    const id = randomUUID();
    const attempt = this.database.prepare(
      "SELECT COALESCE(MAX(attempt_no), -1) + 1 AS attempt_no FROM model_request_audits WHERE request_id = ?"
    ).get(request.requestId) as { attempt_no: number };
    let messageCharacters = 0;
    let messageUtf8Bytes = 0;
    let toolMessageCount = 0;
    let toolMessageCharacters = 0;
    let toolMessageUtf8Bytes = 0;
    let publicPageCount = 0;
    let extractedCharacters = 0;
    let extractedBytes: number | null = 0;
    let deliveredCharacters = 0;
    let deliveredBytes = 0;
    const sourceHashRecords: Array<Record<string, unknown>> = [];

    for (const message of request.messages) {
      const supplementalToolCallText = message.role === "assistant" && message.toolCalls?.length
        ? message.toolCalls.map(call => call.name + call.arguments).join("")
        : "";
      const messageText = message.content + supplementalToolCallText;
      const characters = messageText.length;
      const bytes = Buffer.byteLength(messageText, "utf8");
      messageCharacters += characters;
      messageUtf8Bytes += bytes;
      if (message.role !== "tool") continue;
      toolMessageCount += 1;
      toolMessageCharacters += characters;
      toolMessageUtf8Bytes += bytes;
      let parsed: unknown;
      try { parsed = JSON.parse(message.content) as unknown; } catch { continue; }
      if (!isRecord(parsed)) continue;
      const data = isRecord(parsed.data) ? parsed.data : parsed;
      const toolId = typeof parsed.toolId === "string" ? parsed.toolId : "";
      if (toolId !== "read_public_page" && !["html", "markdown", "text"].includes(String(data.sourceType))) continue;
      if (typeof data.text !== "string") continue;
      publicPageCount += 1;
      const deliveredText = data.text;
      deliveredCharacters += deliveredText.length;
      deliveredBytes += Buffer.byteLength(deliveredText, "utf8");
      const evidence = Array.isArray(data.sourceEvidence) ? data.sourceEvidence : [{
        url: data.url, role: "primary-page", extractedSha256: data.contentSha256,
        deliveredSha256: typeof data.textSha256 === "string" ? data.textSha256 : sha256(deliveredText), deliveredStartCharacter: 0, deliveredEndCharacter: deliveredText.length
      }];
      for (const item of evidence.slice(0, 16)) {
        if (typeof item !== "object" || item === null) continue;
        const source = item as Record<string, unknown>;
        const start = source.deliveredStartCharacter, end = source.deliveredEndCharacter;
        let deliveredSourceSha256: string | null = null;
        let deliveredHashVerified: boolean | null = null;
        if (Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
            Number(start) >= 0 && Number(end) >= Number(start) && Number(end) <= deliveredText.length) {
          deliveredSourceSha256 = sha256(deliveredText.slice(Number(start), Number(end)));
          deliveredHashVerified = typeof source.deliveredSha256 === "string" && source.deliveredSha256 === deliveredSourceSha256;
        }
        sourceHashRecords.push({
          url: typeof source.url === "string" ? source.url.slice(0, 500) : "",
          role: typeof source.role === "string" ? source.role.slice(0, 40) : "page",
          extractedSha256: typeof source.extractedSha256 === "string" ? source.extractedSha256 : null,
          deliveredSha256: deliveredSourceSha256,
          deliveredHashVerified
        });
      }
      if (typeof data.contentCharacters === "number" && Number.isSafeInteger(data.contentCharacters) && data.contentCharacters >= 0) {
        extractedCharacters += data.contentCharacters;
      }
      if (typeof data.contentUtf8Bytes === "number" && Number.isSafeInteger(data.contentUtf8Bytes) && data.contentUtf8Bytes >= 0) {
        if (extractedBytes !== null) extractedBytes += data.contentUtf8Bytes;
      } else {
        extractedBytes = null;
      }
    }

    const extractedSha256 = publicPageCount > 0 ? sha256(JSON.stringify(sourceHashRecords.map(source => ({ url: source.url, role: source.role, sha256: source.extractedSha256 })))) : null;
    const deliveredSha256 = publicPageCount > 0 ? sha256(JSON.stringify(sourceHashRecords.map(source => ({ url: source.url, role: source.role, sha256: source.deliveredSha256 })))) : null;
    const sourceHashesJson = JSON.stringify(sourceHashRecords);
    this.database.prepare(`
      INSERT INTO model_request_audits (
        id, request_id, attempt_no, provider_id, model_id, stream,
        message_count, message_characters, message_utf8_bytes,
        tool_message_count, tool_message_characters, tool_message_utf8_bytes,
        public_page_count, public_page_extracted_characters, public_page_extracted_utf8_bytes,
        public_page_extracted_sha256, public_page_delivered_characters, public_page_delivered_utf8_bytes,
        public_page_delivered_sha256, offered_tool_names_json, native_web_search_enabled, dispatch_status, started_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'prepared', ?)
    `).run(
      id, request.requestId, attempt.attempt_no, safeProviderId(providerId),
      safeModelId(request.model), request.stream ? 1 : 0, request.messages.length,
      messageCharacters, messageUtf8Bytes, toolMessageCount, toolMessageCharacters, toolMessageUtf8Bytes,
      publicPageCount, extractedCharacters, extractedBytes,
      extractedSha256,
      deliveredCharacters, deliveredBytes, deliveredSha256,
      JSON.stringify((request.tools ?? []).map(tool => tool.function.name).filter(name => /^[a-z][a-z0-9_]{1,63}$/.test(name)).slice(0, 32)),
      request.webSearch ? 1 : 0,
      new Date().toISOString()
    );

    this.database.prepare("UPDATE model_request_audits SET public_page_source_hashes_json = ? WHERE id = ?").run(sourceHashesJson, id);

    return {
      onDispatch: body => {
        let wireToolNames: string[] = [];
        let wireNativeWebSearchEnabled = 0;
        let wireToolChoice: string | null = null;
        let wireMessageCount: number | null = null;
        let wireToolMessageCount: number | null = null;
        let wireToolMessageCharacters: number | null = null;
        let wireToolMessageBytes: number | null = null;
        let wirePageCount: number | null = null;
        let wirePageCharacters: number | null = null;
        let wirePageBytes: number | null = null;
        let wirePageSha256: string | null = null;
        const wireSourceHashRecords: Array<Record<string, unknown>> = [];
        let deliveryIntegrityMatch = false;
        let wireContextManifest: WireContextManifestEntry[] = [];
        let wireContextMemoryRefs: string[] = [];
        let wireContextManifestSha256: string | null = null;
        try {
          const parsedBody = JSON.parse(body) as unknown;
          if (isRecord(parsedBody)) {
            if (Array.isArray(parsedBody.tools)) {
              for (const tool of parsedBody.tools.slice(0, 32)) {
                if (!isRecord(tool)) continue;
                if (tool.type === "function" && isRecord(tool.function) &&
                    typeof tool.function.name === "string" && /^[a-z][a-z0-9_]{1,63}$/.test(tool.function.name)) {
                  wireToolNames.push(tool.function.name);
                } else if (tool.type === "deepseek_web_search" || tool.type === "deepseek_read_url") {
                  wireNativeWebSearchEnabled = 1;
                }
              }
            }
            wireToolChoice = typeof parsedBody.tool_choice === "string" &&
              /^[a-z_]{1,40}$/.test(parsedBody.tool_choice) ? parsedBody.tool_choice : null;
          }
          const wireMessages = isRecord(parsedBody) && Array.isArray(parsedBody.messages) ? parsedBody.messages : null;
          if (wireMessages) {
            wireMessageCount = wireMessages.length;
            const contextManifest = buildWireContextManifest(wireMessages);
            wireContextManifest = contextManifest.manifest;
            wireContextMemoryRefs = contextManifest.memoryRefs;
            wireContextManifestSha256 = sha256(JSON.stringify(wireContextManifest));
            wireToolMessageCount = 0;
            wireToolMessageCharacters = 0;
            wireToolMessageBytes = 0;
            wirePageCount = 0;
            wirePageCharacters = 0;
            wirePageBytes = 0;
            for (const item of wireMessages) {
              if (!isRecord(item) || item.role !== "tool" || typeof item.content !== "string") continue;
              wireToolMessageCount += 1;
              wireToolMessageCharacters += item.content.length;
              wireToolMessageBytes += Buffer.byteLength(item.content, "utf8");
              let toolResult: unknown;
              try { toolResult = JSON.parse(item.content) as unknown; } catch { continue; }
              if (!isRecord(toolResult)) continue;
              const data = isRecord(toolResult.data) ? toolResult.data : toolResult;
              const toolId = typeof toolResult.toolId === "string" ? toolResult.toolId : "";
              if (toolId !== "read_public_page" && !["html", "markdown", "text"].includes(String(data.sourceType))) continue;
              if (typeof data.text !== "string") continue;
              wirePageCount += 1;
              wirePageCharacters += data.text.length;
              wirePageBytes += Buffer.byteLength(data.text, "utf8");
              const evidence = Array.isArray(data.sourceEvidence) ? data.sourceEvidence : [{
                url: data.url, role: "primary-page", extractedSha256: data.contentSha256,
                deliveredSha256: typeof data.textSha256 === "string" ? data.textSha256 : sha256(data.text), deliveredStartCharacter: 0, deliveredEndCharacter: data.text.length
              }];
              for (const sourceValue of evidence.slice(0, 16)) {
                if (typeof sourceValue !== "object" || sourceValue === null) continue;
                const source = sourceValue as Record<string, unknown>;
                const start = source.deliveredStartCharacter, end = source.deliveredEndCharacter;
                let deliveredSourceSha256: string | null = null;
                let deliveredHashVerified: boolean | null = null;
                if (Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
                    Number(start) >= 0 && Number(end) >= Number(start) && Number(end) <= data.text.length) {
                  deliveredSourceSha256 = sha256(data.text.slice(Number(start), Number(end)));
                  deliveredHashVerified = typeof source.deliveredSha256 === "string" && source.deliveredSha256 === deliveredSourceSha256;
                }
                wireSourceHashRecords.push({
                  url: typeof source.url === "string" ? source.url.slice(0, 500) : "",
                  role: typeof source.role === "string" ? source.role.slice(0, 40) : "page",
                  extractedSha256: typeof source.extractedSha256 === "string" ? source.extractedSha256 : null,
                  deliveredSha256: deliveredSourceSha256,
                  deliveredHashVerified
                });
              }
            }
            wirePageSha256 = wirePageCount > 0 ? sha256(JSON.stringify(wireSourceHashRecords.map(source => ({ url: source.url, role: source.role, sha256: source.deliveredSha256 })))) : null;
            deliveryIntegrityMatch =
              wirePageCount === publicPageCount &&
              wirePageCharacters === deliveredCharacters &&
              wirePageBytes === deliveredBytes &&
              wirePageSha256 === deliveredSha256 && JSON.stringify(wireSourceHashRecords) === sourceHashesJson &&
              wireSourceHashRecords.every(record => record.deliveredHashVerified !== false);
          }
        } catch { /* Keep the body digest, but never claim message-level integrity if parsing failed. */ }
        this.database.prepare(`
          UPDATE model_request_audits
          SET dispatch_status = 'dispatch_attempted', request_body_bytes = ?,
              request_body_sha256 = ?, max_output_tokens = ?, estimated_input_tokens = ?, token_estimation_method = ?,
        wire_message_count = ?, wire_tool_message_count = ?,
              wire_tool_message_characters = ?, wire_tool_message_utf8_bytes = ?,
              wire_public_page_count = ?, wire_public_page_delivered_characters = ?,
              wire_public_page_delivered_utf8_bytes = ?, wire_public_page_delivered_sha256 = ?,
              wire_public_page_source_hashes_json = ?, delivery_integrity_match = ?,
              wire_context_manifest_json = ?, wire_context_manifest_sha256 = ?, wire_context_memory_refs_json = ?,
              wire_tool_names_json = ?, wire_native_web_search_enabled = ?, wire_tool_choice = ?, dispatched_at = ?
          WHERE id = ? AND dispatch_status = 'prepared'
        `).run(
          Buffer.byteLength(body, "utf8"), sha256(body), request.maxOutputTokens,
          providerId === "ollama" ? estimatePromptTokens(body) : null,
          providerId === "ollama" ? "unicode_heuristic_v1" : null,
          wireMessageCount, wireToolMessageCount,
          wireToolMessageCharacters, wireToolMessageBytes, wirePageCount, wirePageCharacters,
          wirePageBytes, wirePageSha256, JSON.stringify(wireSourceHashRecords), deliveryIntegrityMatch ? 1 : 0,
          JSON.stringify(wireContextManifest), wireContextManifestSha256, JSON.stringify(wireContextMemoryRefs),
          JSON.stringify(wireToolNames), wireNativeWebSearchEnabled, wireToolChoice, new Date().toISOString(), id
        );
      },
      onHttpResponse: status => {
        const safeStatus = Number.isInteger(status) && status >= 100 && status <= 599 ? status : null;
        this.database.prepare(`
          UPDATE model_request_audits
          SET dispatch_status = 'http_response_received', http_status = ?, http_response_at = ?
          WHERE id = ? AND dispatch_status IN ('dispatch_attempted', 'prepared')
        `).run(safeStatus, new Date().toISOString(), id);
      },
      onComplete: result => {
        const response = result as ModelResponse | ModelStreamEvent;
        let usage: ModelResponse["usage"];
        let responseId: string | null;
        if ("type" in response) {
          if (response.type !== "completed") return;
          usage = response.usage;
          responseId = response.providerResponseId;
        } else {
          usage = response.usage;
          responseId = response.providerResponseId;
        }
        const modelResponse = "type" in response ? null : response as ModelResponse;
        const finishReason = modelResponse?.finishReason?.slice(0, 80) ?? null;
        const toolCalls = modelResponse?.toolCalls ?? [];
        const toolNames = toolCalls.map(call => call.name)
          .filter(name => /^[a-z][a-z0-9_]{1,63}$/.test(name)).slice(0, 32);
        const providerToolCalls = (modelResponse?.providerToolCalls ?? []).slice(0, 32).map(call => ({
          type: call.type.slice(0, 80),
          kind: call.kind?.slice(0, 40) ?? null,
          status: call.status?.slice(0, 40) ?? null,
          sourceCount: Number.isSafeInteger(call.sourceCount) ? Math.max(0, Math.min(call.sourceCount, 100)) : 0
        }));
        this.database.prepare(`
          UPDATE model_request_audits
          SET dispatch_status = 'completed', provider_response_id = ?,
              input_tokens = ?, output_tokens = ?, total_tokens = ?,
              response_finish_reason = ?, response_tool_call_count = ?,
              response_tool_names_json = ?, provider_native_tool_calls_json = ?,
              response_citation_count = ?, response_research_source_count = ?,
              completed_at = ?
          WHERE id = ?
        `).run(
          responseId, usage.inputTokens, usage.outputTokens, usage.totalTokens,
          finishReason, modelResponse ? toolCalls.length : null,
          JSON.stringify(toolNames), JSON.stringify(providerToolCalls),
          modelResponse ? (modelResponse.citations ?? []).length : null,
          modelResponse ? (modelResponse.researchSources ?? []).length : null,
          new Date().toISOString(), id
        );
      },
      onFailure: (kind, diagnosticCode) => {
        const safeCode = typeof diagnosticCode === "string" && /^[A-Z0-9_]{1,80}$/.test(diagnosticCode)
          ? diagnosticCode : null;
        const budgetMatch = safeCode?.match(/^OLLAMA_CONTEXT_BUDGET_EXCEEDED_ESTIMATED_(\d+)_MAX_INPUT_(\d+)$/);
        this.database.prepare(`
          UPDATE model_request_audits
          SET dispatch_status = CASE
                WHEN http_status IS NOT NULL THEN 'failed'
                WHEN dispatched_at IS NOT NULL THEN 'indeterminate'
                ELSE 'failed'
              END,
              max_output_tokens = CASE WHEN ? IS NOT NULL THEN ? ELSE max_output_tokens END,
              estimated_input_tokens = CASE WHEN ? IS NOT NULL THEN ? ELSE estimated_input_tokens END,
              token_estimation_method = CASE WHEN ? IS NOT NULL THEN 'unicode_heuristic_v2_preflight' ELSE token_estimation_method END,
              error_kind = ?, error_code = ?, completed_at = ?
          WHERE id = ? AND dispatch_status <> 'completed'
        `).run(
          budgetMatch?.[1] ?? null, budgetMatch ? request.maxOutputTokens : null,
          budgetMatch?.[1] ?? null, budgetMatch ? Number(budgetMatch[1]) : null,
          budgetMatch?.[1] ?? null,
          kind.slice(0, 80), safeCode, new Date().toISOString(), id
        );
      }
    };
  }

  formatForRequest(requestId: string): string {
    const rows = this.database.prepare(
      "SELECT * FROM model_request_audits WHERE request_id = ? ORDER BY attempt_no"
    ).all(requestId) as AuditRow[];
    if (rows.length === 0) return "";
    const invocationRow = this.database.prepare(
      "SELECT memory_context_refs_json FROM model_invocations WHERE id = ?"
    ).get(requestId) as { memory_context_refs_json: string } | undefined;
    const invocationMemoryRefs = invocationRow
      ? parseInvocationMemoryRefs(invocationRow.memory_context_refs_json)
      : null;
    const lines = [
      "",
      "",
      "---",
      "**Core 模型请求交付审计（不保存请求正文或密钥）**",
      "- 本记录统计的是 Core 实际构造并交给模型适配器的消息，以及适配器实际构造的 HTTP 请求体摘要；不代表供应商内部模型对内容的语义理解。"
    ];
    for (const row of rows) {
      lines.push(
        "- **模型请求轮次 " + (row.attempt_no + 1) + "：** provider=" + row.provider_id +
        "；model=" + row.model_id + "；状态=" + row.dispatch_status +
        "；HTTP=" + (row.http_status ?? "未收到响应") + "。"
      );
      let offeredNames: string[] = [];
      let responseNames: string[] = [];
      let providerCalls: Array<{ type?: string; kind?: string | null; status?: string | null; sourceCount?: number }> = [];
      try { offeredNames = JSON.parse(row.offered_tool_names_json) as string[]; } catch { offeredNames = []; }
      try { responseNames = JSON.parse(row.response_tool_names_json) as string[]; } catch { responseNames = []; }
      try { providerCalls = JSON.parse(row.provider_native_tool_calls_json) as typeof providerCalls; } catch { providerCalls = []; }
      lines.push(
        "  - 工具调用链：Core 提供给模型的函数工具 " + offeredNames.length + " 个" +
        (offeredNames.length ? "（" + offeredNames.join(", ") + "）" : "") +
        "；DeepSeek 原生联网=" + (row.native_web_search_enabled === 1 ? "启用" : "未启用") + "。"
      );
      if (row.dispatched_at === null) {
        lines.push("  - 实际 HTTP body 工具定义：请求未完成 dispatch，未验证。");
      } else {
        let wireToolNames: string[] = [];
        try { wireToolNames = JSON.parse(row.wire_tool_names_json) as string[]; } catch { wireToolNames = []; }
        lines.push(
          "  - 实际 HTTP body 工具定义：函数工具 " + wireToolNames.length + " 个" +
          (wireToolNames.length ? "（" + wireToolNames.join(", ") + "）" : "") +
          "；原生联网工具=" + (row.wire_native_web_search_enabled === 1 ? "已序列化" : "未序列化") +
          "；tool_choice=" + (row.wire_tool_choice ?? "未显式提供") + "。"
        );
      }
      if (row.dispatch_status === "completed") {
        lines.push(
          "  - 模型响应：finish_reason=" + (row.response_finish_reason ?? "未提供") +
          "；Core 解析出的函数工具调用=" + (row.response_tool_call_count ?? 0) +
          (responseNames.length ? "（" + responseNames.join(", ") + "）" : "") +
          "；供应商引用=" + (row.response_citation_count ?? 0) +
          "；供应商研究来源=" + (row.response_research_source_count ?? 0) + "。"
        );
        if (providerCalls.length) {
          lines.push("  - 供应商原生工具调用：" + providerCalls.map(call =>
            String(call.type ?? "unknown") + "/" + String(call.kind ?? "unknown") + "/" +
            String(call.status ?? "unknown") + "（来源 " + Number(call.sourceCount ?? 0) + "）"
          ).join("；") + "。");
        }
      }
      if (row.provider_id === "ollama") {
        lines.push("  - Token 预算诊断：max_output_tokens=" + (row.max_output_tokens ?? "未知") +
          "；estimated_input_tokens=" + (row.estimated_input_tokens ?? "未知") +
          "；估算方法=" + (row.token_estimation_method ?? "未知") +
          "（启发式估算，不是供应商 tokenizer 的精确计数）。");
      }
      if (row.error_code) lines.push("  - 安全诊断码：" + row.error_code + "。");
      lines.push(
        "  - 消息：" + row.message_count + " 条；总计 " + row.message_characters +
        " 字符 / " + row.message_utf8_bytes + " UTF-8 字节。工具消息 " +
        row.tool_message_count + " 条；" + row.tool_message_characters + " 字符 / " +
        row.tool_message_utf8_bytes + " 字节。"
      );
      if (row.public_page_count > 0) {
        lines.push(
          "  - 网页正文：" + row.public_page_count + " 个读取结果；提取正文 " +
          row.public_page_extracted_characters + " 字符 / " + (row.public_page_extracted_utf8_bytes ?? "未提供") +
          " 字节；进入工具消息的正文 " + row.public_page_delivered_characters +
          " 字符 / " + row.public_page_delivered_utf8_bytes + " 字节。"
        );
        lines.push("  - 逐来源 SHA-256（URL / 类型 / 提取值 / 交付值）：");
        try {
          const sourceHashes = JSON.parse(row.public_page_source_hashes_json) as Array<Record<string, unknown>>;
          for (const source of sourceHashes) lines.push("    - " + String(source.url) + " / " + String(source.role) +
            " / " + String(source.extractedSha256) + " / " + String(source.deliveredSha256 ?? "未交付") +
            " / " + (source.deliveredHashVerified === null ? "未交付" : source.deliveredHashVerified ? "匹配" : "不匹配"));
        } catch { lines.push("    - 来源哈希记录无法解析。"); }
      }
      lines.push(
        "  - 实际 HTTP 请求体：" +
        (row.request_body_bytes === null ? "未能从适配器取得请求体凭据" :
          row.request_body_bytes + " 字节；SHA-256 " + row.request_body_sha256) + "。"
      );
      if (row.wire_message_count !== null) {
        lines.push(
          "  - HTTP body 实际消息：" + row.wire_message_count + " 条；tool 消息 " +
          row.wire_tool_message_count + " 条（" + row.wire_tool_message_characters +
          " 字符 / " + row.wire_tool_message_utf8_bytes + " UTF-8 字节）。"
        );
      }
      if (row.dispatched_at === null) {
        lines.push("  - 最终上下文清单：尚未完成 dispatch，无法确认 Provider 实际收到哪些上下文。");
      } else {
        try {
          const manifest = JSON.parse(row.wire_context_manifest_json) as Array<{ kind?: string; role?: string; characters?: number; sha256?: string }>;
          const counts = new Map<string, number>();
          for (const item of manifest) counts.set(String(item.kind ?? "other"), (counts.get(String(item.kind ?? "other")) ?? 0) + 1);
          const labels: Array<[string, string]> = [
            ["safety", "安全规则"], ["identity", "身份投影"], ["memory", "长期记忆"],
            ["continuity", "连续性资料"], ["history_user", "历史用户消息"],
            ["history_assistant", "历史助手消息"], ["current_user", "当前用户消息"],
            ["tool_result", "工具结果"], ["system_other", "其他系统上下文"]
          ];
          lines.push("  - 最终 HTTP body 上下文清单（只记录类别、长度与哈希，不保存正文）：" +
            labels.filter(([key]) => (counts.get(key) ?? 0) > 0)
              .map(([key, label]) => label + " " + counts.get(key)).join("；") +
            "；消息总数 " + manifest.length + "。");
          const memoryRefs = JSON.parse(row.wire_context_memory_refs_json) as string[];
          lines.push("  - 最终 HTTP body 中长期记忆：" + memoryRefs.length +
            " 条；memory ID：" + (memoryRefs.length ? memoryRefs.join(", ") : "无或未能识别") + "。");
          if (invocationMemoryRefs !== null) {
            const matches = JSON.stringify(invocationMemoryRefs) === JSON.stringify([...memoryRefs].sort());
            lines.push("  - Invocation 记忆选择与 Provider 最终交付对照：Core 选中 " +
              invocationMemoryRefs.length + " 条；最终 HTTP body 交付 " + memoryRefs.length +
              " 条；ID 集合" + (matches ? "匹配" : "不匹配") + "。");
            const notDelivered = invocationMemoryRefs.filter(id => !memoryRefs.includes(id));
            const unexpected = memoryRefs.filter(id => !invocationMemoryRefs.includes(id));
            if (notDelivered.length) lines.push("    - Core 已选中但未进入最终 HTTP body：" + notDelivered.join(", ") + "。");
            if (unexpected.length) lines.push("    - 最终 HTTP body 中未出现在 Invocation 记忆引用里的 ID：" + unexpected.join(", ") + "。");
          }
          lines.push("  - 上下文清单 SHA-256：" + (row.wire_context_manifest_sha256 ?? "未生成") + "。");
        } catch {
          lines.push("  - 最终上下文清单：记录无法解析，不能确认各类上下文的最终交付情况。");
        }
      }
      if (row.wire_public_page_count !== null && row.wire_public_page_count > 0) {
        lines.push(
          "  - HTTP body 中的网页正文：" + row.wire_public_page_count + " 个；" +
          row.wire_public_page_delivered_characters + " 字符 / " +
          row.wire_public_page_delivered_utf8_bytes + " UTF-8 字节；SHA-256 " +
          row.wire_public_page_delivered_sha256 + "。"
        );
      }
      if (row.delivery_integrity_match !== null && (row.public_page_count > 0 || (row.wire_public_page_count ?? 0) > 0)) {
        lines.push("  - ModelRequest 与实际 HTTP body 的网页正文一致性：" +
          (row.delivery_integrity_match === 1 ? "匹配" : "不匹配或无法验证") + "。");
      }
      if (row.provider_response_id) lines.push("  - 供应商响应 ID：" + row.provider_response_id + "。");
      if (row.input_tokens !== null) lines.push("  - 供应商返回 input_tokens=" + row.input_tokens + "。");
      if (row.output_tokens !== null) lines.push("  - 供应商返回 output_tokens=" + row.output_tokens + "。");
      if (row.total_tokens !== null) lines.push("  - 供应商返回 total_tokens=" + row.total_tokens + "。");
      if (row.error_kind) lines.push("  - 调用错误类型：" + row.error_kind + "。");
    }
    lines.push("- **证据边界：** dispatch_attempted 表示 Core 调用了 fetch；HTTP 响应状态表示收到上游响应；completed 表示 Core 成功解析了模型响应。即使 HTTP 200，也不能证明模型内部逐字读取或正确使用了全部正文。");
    return lines.join("\n");
  }
}
