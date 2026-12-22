export interface MemoryRecallPlan {
  readonly queries: readonly string[];
  readonly priorityMemoryTypes: readonly ("project" | "commitment")[];
  readonly continuityIntent: boolean;
}

const CONTINUITY_INTENT = /(?:继续|接着|上次|之前|我们(?:的)?项目|项目(?:进度|状态|计划|决定)|做到哪|进展|待办|阻塞|遗留|已经决定|之前讨论|历史决定)/u;

/**
 * Build a bounded, deterministic recall plan. This is deliberately lexical:
 * it never invents facts or asks a model to rewrite the user's query.
 */
export function buildMemoryRecallPlan(rawQuery: string): MemoryRecallPlan {
  if (typeof rawQuery !== "string") throw new Error("MEMORY_INVALID_SEARCH_QUERY");
  const normalized = rawQuery.trim();
  const points = Array.from(normalized);
  if (points.length > 32_000) throw new Error("MEMORY_INVALID_SEARCH_QUERY");

  const continuityIntent = CONTINUITY_INTENT.test(normalized);
  const candidates = points.length <= 200
    ? [normalized, ...normalized.split(/[。！？!?；;\n]+/u).map(part => part.trim())]
    : Array.from({ length: Math.min(8, Math.ceil(points.length / 180)) }, (_, index) =>
        points.slice(index * 180, index * 180 + 200).join("").trim()
      );
  const queries: string[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const value = candidate.slice(0, 200).trim();
    if (Array.from(value).length < 2 || seen.has(value)) continue;
    seen.add(value);
    queries.push(value);
    if (queries.length >= 8) break;
  }

  return {
    queries,
    priorityMemoryTypes: continuityIntent ? ["project", "commitment"] : [],
    continuityIntent
  };
}
