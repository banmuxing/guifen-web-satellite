import { createHash, randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";

export interface MemoryReflectionSettings {
  principalId: string;
  enabled: boolean;
  paused: boolean;
  intervalTurns: number;
  maxCandidates: number;
  maxInputChars: number;
  dailyTokenBudget: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface MemoryReflectionSourceMessage {
  id: string;
  sequenceNo: number;
  content: string;
  createdAt: string;
}

export interface MemoryReflectionRun {
  id: string;
  principalId: string;
  conversationId: string;
  sourceStartSequence: number;
  sourceEndSequence: number;
  sourceHash: string;
  policyVersion: number;
  trigger: "automatic" | "manual";
  status: "pending" | "running" | "completed" | "failed" | "paused" | "indeterminate";
  attemptCount: number;
  inputTokens: number | null;
  outputTokens: number | null;
  candidateCount: number;
  duplicateCount: number;
  skippedCount: number;
  errorCode: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface MemoryReflectionRunItem {
  id: string;
  runId: string;
  principalId: string;
  candidateKeySha256: string;
  memoryId: string | null;
  outcome: "proposed" | "potential_conflict" | "duplicate" | "rejected_sensitive" | "rejected_invalid" | "source_unavailable";
  sourceMessageIds: string[];
  relatedMemoryIds: string[];
  reasonCode: string;
  explanation: string;
  createdAt: string;
}

export interface MemoryReflectionRunDetails {
  run: MemoryReflectionRun;
  items: MemoryReflectionRunItem[];
}

interface RunRow {
  id: string; principal_id: string; conversation_id: string;
  source_start_sequence: number; source_end_sequence: number; source_hash: string;
  policy_version: number; trigger: "automatic" | "manual"; status: MemoryReflectionRun["status"];
  attempt_count: number; input_tokens: number | null; output_tokens: number | null;
  candidate_count: number; duplicate_count: number; skipped_count: number;
  error_code: string | null; created_at: string; started_at: string | null; completed_at: string | null;
}
interface ItemRow {
  id: string; run_id: string; principal_id: string; candidate_key_sha256: string;
  memory_id: string | null; outcome: MemoryReflectionRunItem["outcome"];
  source_message_ids_json: string; related_memory_ids_json: string;
  reason_code: string; explanation: string; created_at: string;
}
interface SettingsRow {
  principal_id: string; enabled: number; paused: number; interval_turns: number;
  max_candidates: number; max_input_chars: number; daily_token_budget: number;
  updated_at: string; updated_by: string | null;
}

const DEFAULTS = {
  enabled: false, paused: false, intervalTurns: 20,
  maxCandidates: 3, maxInputChars: 8000, dailyTokenBudget: 16384
} as const;

export function hashReflectionSourceMessages(messages: readonly MemoryReflectionSourceMessage[]): string {
  const canonical = messages.map(message => ({
    id: message.id, sequenceNo: message.sequenceNo, content: message.content, createdAt: message.createdAt
  }));
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

function mapRun(row: RunRow): MemoryReflectionRun {
  return {
    id: row.id, principalId: row.principal_id, conversationId: row.conversation_id,
    sourceStartSequence: row.source_start_sequence, sourceEndSequence: row.source_end_sequence,
    sourceHash: row.source_hash, policyVersion: row.policy_version, trigger: row.trigger,
    status: row.status, attemptCount: row.attempt_count, inputTokens: row.input_tokens,
    outputTokens: row.output_tokens, candidateCount: row.candidate_count,
    duplicateCount: row.duplicate_count, skippedCount: row.skipped_count,
    errorCode: row.error_code, createdAt: row.created_at,
    startedAt: row.started_at, completedAt: row.completed_at
  };
}


export class MemoryReflectionRepository {
  constructor(private readonly database: CoreDatabase) {}

  getSettings(principalId: string): MemoryReflectionSettings {
    const principal = this.database.prepare("SELECT 1 AS found FROM principals WHERE id = ?").get(principalId);
    if (!principal) throw new Error("MEMORY_REFLECTION_PRINCIPAL_NOT_FOUND");
    const row = this.database.prepare(
      "SELECT * FROM memory_reflection_settings WHERE principal_id = ?"
    ).get(principalId) as SettingsRow | undefined;
    return row ? {
      principalId, enabled: row.enabled === 1, paused: row.paused === 1,
      intervalTurns: row.interval_turns, maxCandidates: row.max_candidates,
      maxInputChars: row.max_input_chars, dailyTokenBudget: row.daily_token_budget,
      updatedAt: row.updated_at, updatedBy: row.updated_by
    } : { principalId, ...DEFAULTS, updatedAt: null, updatedBy: null };
  }

  updateSettings(input: {
    principalId: string; actorId: string; enabled?: boolean; paused?: boolean;
    intervalTurns?: number; maxCandidates?: number; maxInputChars?: number; dailyTokenBudget?: number;
  }): MemoryReflectionSettings {
    const current = this.getSettings(input.principalId);
    const next = {
      enabled: input.enabled ?? current.enabled,
      paused: input.paused ?? current.paused,
      intervalTurns: input.intervalTurns ?? current.intervalTurns,
      maxCandidates: input.maxCandidates ?? current.maxCandidates,
      maxInputChars: input.maxInputChars ?? current.maxInputChars,
      dailyTokenBudget: input.dailyTokenBudget ?? current.dailyTokenBudget
    };
    if (typeof next.enabled !== "boolean" || typeof next.paused !== "boolean" ||
        !Number.isInteger(next.intervalTurns) || next.intervalTurns < 5 || next.intervalTurns > 500 ||
        !Number.isInteger(next.maxCandidates) || next.maxCandidates < 1 || next.maxCandidates > 5 ||
        !Number.isInteger(next.maxInputChars) || next.maxInputChars < 1000 || next.maxInputChars > 12000 ||
        !Number.isInteger(next.dailyTokenBudget) || next.dailyTokenBudget < 1024 || next.dailyTokenBudget > 50000) {
      throw new Error("MEMORY_REFLECTION_SETTINGS_INVALID");
    }
    const now = new Date().toISOString();
    const apply = this.database.transaction(() => {
      this.database.prepare(`
        INSERT INTO memory_reflection_settings (
          principal_id, enabled, paused, interval_turns, max_candidates,
          max_input_chars, daily_token_budget, updated_at, updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(principal_id) DO UPDATE SET
          enabled = excluded.enabled, paused = excluded.paused,
          interval_turns = excluded.interval_turns, max_candidates = excluded.max_candidates,
          max_input_chars = excluded.max_input_chars, daily_token_budget = excluded.daily_token_budget,
          updated_at = excluded.updated_at, updated_by = excluded.updated_by
      `).run(input.principalId, Number(next.enabled), Number(next.paused), next.intervalTurns,
        next.maxCandidates, next.maxInputChars, next.dailyTokenBudget, now, input.actorId);
      this.appendEvent(input.principalId, null, "settings_updated", "user", input.actorId, next, now);
    });
    apply.immediate();
    return this.getSettings(input.principalId);
  }

  getCompletedUserMessages(
    principalId: string, conversationId: string, startSequence = 1, endSequence = Number.MAX_SAFE_INTEGER
  ): MemoryReflectionSourceMessage[] {
    const conversation = this.database.prepare(
      "SELECT 1 AS found FROM conversations WHERE id = ? AND principal_id = ?"
    ).get(conversationId, principalId);
    if (!conversation) throw new Error("MEMORY_REFLECTION_CONVERSATION_NOT_FOUND");
    const rows = this.database.prepare(`
      SELECT m.id, m.sequence_no, m.content, m.created_at
      FROM dialogue_messages m
      JOIN conversations c ON c.id = m.conversation_id
      JOIN dialogue_turns t ON t.id = m.turn_id AND t.principal_id = c.principal_id
      WHERE c.principal_id = ? AND m.conversation_id = ? AND m.role = 'user'
        AND t.status = 'completed' AND m.sequence_no BETWEEN ? AND ?
      ORDER BY m.sequence_no ASC
    `).all(principalId, conversationId, startSequence, endSequence) as Array<{
      id: string; sequence_no: number; content: string; created_at: string;
    }>;
    return rows.map(row => ({
      id: row.id, sequenceNo: row.sequence_no, content: row.content, createdAt: row.created_at
    }));
  }

  enqueueIfDue(principalId: string, conversationId: string, policyVersion = 1): MemoryReflectionRun | null {
    const settings = this.getSettings(principalId);
    if (!settings.enabled || settings.paused) return null;
    const messages = this.getCompletedUserMessages(principalId, conversationId);
    if (messages.length === 0) return null;
    const latest = this.database.prepare(`
      SELECT source_end_sequence FROM memory_reflection_runs
      WHERE principal_id = ? AND conversation_id = ?
      ORDER BY source_end_sequence DESC, created_at DESC LIMIT 1
    `).get(principalId, conversationId) as { source_end_sequence: number } | undefined;
    const pendingMessages = latest
      ? messages.filter(message => message.sequenceNo > latest.source_end_sequence).slice(0, settings.intervalTurns)
      : messages.slice(-settings.intervalTurns);
    if (pendingMessages.length < settings.intervalTurns) return null;
    const start = pendingMessages[0]!.sequenceNo;
    const end = pendingMessages[pendingMessages.length - 1]!.sequenceNo;
    return this.enqueue({
      principalId, conversationId, startSequence: start, endSequence: end,
      trigger: "automatic", policyVersion,
      idempotencyKey: `auto:${principalId}:${conversationId}:${start}:${end}:${policyVersion}`
    });
  }

  enqueueManual(input: {
    principalId: string; conversationId: string; actorId: string;
    startSequence?: number; endSequence?: number; policyVersion?: number;
  }): MemoryReflectionRun {
    const settings = this.getSettings(input.principalId);
    if (settings.paused) throw new Error("MEMORY_REFLECTION_PAUSED");
    if (input.startSequence !== undefined && input.endSequence !== undefined &&
        input.endSequence < input.startSequence) throw new Error("MEMORY_REFLECTION_RANGE_INVALID");
    const messages = this.getCompletedUserMessages(
      input.principalId, input.conversationId,
      input.startSequence ?? 1, input.endSequence ?? Number.MAX_SAFE_INTEGER
    );
    if (messages.length === 0) throw new Error("MEMORY_REFLECTION_NO_COMPLETED_USER_MESSAGES");
    const selected = input.startSequence !== undefined || input.endSequence !== undefined
      ? messages
      : messages.slice(-settings.intervalTurns);
    return this.enqueue({
      principalId: input.principalId, conversationId: input.conversationId,
      startSequence: selected[0]!.sequenceNo, endSequence: selected[selected.length - 1]!.sequenceNo,
      trigger: "manual", policyVersion: input.policyVersion ?? 1,
      idempotencyKey: "manual:" + randomUUID(), actorId: input.actorId
    });
  }

  private enqueue(input: {
    principalId: string; conversationId: string; startSequence: number; endSequence: number;
    trigger: "automatic" | "manual"; policyVersion: number; idempotencyKey: string; actorId?: string;
  }): MemoryReflectionRun {
    const messages = this.getCompletedUserMessages(
      input.principalId, input.conversationId, input.startSequence, input.endSequence
    );
    if (messages.length === 0) throw new Error("MEMORY_REFLECTION_SOURCE_RANGE_EMPTY");
    const sourceHash = hashReflectionSourceMessages(messages);
    const now = new Date().toISOString();
    const id = randomUUID();
    const apply = this.database.transaction(() => {
      const inserted = this.database.prepare(`
        INSERT OR IGNORE INTO memory_reflection_runs (
          id, principal_id, conversation_id, source_start_sequence, source_end_sequence,
          source_hash, policy_version, trigger, status, idempotency_key, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
      `).run(id, input.principalId, input.conversationId, input.startSequence, input.endSequence,
        sourceHash, input.policyVersion, input.trigger, input.idempotencyKey, now);
      const row = this.database.prepare(
        "SELECT id FROM memory_reflection_runs WHERE idempotency_key = ?"
      ).get(input.idempotencyKey) as { id: string };
      if (inserted.changes === 1) {
        this.appendEvent(input.principalId, row.id, "queued", input.trigger === "manual" ? "user" : "system",
          input.actorId ?? null, { startSequence: input.startSequence, endSequence: input.endSequence, trigger: input.trigger }, now);
      }
      return row.id;
    });
    const runId = apply.immediate();
    return this.getRun(input.principalId, runId)!;
  }

  claimNext(): MemoryReflectionRun | null {
    const now = new Date().toISOString();
    const claim = this.database.transaction(() => {
      const row = this.database.prepare(`
        SELECT r.id, r.principal_id FROM memory_reflection_runs r
        LEFT JOIN memory_reflection_settings s ON s.principal_id = r.principal_id
        WHERE r.status = 'pending' AND COALESCE(s.paused, 0) = 0
          AND (r.trigger = 'manual' OR COALESCE(s.enabled, 0) = 1)
        ORDER BY r.created_at ASC LIMIT 1
      `).get() as { id: string; principal_id: string } | undefined;
      if (!row) return null;
      const updated = this.database.prepare(`
        UPDATE memory_reflection_runs
        SET status = 'running', attempt_count = attempt_count + 1, started_at = ?, error_code = NULL
        WHERE id = ? AND principal_id = ? AND status = 'pending'
      `).run(now, row.id, row.principal_id);
      if (updated.changes !== 1) return null;
      const run = this.getRun(row.principal_id, row.id);
      this.appendEvent(row.principal_id, row.id, "started", "system", null,
        { attemptCount: run?.attemptCount ?? 1 }, now);
      return run;
    });
    return claim.immediate();
  }

  recoverInterruptedRuns(): number {
    const rows = this.database.prepare(
      "SELECT id, principal_id FROM memory_reflection_runs WHERE status = 'running'"
    ).all() as Array<{ id: string; principal_id: string }>;
    const now = new Date().toISOString();
    for (const row of rows) {
      const apply = this.database.transaction(() => {
        this.database.prepare(`
          UPDATE memory_reflection_runs SET status = 'indeterminate',
            error_code = 'REFLECTION_PROCESS_INTERRUPTED', completed_at = ?
          WHERE id = ? AND principal_id = ? AND status = 'running'
        `).run(now, row.id, row.principal_id);
        this.appendEvent(row.principal_id, row.id, "indeterminate", "system", null,
          { automaticRetry: false }, now);
      });
      apply.immediate();
    }
    return rows.length;
  }

  getRunSourceMessages(run: MemoryReflectionRun): MemoryReflectionSourceMessage[] {
    return this.getCompletedUserMessages(run.principalId, run.conversationId,
      run.sourceStartSequence, run.sourceEndSequence);
  }

  getExactDuplicate(principalId: string, memoryType: string, content: string): { memoryId: string; content: string } | null {
    const row = this.database.prepare(`
      SELECT i.id AS memory_id, v.content
      FROM memory_items i JOIN memory_versions v
        ON v.principal_id = i.principal_id AND v.memory_id = i.id AND v.id = i.current_version_id
      WHERE i.principal_id = ? AND i.memory_type = ? AND i.status IN ('proposed', 'active')
        AND lower(trim(v.content)) = lower(trim(?))
      ORDER BY CASE i.status WHEN 'active' THEN 0 ELSE 1 END, i.updated_at DESC
      LIMIT 1
    `).get(principalId, memoryType, content) as { memory_id: string; content: string } | undefined;
    return row ? { memoryId: row.memory_id, content: row.content } : null;
  }

  hasRunItem(runId: string, candidateKeySha256: string): boolean {
    return Boolean(this.database.prepare(
      "SELECT 1 AS found FROM memory_reflection_run_items WHERE run_id = ? AND candidate_key_sha256 = ?"
    ).get(runId, candidateKeySha256));
  }

  recordRunItem(input: {
    runId: string; principalId: string; candidateKeySha256: string; memoryId: string | null;
    outcome: MemoryReflectionRunItem["outcome"]; sourceMessageIds: readonly string[];
    relatedMemoryIds?: readonly string[]; reasonCode: string; explanation?: string;
  }): void {
    const now = new Date().toISOString();
    const apply = this.database.transaction(() => {
      const inserted = this.database.prepare(`
        INSERT OR IGNORE INTO memory_reflection_run_items (
          id, run_id, principal_id, candidate_key_sha256, memory_id, outcome,
          source_message_ids_json, related_memory_ids_json, reason_code, explanation, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(randomUUID(), input.runId, input.principalId, input.candidateKeySha256,
        input.memoryId, input.outcome, JSON.stringify(input.sourceMessageIds),
        JSON.stringify(input.relatedMemoryIds ?? []), input.reasonCode, (input.explanation ?? "").slice(0, 500), now);
      if (inserted.changes === 1) {
        this.appendEvent(input.principalId, input.runId, "candidate_" + input.outcome, "system", null,
          { candidateKeySha256: input.candidateKeySha256, memoryId: input.memoryId, reasonCode: input.reasonCode }, now);
      }
    });
    apply.immediate();
  }

  setRunUsage(runId: string, principalId: string, inputTokens: number | null, outputTokens: number | null): void {
    this.database.prepare(`
      UPDATE memory_reflection_runs SET input_tokens = ?, output_tokens = ?
      WHERE id = ? AND principal_id = ? AND status = 'running'
    `).run(inputTokens, outputTokens, runId, principalId);
  }

  getDailyUsage(principalId: string): number {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const row = this.database.prepare(`
      SELECT COALESCE(SUM(COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0)), 0) AS tokens
      FROM memory_reflection_runs WHERE principal_id = ? AND created_at >= ?
    `).get(principalId, since) as { tokens: number };
    return row.tokens;
  }

  completeRun(runId: string, principalId: string): void {
    const now = new Date().toISOString();
    const counts = this.database.prepare(`
      SELECT
        SUM(CASE WHEN outcome IN ('proposed', 'potential_conflict') THEN 1 ELSE 0 END) AS candidates,
        SUM(CASE WHEN outcome = 'duplicate' THEN 1 ELSE 0 END) AS duplicates,
        SUM(CASE WHEN outcome IN ('rejected_sensitive', 'rejected_invalid', 'source_unavailable') THEN 1 ELSE 0 END) AS skipped
      FROM memory_reflection_run_items WHERE run_id = ? AND principal_id = ?
    `).get(runId, principalId) as { candidates: number | null; duplicates: number | null; skipped: number | null };
    const apply = this.database.transaction(() => {
      this.database.prepare(`
        UPDATE memory_reflection_runs SET status = 'completed', candidate_count = ?,
          duplicate_count = ?, skipped_count = ?, completed_at = ?, error_code = NULL
        WHERE id = ? AND principal_id = ? AND status IN ('running', 'paused')
      `).run(counts.candidates ?? 0, counts.duplicates ?? 0, counts.skipped ?? 0, now, runId, principalId);
      this.appendEvent(principalId, runId, "completed", "system", null,
        { candidateCount: counts.candidates ?? 0, duplicateCount: counts.duplicates ?? 0, skippedCount: counts.skipped ?? 0 }, now);
    });
    apply.immediate();
  }

  failRun(runId: string, principalId: string, errorCode: string): void {
    const now = new Date().toISOString();
    const apply = this.database.transaction(() => {
      this.database.prepare(`
        UPDATE memory_reflection_runs SET status = 'failed', error_code = ?, completed_at = ?
        WHERE id = ? AND principal_id = ? AND status = 'running'
      `).run(errorCode.slice(0, 80), now, runId, principalId);
      this.appendEvent(principalId, runId, "failed", "system", null, { errorCode }, now);
    });
    apply.immediate();
  }

  pauseRun(runId: string, principalId: string, reasonCode: string): void {
    const now = new Date().toISOString();
    const apply = this.database.transaction(() => {
      this.database.prepare(`
        UPDATE memory_reflection_runs SET status = 'paused', error_code = ?, completed_at = ?
        WHERE id = ? AND principal_id = ? AND status = 'running'
      `).run(reasonCode.slice(0, 80), now, runId, principalId);
      this.appendEvent(principalId, runId, "paused", "system", null, { reasonCode }, now);
    });
    apply.immediate();
  }

  resumeRun(principalId: string, runId: string, actorId: string): MemoryReflectionRun {
    const now = new Date().toISOString();
    const existing = this.getRun(principalId, runId);
    if (!existing || existing.status !== "paused") throw new Error("MEMORY_REFLECTION_RUN_NOT_RESUMABLE");
    if (existing.inputTokens !== null || existing.outputTokens !== null) {
      throw new Error("MEMORY_REFLECTION_RUN_ALREADY_CONSUMED_BUDGET");
    }
    const apply = this.database.transaction(() => {
      const updated = this.database.prepare(`
        UPDATE memory_reflection_runs SET status = 'pending', error_code = NULL,
          started_at = NULL, completed_at = NULL
        WHERE id = ? AND principal_id = ? AND status = 'paused'
      `).run(runId, principalId);
      if (updated.changes !== 1) throw new Error("MEMORY_REFLECTION_RUN_NOT_RESUMABLE");
      this.appendEvent(principalId, runId, "resumed", "user", actorId, { attemptCount: true }, now);
    });
    apply.immediate();
    return this.getRun(principalId, runId)!;
  }

  listRuns(principalId: string, limit = 20): MemoryReflectionRun[] {
    const rows = this.database.prepare(`
      SELECT * FROM memory_reflection_runs WHERE principal_id = ?
      ORDER BY created_at DESC LIMIT ?
    `).all(principalId, Math.max(1, Math.min(100, Math.trunc(limit)))) as RunRow[];
    return rows.map(mapRun);
  }

  getRun(principalId: string, runId: string): MemoryReflectionRun | null {
    const row = this.database.prepare(
      "SELECT * FROM memory_reflection_runs WHERE id = ? AND principal_id = ?"
    ).get(runId, principalId) as RunRow | undefined;
    return row ? mapRun(row) : null;
  }

  getRunDetails(principalId: string, runId: string): MemoryReflectionRunDetails | null {
    const run = this.getRun(principalId, runId);
    if (!run) return null;
    const rows = this.database.prepare(`
      SELECT * FROM memory_reflection_run_items
      WHERE run_id = ? AND principal_id = ? ORDER BY created_at ASC
    `).all(runId, principalId) as ItemRow[];
    return { run, items: rows.map(row => ({
      id: row.id, runId: row.run_id, principalId: row.principal_id,
      candidateKeySha256: row.candidate_key_sha256, memoryId: row.memory_id,
      outcome: row.outcome, sourceMessageIds: JSON.parse(row.source_message_ids_json) as string[],
      relatedMemoryIds: JSON.parse(row.related_memory_ids_json) as string[],
      reasonCode: row.reason_code, explanation: row.explanation, createdAt: row.created_at
    })) };
  }

  private appendEvent(
    principalId: string, runId: string | null, eventType: string, actorType: "user" | "system",
    actorId: string | null, metadata: unknown, now = new Date().toISOString()
  ): void {
    this.database.prepare(`
      INSERT INTO memory_reflection_events (
        id, run_id, principal_id, event_type, actor_type, actor_id, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(randomUUID(), runId, principalId, eventType, actorType, actorId,
      JSON.stringify(metadata), now);
  }
}
