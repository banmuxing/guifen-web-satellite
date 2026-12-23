import type { MemoryAction, MemoryActor, MemoryAuthorizationPort } from "./memory.types.js";

/** Internal reflection can propose and inspect, but cannot confirm or mutate existing memory. */
export class CoreInternalMemoryReflectionAuthorization implements MemoryAuthorizationPort {
  authorize(principalId: string, action: MemoryAction): MemoryActor | null {
    if (action !== "propose" && action !== "read" && action !== "search") return null;
    return { principalId, actorType: "system", actorId: "core-memory-reflection" };
  }
}
