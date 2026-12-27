import { createHash, randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";
import type { ModelResponse, ModelUsage } from "../model/model.types.js";
import type { DialogueMessageRecord, DialogueTurnRecord } from "../dialogue/dialogue.types.js";
import type { MemoryContextReference, MemoryContextSnapshot } from "./memory-context.js";
import { normalizeGrowthCode, recordAutomaticGrowthExperience } from "../growth/growth-event.repository.js";

export type InvocationStatus = "pending" | "completed" | "failed" | "indeterminate";

export interface InvocationIdentitySnapshot {
  identityVersion: number;
  identityContentHash: string;
  projectionVersion: number;
  projectionHash: string;
}

export interface ModelInvocationRecord extends InvocationIdentitySnapshot {
  memoryContextRefs: MemoryContextReference[];
  memoryContextPolicyVersion: number;
  dialogueSummaryId: string | null;
  projectStateSnapshotId: string | null;
  id: string;
  principalId: string;
  conversationId: string;
  turnId: string;
  requestId: string;
  status: InvocationStatus;
  provider: string | null;
  model: string | null;
  providerResponseId: string | null;
  usage: ModelUsage;
  durationMs: number | null;
  errorKind: string | null;
  errorCode: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface ClaimInvocationResult {
  claimed: boolean;
  invocation: ModelInvocationRecord;
  turn: DialogueTurnRecord;
}

interface InvocationRow {
  id: string; principal_id: string; conversation_id: string; turn_id: string;
  request_id: string; status: InvocationStatus; provider: string | null;
  model: string | null; provider_response_id: string | null;
  input_tokens: number | null; output_tokens: number | null; total_tokens: number | null;
  cache_hit_input_tokens: number | null; cache_miss_input_tokens: number | null;
  reasoning_tokens: number | null; duration_ms: number | null; error_kind: string | null;
  error_code: string | null; identity_version: number; identity_content_hash: string;
  projection_version: number; projection_hash: string; memory_context_refs_json: string;
  memory_context_policy_version: number; dialogue_summary_id: string | null;
  project_state_snapshot_id: string | null; created_at: string; completed_at: string | null;
}
interface TurnRow {
  id: string; principal_id: string; conversation_id: string; request_id: string;
  request_fingerprint: string; status: DialogueTurnRecord["status"];
  user_message_id: string | null; assistant_message_id: string | null;
  error_code: string | null; created_at: string; updated_at: string; completed_at: string | null;
}
interface MessageRow {
  id: string; conversation_id: string; turn_id: string; sequence_no: number;
  role: "user" | "assistant"; content: string; status: "accepted" | "completed"; created_at: string;
}

function mapInvocation(row: InvocationRow): ModelInvocationRecord {
  return {
    id: row.id, principalId: row.principal_id, conversationId: row.conversation_id,
    turnId: row.turn_id, requestId: row.request_id, status: row.status,
    provider: row.provider, model: row.model, providerResponseId: row.provider_response_id,
    usage: {
      inputTokens: row.input_tokens, outputTokens: row.output_tokens, totalTokens: row.total_tokens,
      cacheHitInputTokens: row.cache_hit_input_tokens, cacheMissInputTokens: row.cache_miss_input_tokens,
      reasoningTokens: row.reasoning_tokens
    },
    durationMs: row.duration_ms, errorKind: row.error_kind, errorCode: row.error_code,
    identityVersion: row.identity_version, identityContentHash: row.identity_content_hash,
    projectionVersion: row.projection_version, projectionHash: row.projection_hash,
    memoryContextRefs: JSON.parse(row.memory_context_refs_json) as MemoryContextReference[],
    memoryContextPolicyVersion: row.memory_context_policy_version,
    dialogueSummaryId: row.dialogue_summary_id,
    projectStateSnapshotId: row.project_state_snapshot_id,
    createdAt: row.created_at, completedAt: row.completed_at
  };
}

function mapTurn(row: TurnRow): DialogueTurnRecord {
  return {
    id: row.id, principalId: row.principal_id, conversationId: row.conversation_id,
    requestId: row.request_id, requestFingerprint: row.request_fingerprint, status: row.status,
    userMessageId: row.user_message_id, assistantMessageId: row.assistant_message_id,
    errorCode: row.error_code, createdAt: row.created_at, updatedAt: row.updated_at,
    completedAt: row.completed_at
  };
}

function mapMessage(row: MessageRow | undefined): DialogueMessageRecord | null {
  return row ? {
    id: row.id, conversationId: row.conversation_id, turnId: row.turn_id,
    sequenceNo: row.sequence_no, role: row.role, content: row.content,
    status: row.status, createdAt: row.created_at
  } : null;
}

export class CognitionRepository {
  constructor(private readonly database: CoreDatabase) {}
  recordMemorySearch(input: { principalId: string; turnId: string; status: "executed" | "skipped" | "failed"; query: string; resultCount: number | null; memoryRefs?: readonly string[]; errorCode?: string | null }): void {
    const query = input.query.trim();
    const hash = query ? createHash("sha256").update(query, "utf8").digest("hex") : null;
    const refs = [...new Set((input.memoryRefs ?? []).filter(value => typeof value === "string" && value.length > 0 && value.length <= 128))].slice(0, 5);
    this.database.prepare(`INSERT OR IGNORE INTO memory_search_executions
      (id, principal_id, turn_id, status, query_sha256, query_characters, result_count, memory_refs_json, error_code, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      randomUUID(), input.principalId, input.turnId, input.status, hash,
      Array.from(query).length, input.resultCount, JSON.stringify(refs),
      input.errorCode ?? null, new Date().toISOString()
    );
  }

  recoverPendingInvocations(): number {
    const recover = this.database.transaction(() => {
      const now = new Date().toISOString();
      const pending = this.database.prepare(
        "SELECT id, principal_id, provider, model, turn_id FROM model_invocations WHERE status = 'pending'"
      ).all() as Array<{ id: string; principal_id: string; provider: string | null; model: string | null; turn_id: string }>;
      this.database.prepare(`
        UPDATE model_invocations
        SET status = 'indeterminate', error_kind = 'unknown',
            error_code = 'CORE_RESTART_DURING_MODEL_CALL', completed_at = ?
        WHERE status = 'pending'
      `).run(now);
      this.database.prepare(`
        UPDATE dialogue_turns
        SET status = 'indeterminate', error_code = 'CORE_RESTART_DURING_MODEL_CALL',
            updated_at = ?, completed_at = ?
        WHERE status = 'processing'
          AND id IN (SELECT turn_id FROM model_invocations WHERE status = 'indeterminate'
            AND error_code = 'CORE_RESTART_DURING_MODEL_CALL')
      `).run(now, now);
      for (const row of pending) {
        recordAutomaticGrowthExperience(this.database, {
          principalId: row.principal_id,
          subject: "模型调用中断",
          summary: "Core 重启时模型调用仍处于 pending，结果被标记为 indeterminate；系统不会自动重试。",
          evidenceKind: "model_invocation", evidenceRef: row.id,
          details: { status: "indeterminate", errorCode: "CORE_RESTART_DURING_MODEL_CALL", provider: row.provider, model: row.model },
          occurredAt: now
        });
      }
      return pending.length;
    });
    return recover.immediate();
  }

  claimInvocation(
    principalId: string,
    turnId: string,
    identity: InvocationIdentitySnapshot,
    memoryContext: Pick<MemoryContextSnapshot, "references" | "policyVersion"> = { references: [], policyVersion: 0 },
    continuity: { dialogueSummaryId?: string | null; projectStateSnapshotId?: string | null } = {}
  ): ClaimInvocationResult {
    const claim = this.database.transaction(() => {
      const turnRow = this.database.prepare(
        "SELECT * FROM dialogue_turns WHERE principal_id = ? AND id = ?"
      ).get(principalId, turnId) as TurnRow | undefined;
      if (!turnRow) throw new Error("COGNITION_TURN_NOT_FOUND");

      const existing = this.database.prepare(
        "SELECT * FROM model_invocations WHERE turn_id = ?"
      ).get(turnId) as InvocationRow | undefined;
      if (existing) return { claimed: false, invocation: mapInvocation(existing), turn: mapTurn(turnRow) };

      if (turnRow.status !== "accepted") throw new Error("COGNITION_TURN_NOT_CLAIMABLE");
      const conversation = this.database.prepare(
        "SELECT status FROM conversations WHERE id = ? AND principal_id = ?"
      ).get(turnRow.conversation_id, principalId) as { status: string } | undefined;
      if (!conversation) throw new Error("DIALOGUE_CONVERSATION_NOT_FOUND");
      if (conversation.status !== "active") throw new Error("DIALOGUE_CONVERSATION_ARCHIVED");

      const earlierOrActive = this.database.prepare(`
        SELECT t.id FROM dialogue_turns t
        JOIN dialogue_messages m ON m.id = t.user_message_id
        WHERE t.conversation_id = ? AND t.id <> ?
          AND (t.status = 'processing' OR (t.status = 'accepted'
            AND m.sequence_no < (
            SELECT sequence_no FROM dialogue_messages WHERE id = ?
          )))
        LIMIT 1
      `).get(turnRow.conversation_id, turnId, turnRow.user_message_id) as { id: string } | undefined;
      if (earlierOrActive) throw new Error("COGNITION_CONVERSATION_BUSY");

      const now = new Date().toISOString();
      const invocationId = randomUUID();
      this.database.prepare(
        "UPDATE dialogue_turns SET status = 'processing', updated_at = ? WHERE id = ? AND principal_id = ? AND status = 'accepted'"
      ).run(now, turnId, principalId);
      this.database.prepare(`
        INSERT INTO model_invocations (
          id, principal_id, conversation_id, turn_id, request_id, status,
          identity_version, identity_content_hash, projection_version, projection_hash,
          memory_context_refs_json, memory_context_policy_version,
          dialogue_summary_id, project_state_snapshot_id, created_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        invocationId, principalId, turnRow.conversation_id, turnId, turnRow.request_id,
        identity.identityVersion, identity.identityContentHash, identity.projectionVersion,
        identity.projectionHash, JSON.stringify(memoryContext.references), memoryContext.policyVersion,
        continuity.dialogueSummaryId ?? null, continuity.projectStateSnapshotId ?? null, now
      );
      const invocation = this.database.prepare(
        "SELECT * FROM model_invocations WHERE id = ?"
      ).get(invocationId) as InvocationRow;
      const updatedTurn = this.database.prepare(
        "SELECT * FROM dialogue_turns WHERE id = ?"
      ).get(turnId) as TurnRow;
      return { claimed: true, invocation: mapInvocation(invocation), turn: mapTurn(updatedTurn) };
    });
    return claim.immediate();
  }

  listRecentMessages(
    principalId: string,
    conversationId: string,
    throughSequence: number,
    limit = 20
  ): DialogueMessageRecord[] {
    const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 20));
    const rows = this.database.prepare(`
      SELECT m.* FROM dialogue_messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE c.principal_id = ? AND c.id = ? AND m.sequence_no <= ?
      ORDER BY m.sequence_no DESC LIMIT ?
    `).all(principalId, conversationId, throughSequence, safeLimit) as MessageRow[];
    return rows.reverse().map(row => mapMessage(row)!);
  }

  getInvocationByTurn(principalId: string, turnId: string): ModelInvocationRecord | null {
    const row = this.database.prepare(
      "SELECT * FROM model_invocations WHERE principal_id = ? AND turn_id = ?"
    ).get(principalId, turnId) as InvocationRow | undefined;
    return row ? mapInvocation(row) : null;
  }

  getAssistantMessage(principalId: string, turnId: string): DialogueMessageRecord | null {
    const row = this.database.prepare(`
      SELECT m.* FROM dialogue_messages m
      JOIN dialogue_turns t ON t.id = m.turn_id
      WHERE t.principal_id = ? AND t.id = ? AND m.role = 'assistant'
    `).get(principalId, turnId) as MessageRow | undefined;
    return mapMessage(row);
  }

  completeInvocation(
    principalId: string,
    turnId: string,
    response: ModelResponse,
    includeResearchCompletionAudit = false
  ): {
    invocation: ModelInvocationRecord; turn: DialogueTurnRecord; assistantMessage: DialogueMessageRecord;
  } {
    const baseContent = response.text.trim();
    if (!baseContent || baseContent.length > 32_000) throw new Error("COGNITION_INVALID_MODEL_RESPONSE");
    const complete = this.database.transaction(() => {
      const invocationRow = this.database.prepare(
        "SELECT * FROM model_invocations WHERE principal_id = ? AND turn_id = ?"
      ).get(principalId, turnId) as InvocationRow | undefined;
      if (!invocationRow) throw new Error("COGNITION_INVOCATION_NOT_FOUND");
      if (invocationRow.status !== "pending") throw new Error("COGNITION_INVOCATION_NOT_PENDING");
      const turnRow = this.database.prepare(
        "SELECT * FROM dialogue_turns WHERE principal_id = ? AND id = ?"
      ).get(principalId, turnId) as TurnRow | undefined;
      if (!turnRow || turnRow.status !== "processing") throw new Error("COGNITION_TURN_NOT_PROCESSING");
      const conversation = this.database.prepare(
        "SELECT next_sequence FROM conversations WHERE id = ? AND principal_id = ?"
      ).get(turnRow.conversation_id, principalId) as { next_sequence: number } | undefined;
      if (!conversation) throw new Error("DIALOGUE_CONVERSATION_NOT_FOUND");

      const now = new Date().toISOString();
      const completionAudit = includeResearchCompletionAudit
        ? [
            "",
            "",
            "---",
            "**Core 最终提交审计（与 Turn 状态在同一 SQLite 事务中写入）**",
            "- invocation_id：" + invocationRow.id + "；Invocation 状态=completed；错误码=NULL。",
            "- turn_id：" + turnRow.id + "；Turn 状态=completed；错误码=NULL。",
            "- 模型 Token：input=" + (response.usage.inputTokens ?? "未提供") +
              "；output=" + (response.usage.outputTokens ?? "未提供") +
              "；total=" + (response.usage.totalTokens ?? "未提供") + "。",
            "- 提交时间：" + now + "。"
          ].join("\n")
        : "";
      const candidateContent = baseContent + completionAudit;
      // Preserve the existing hard message-size limit. Very long research answers
      // keep their original content; the same completion facts remain queryable in SQLite.
      const content = candidateContent.length <= 32_000 ? candidateContent : baseContent;
      const messageId = randomUUID();
      this.database.prepare(
        "UPDATE conversations SET next_sequence = next_sequence + 1, updated_at = ? WHERE id = ? AND principal_id = ?"
      ).run(now, turnRow.conversation_id, principalId);
      this.database.prepare(`
        INSERT INTO dialogue_messages
          (id, conversation_id, turn_id, sequence_no, role, content, status, created_at)
        VALUES (?, ?, ?, ?, 'assistant', ?, 'completed', ?)
      `).run(messageId, turnRow.conversation_id, turnId, conversation.next_sequence, content, now);
      this.database.prepare(`
        UPDATE dialogue_turns SET status = 'completed', assistant_message_id = ?,
          error_code = NULL, updated_at = ?, completed_at = ?
        WHERE id = ? AND principal_id = ?
      `).run(messageId, now, now, turnId, principalId);
      this.database.prepare(`
        UPDATE model_invocations SET status = 'completed', provider = ?, model = ?,
          provider_response_id = ?, input_tokens = ?, output_tokens = ?, total_tokens = ?,
          cache_hit_input_tokens = ?, cache_miss_input_tokens = ?, reasoning_tokens = ?,
          duration_ms = ?, error_kind = NULL, error_code = NULL, completed_at = ?
        WHERE id = ? AND status = 'pending'
      `).run(
        response.provider, response.model, response.providerResponseId,
        response.usage.inputTokens, response.usage.outputTokens, response.usage.totalTokens,
        response.usage.cacheHitInputTokens, response.usage.cacheMissInputTokens,
        response.usage.reasoningTokens, response.durationMs, now, invocationRow.id
      );

      const invocation = this.database.prepare(
        "SELECT * FROM model_invocations WHERE id = ?"
      ).get(invocationRow.id) as InvocationRow;
      const turn = this.database.prepare(
        "SELECT * FROM dialogue_turns WHERE id = ?"
      ).get(turnId) as TurnRow;
      const message = this.database.prepare(
        "SELECT * FROM dialogue_messages WHERE id = ?"
      ).get(messageId) as MessageRow;
      return { invocation: mapInvocation(invocation), turn: mapTurn(turn), assistantMessage: mapMessage(message)! };
    });
    return complete.immediate();
  }

  failInvocation(
    principalId: string,
    turnId: string,
    status: "failed" | "indeterminate",
    errorKind: string,
    errorCode: string
  ): { invocation: ModelInvocationRecord; turn: DialogueTurnRecord } {
    const finish = this.database.transaction(() => {
      const invocation = this.database.prepare(
        "SELECT * FROM model_invocations WHERE principal_id = ? AND turn_id = ?"
      ).get(principalId, turnId) as InvocationRow | undefined;
      if (!invocation) throw new Error("COGNITION_INVOCATION_NOT_FOUND");
      if (invocation.status !== "pending") throw new Error("COGNITION_INVOCATION_NOT_PENDING");
      const now = new Date().toISOString();
      this.database.prepare(
        "UPDATE model_invocations SET status = ?, error_kind = ?, error_code = ?, completed_at = ? WHERE id = ? AND status = 'pending'"
      ).run(status, errorKind, errorCode, now, invocation.id);
      this.database.prepare(
        "UPDATE dialogue_turns SET status = ?, error_code = ?, updated_at = ?, completed_at = ? WHERE id = ? AND principal_id = ? AND status = 'processing'"
      ).run(status, errorCode, now, now, turnId, principalId);
      const safeErrorKind = normalizeGrowthCode(errorKind);
      const safeErrorCode = normalizeGrowthCode(errorCode);
      recordAutomaticGrowthExperience(this.database, {
        principalId, subject: "模型调用异常",
        summary: "模型调用以 " + status + " 结束（" + safeErrorKind + " / " + safeErrorCode + "）。",
        evidenceKind: "model_invocation", evidenceRef: invocation.id,
        details: { status, errorKind: safeErrorKind, errorCode: safeErrorCode },
        occurredAt: now
      });
      const updatedInvocation = this.database.prepare(
        "SELECT * FROM model_invocations WHERE id = ?"
      ).get(invocation.id) as InvocationRow;
      const updatedTurn = this.database.prepare(
        "SELECT * FROM dialogue_turns WHERE id = ?"
      ).get(turnId) as TurnRow;
      return { invocation: mapInvocation(updatedInvocation), turn: mapTurn(updatedTurn) };
    });
    return finish.immediate();
  }
}
