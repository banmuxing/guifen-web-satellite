import type { FastifyInstance } from "fastify";
import type { CoreDatabase } from "../database.js";
import { estimateModelCosts, type ModelCostInput } from "../model/model-pricing.js";

const STATUSES = ["pending", "completed", "failed", "indeterminate"] as const;

function validDate(value: string): boolean {
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function nextDay(value: string): string {
  return new Date(Date.parse(value + "T00:00:00.000Z") + 86_400_000).toISOString();
}

export function registerAdminModelInvocationRoutes(
  app: FastifyInstance,
  options: { database: CoreDatabase }
): void {
  const { database } = options;

  app.get<{
    Querystring: {
      from?: string; to?: string; provider?: string; model?: string; status?: string;
      limit?: string; offset?: string;
    };
  }>("/admin/api/model/invocations", async (request, reply) => {
    const { from, to, provider, model, status } = request.query;
    const limit = request.query.limit === undefined ? 20 : Number(request.query.limit);
    const offset = request.query.offset === undefined ? 0 : Number(request.query.offset);
    if (from && !validDate(from)) return reply.code(400).send({ error: "MODEL_INVOCATIONS_FROM_INVALID" });
    if (to && !validDate(to)) return reply.code(400).send({ error: "MODEL_INVOCATIONS_TO_INVALID" });
    if (from && to && from > to) return reply.code(400).send({ error: "MODEL_INVOCATIONS_RANGE_INVALID" });
    if (provider !== undefined && (!provider.trim() || provider.length > 64)) {
      return reply.code(400).send({ error: "MODEL_INVOCATIONS_PROVIDER_INVALID" });
    }
    if (model !== undefined && (!model.trim() || model.length > 128)) {
      return reply.code(400).send({ error: "MODEL_INVOCATIONS_MODEL_INVALID" });
    }
    if (status !== undefined && !STATUSES.includes(status as typeof STATUSES[number])) {
      return reply.code(400).send({ error: "MODEL_INVOCATIONS_STATUS_INVALID" });
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
        !Number.isSafeInteger(offset) || offset < 0 || offset > 10_000) {
      return reply.code(400).send({ error: "MODEL_INVOCATIONS_PAGINATION_INVALID" });
    }

    const clauses: string[] = [];
    const values: Array<string | number> = [];
    if (from) { clauses.push("created_at >= ?"); values.push(from + "T00:00:00.000Z"); }
    if (to) { clauses.push("created_at < ?"); values.push(nextDay(to)); }
    if (provider) { clauses.push("provider = ?"); values.push(provider); }
    if (model) { clauses.push("model = ?"); values.push(model); }
    if (status) { clauses.push("status = ?"); values.push(status); }
    const where = clauses.length ? " WHERE " + clauses.join(" AND ") : "";

    try {
      const total = database.prepare("SELECT COUNT(*) AS count FROM model_invocations" + where)
        .get(...values) as { count: number };
      const rows = database.prepare(`
        SELECT created_at, status, provider, model,
          input_tokens, output_tokens, total_tokens,
          cache_hit_input_tokens, cache_miss_input_tokens, reasoning_tokens,
          duration_ms, error_kind, error_code
        FROM model_invocations${where}
        ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?
      `).all(...values, limit, offset) as Array<ModelCostInput & {
        status: string; total_tokens: number | null; reasoning_tokens: number | null;
        duration_ms: number | null; error_kind: string | null; error_code: string | null;
      }>;

      const invocations = rows.map(row => {
        const cost = estimateModelCosts([row]).total;
        return {
          createdAt: row.created_at,
          status: row.status,
          provider: row.provider ?? "unknown",
          model: row.model ?? "unknown",
          inputTokens: row.input_tokens,
          outputTokens: row.output_tokens,
          totalTokens: row.total_tokens,
          cacheHitInputTokens: row.cache_hit_input_tokens,
          cacheMissInputTokens: row.cache_miss_input_tokens,
          reasoningTokens: row.reasoning_tokens,
          durationMs: row.duration_ms,
          errorKind: row.error_kind,
          errorCode: row.error_code,
          estimatedCost: cost.pricedCalls > 0
            ? { minCny: cost.minCny, maxCny: cost.maxCny, incomplete: cost.incompleteCalls > 0 }
            : null
        };
      });

      return {
        total: total.count,
        limit,
        offset,
        hasPrevious: offset > 0,
        hasNext: offset + invocations.length < total.count,
        invocations,
        dataPolicy: "仅返回调用元数据、Token、耗时、标准化错误码和本地费用估算；不返回 invocation/request ID、提示词、回复正文、provider response ID、密钥或原始供应商响应。"
      };
    } catch {
      return reply.code(503).send({ error: "MODEL_INVOCATIONS_UNAVAILABLE" });
    }
  });
}
