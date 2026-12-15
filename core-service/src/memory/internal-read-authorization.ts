import type { MemoryAction, MemoryActor, MemoryAuthorizationPort } from "./memory.types.js";

/**
 * Internal read-only capability for Cognition.
 * This is not user authentication and cannot authorize memory writes.
 */
export class CoreInternalMemoryReadAuthorization implements MemoryAuthorizationPort {
  authorize(principalId: string, action: MemoryAction): MemoryActor | null {
    if (action !== "read" && action !== "search") return null;
    return {
      principalId,
      actorType: "system",
      actorId: null
    };
  }
}
