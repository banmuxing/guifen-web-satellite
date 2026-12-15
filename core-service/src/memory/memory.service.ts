import { MemoryRepository } from "./memory.repository.js";
import type {
  CorrectMemoryInput,
  CreateMemoryInput,
  MemoryAction,
  MemoryActor,
  MemoryAggregate,
  MemoryAuthorizationPort,
  MemoryDeleteResult,
  MemoryRecord,
  MemorySearchOptions,
  MemorySearchResult
} from "./memory.types.js";

/**
 * Application boundary for Memory operations.
 * Authentication is deliberately delegated to an injected trusted port.
 * This service does not treat request payloads or model output as identity.
 */
export class MemoryService {
  constructor(
    private readonly repository: MemoryRepository,
    private readonly authorization: MemoryAuthorizationPort
  ) {}

  private authorize(principalId: string, action: MemoryAction, requireUser = false): MemoryActor {
    const actor = this.authorization.authorize(principalId, action);
    if (!actor) throw new Error("MEMORY_AUTHORIZATION_DENIED");
    if (actor.principalId !== principalId) throw new Error("MEMORY_ACTOR_PRINCIPAL_MISMATCH");
    if (actor.actorType !== "user" && actor.actorType !== "system") {
      throw new Error("MEMORY_AUTHORIZATION_DENIED");
    }
    if (requireUser && actor.actorType !== "user") throw new Error("MEMORY_USER_ACTOR_REQUIRED");
    if (actor.actorType === "user" &&
        (typeof actor.actorId !== "string" || !actor.actorId.trim() || actor.actorId.length > 80)) {
      throw new Error("MEMORY_AUTHORIZATION_DENIED");
    }
    return actor;
  }

  propose(input: CreateMemoryInput): MemoryAggregate {
    if (input.sources.some(source => source.sourceKind === "user_remember_request")) {
      throw new Error("MEMORY_EXPLICIT_REMEMBER_REQUIRES_REMEMBER_ACTION");
    }
    const actor = this.authorize(input.principalId, "propose");
    return this.repository.createProposedMemory(input, actor);
  }

  remember(input: CreateMemoryInput): MemoryAggregate {
    const actor = this.authorize(input.principalId, "remember", true);
    return this.repository.createRememberedMemory(input, actor);
  }

  getMemory(principalId: string, memoryId: string): MemoryAggregate | null {
    this.authorize(principalId, "read");
    return this.repository.getMemory(principalId, memoryId);
  }

  listMemories(principalId: string, limit = 50): MemoryRecord[] {
    this.authorize(principalId, "read");
    return this.repository.listMemories(principalId, limit);
  }

  search(principalId: string, query: string, options: MemorySearchOptions = {}): MemorySearchResult[] {
    this.authorize(principalId, "search");
    return this.repository.searchMemories(principalId, query, options);
  }

  confirm(principalId: string, memoryId: string): MemoryAggregate {
    const actor = this.authorize(principalId, "confirm", true);
    return this.repository.confirmMemory(principalId, memoryId, actor);
  }

  correct(input: CorrectMemoryInput): MemoryAggregate {
    const actor = this.authorize(input.principalId, "correct", true);
    return this.repository.correctMemory(input, actor);
  }

  retract(principalId: string, memoryId: string): MemoryRecord {
    const actor = this.authorize(principalId, "retract", true);
    return this.repository.retractMemory(principalId, memoryId, actor);
  }

  delete(principalId: string, memoryId: string, reasonCode: string): MemoryDeleteResult {
    const actor = this.authorize(principalId, "delete", true);
    return this.repository.deleteMemory(principalId, memoryId, reasonCode, actor);
  }
}
