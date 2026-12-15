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
