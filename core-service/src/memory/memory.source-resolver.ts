import type { CoreDatabase } from "../database.js";
import type { MemorySourceInput, MemorySourceValidationState } from "./memory.types.js";

export class MemorySourceResolver {
  constructor(private readonly database: CoreDatabase) {}

  resolve(principalId: string, source: MemorySourceInput): MemorySourceValidationState {
    const suppression = this.database.prepare(`
      SELECT id FROM memory_deletion_tombstones
      WHERE principal_id = ? AND source_type = ? AND source_ref = ?
        AND (source_locator IS NULL OR source_locator IS ?)
        AND released_at IS NULL
      LIMIT 1
    `).get(
      principalId,
      source.sourceType,
      source.sourceRef,
      source.sourceLocator ?? null
    );

    if (suppression) {
      throw new Error("MEMORY_SOURCE_SUPPRESSED");
    }

    if (source.sourceKind === "agent_experience" || source.sourceKind === "agent_preference" || source.sourceKind === "agent_viewpoint") {
      if (source.sourceType !== "core_event") throw new Error("MEMORY_AGENT_SOURCE_TYPE_INVALID");
      const event = this.database.prepare(
        "SELECT event_type, verification_status FROM growth_events WHERE id = ? AND principal_id = ?"
      ).get(source.sourceRef, principalId) as { event_type: string; verification_status: string } | undefined;
      if (!event) throw new Error("MEMORY_AGENT_SOURCE_NOT_FOUND_OR_NOT_OWNED");
      const compatible = source.sourceKind === "agent_experience"
        ? ["experience_recorded", "interest_explored", "activity_completed"].includes(event.event_type)
        : source.sourceKind === "agent_preference"
          ? ["preference_formed", "preference_changed"].includes(event.event_type)
          : event.event_type === "viewpoint_changed";
      if (!compatible) throw new Error("MEMORY_AGENT_SOURCE_SEMANTICS_MISMATCH");
      return event.verification_status === "user_confirmed" || event.verification_status === "system_verified"
        ? "verified"
        : "unverified";
    }

    if (source.sourceKind.startsWith("agent_")) {
      throw new Error("MEMORY_AGENT_SOURCE_TYPE_INVALID");
    }

    if (source.sourceType !== "dialogue_message") {
      return "unverified";
    }

    const message = this.database.prepare(`
      SELECT m.id, m.role
      FROM dialogue_messages m
      INNER JOIN conversations c ON c.id = m.conversation_id
      WHERE m.id = ? AND c.principal_id = ? AND m.role = 'user'
      LIMIT 1
    `).get(source.sourceRef, principalId) as { id: string } | undefined;

    if (!message) {
      throw new Error("MEMORY_SOURCE_NOT_FOUND_OR_NOT_OWNED");
    }

    return "verified";
  }
}
