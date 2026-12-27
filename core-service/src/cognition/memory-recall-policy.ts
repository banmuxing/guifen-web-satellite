export interface MemoryRecallPlan {
  readonly queries: readonly string[];
  readonly priorityMemoryTypes: readonly ("project" | "commitment" | "preference")[];
  readonly continuityIntent: boolean;
}

const CONTINUITY_INTENT = /(?:继续|接着|上次|之前|我们(?:的)?项目|项目(?:进度|状态|计划|决定)|做到哪|进展|待办|阻塞|遗留|已经决定|之前讨论|历史决定)/u;
const PREFERENCE_INTENT = /(?:我(?:平时的)?(?:偏好|习惯)|偏好是什么|我喜欢什么|我更喜欢什么|我有什么习惯|我希望你(?:以后|今后|始终)|我不喜欢什么)/u;
const STRUCTURED_REFERENCE_INTENT = /(?:#\s*\d{2,}|\b(?:pr|commit|issue|sha|tag|version|release)\b|版本|提交|编号)/iu;
const LONG_HASH_REFERENCE = /\b[a-f0-9]{7,}\b/iu;

function identifierCandidates(value: string): string[] {
  const matches = value.match(/(?:#\s*)?\d{2,}|[A-Za-z][A-Za-z0-9._/-]{2,}/gu) ?? [];
  const candidates: string[] = [];
  for (const match of matches) {
    candidates.push(match);
    if (match.startsWith("#")) candidates.push(match.replace(/^#\s*/u, ""));
  }
  return [...new Set(candidates)];
}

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
  const preferenceIntent = PREFERENCE_INTENT.test(normalized);
  const phraseCandidates = points.length <= 200
    ? [normalized, ...normalized.split(/[。！？!?；;\n]+/u).map(part => part.trim())]
    : Array.from({ length: Math.min(8, Math.ceil(points.length / 180)) }, (_, index) =>
        points.slice(index * 180, index * 180 + 200).join("").trim()
      );
  const structuredIdentifiers = STRUCTURED_REFERENCE_INTENT.test(normalized) || LONG_HASH_REFERENCE.test(normalized)
    ? identifierCandidates(normalized)
    : [];
  const candidates = [
    phraseCandidates[0] ?? normalized,
    ...structuredIdentifiers,
    ...phraseCandidates.slice(1)
  ];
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
    priorityMemoryTypes: [
      ...(continuityIntent ? ["project" as const, "commitment" as const] : []),
      ...(preferenceIntent ? ["preference" as const] : [])
    ],
    continuityIntent
  };
}
