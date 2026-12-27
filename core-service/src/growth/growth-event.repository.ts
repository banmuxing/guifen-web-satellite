import { randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";

export function normalizeGrowthCode(value: unknown): string {
  return typeof value === "string" && /^[A-Za-z0-9_.:-]{1,120}$/.test(value)
    ? value
    : "UNCLASSIFIED";
}

type AutomaticExperienceInput = {
  principalId: string;
  eventType?: "experience_recorded" | "activity_completed";
  subject: string;
  summary: string;
  evidenceKind: "model_invocation" | "research_tool_execution" | "memory_event" | "user_confirmation";
  evidenceRef: string;
  evidenceLocator?: string | null;
  details?: Record<string, unknown>;
  actorType?: "user" | "system";
  actorId?: string | null;
  verificationStatus?: "system_verified" | "user_confirmed";
  verifiedBy?: string;
  occurredAt?: string;
};

/**
 * Records a deterministic event already committed in the same SQLite
 * transaction. No prompt, user content, tool arguments, or page body is stored.
 * The unique automatic-source index makes retries idempotent.
 */
export function recordAutomaticGrowthExperience(
  database: CoreDatabase,
  input: AutomaticExperienceInput
): string {
  if (!input.principalId.trim() || !input.evidenceRef.trim() ||
      !input.subject.trim() || !input.summary.trim()) {
    throw new Error("GROWTH_AUTOMATIC_EVENT_INPUT_INVALID");
  }
  const now = new Date().toISOString();
  const eventType = input.eventType ?? "experience_recorded";
  const verificationStatus = input.verificationStatus ?? "system_verified";
  const actorType = input.actorType ?? "system";
  const actorId = input.actorId ?? (actorType === "system" ? "guifen-core" : null);
  const verifiedBy = input.verifiedBy ?? (
    verificationStatus === "system_verified" ? "core-growth-verifier-v1" : actorId
  );
  if (!verifiedBy) throw new Error("GROWTH_AUTOMATIC_EVENT_VERIFIER_REQUIRED");

  const existing = database.prepare(`
    SELECT id FROM growth_events
    WHERE principal_id = ? AND evidence_kind = ? AND evidence_ref = ?
      AND event_type = ? AND origin = 'automatic'
  `).get(input.principalId, input.evidenceKind, input.evidenceRef, eventType) as { id: string } | undefined;
  if (existing) return existing.id;

  const id = randomUUID();
  const occurredAt = input.occurredAt ?? now;
  const details = JSON.stringify(input.details ?? {});
  const inserted = database.prepare(`
    INSERT OR IGNORE INTO growth_events (
      id, principal_id, event_type, subject, summary, details_json,
      evidence_kind, evidence_ref, evidence_locator, verification_status,
      verified_by, verified_at, actor_type, actor_id, occurred_at, recorded_at, origin
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'automatic')
  `).run(
    id, input.principalId, eventType, input.subject.slice(0, 200), input.summary.slice(0, 2000),
    details, input.evidenceKind, input.evidenceRef, input.evidenceLocator ?? null,
    verificationStatus, verifiedBy, now, actorType, actorId, occurredAt, now
  );
  const row = database.prepare(`
    SELECT id FROM growth_events
    WHERE principal_id = ? AND evidence_kind = ? AND evidence_ref = ?
      AND event_type = ? AND origin = 'automatic'
  `).get(input.principalId, input.evidenceKind, input.evidenceRef, eventType) as { id: string } | undefined;
  if (!row) throw new Error("GROWTH_AUTOMATIC_EVENT_WRITE_FAILED");
  if (inserted.changes === 1) {
    database.prepare(`
      INSERT INTO growth_event_audits (
        id, growth_event_id, principal_id, action, actor_type, actor_id, summary, recorded_at
      ) VALUES (?, ?, ?, 'created', ?, ?, ?, ?)
    `).run(
      randomUUID(), row.id, input.principalId, actorType, actorId,
      "Core 根据已持久化的执行记录自动采集经历；未保存原始对话、Prompt、工具参数或正文。",
      now
    );
  }
  return row.id;
}
