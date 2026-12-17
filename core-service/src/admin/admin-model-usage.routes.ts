import type { FastifyInstance } from "fastify";
import type { CoreDatabase } from "../database.js";
import { estimateModelCosts, type ModelCostInput } from "../model/model-pricing.js";

const STATUSES = ["pending", "completed", "failed", "indeterminate"] as const;

function validDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function nextUtcDay(value: string): string {
  return new Date(Date.parse(value + "T00:00:00.000Z") + 86_400_000).toISOString();
}

export function registerAdminModelUsageRoutes(
  app: FastifyInstance,
  options: { database: CoreDatabase }
): void {
  const { database } = options;

  app.get<{
    Querystring: {
      from?: string; to?: string; principalId?: string;
      provider?: string; model?: string; status?: string;
    };
  }>("/admin/api/model/usage", async (request, reply) => {
    const { from, to, principalId, provider, model, status } = request.query;
    if (from && !validDateOnly(from)) return reply.code(400).send({ error: "MODEL_USAGE_FROM_DATE_INVALID" });
    if (to && !validDateOnly(to)) return reply.code(400).send({ error: "MODEL_USAGE_TO_DATE_INVALID" });
    if (from && to && from > to) return reply.code(400).send({ error: "MODEL_USAGE_DATE_RANGE_INVALID" });
    if (principalId !== undefined && (!principalId.trim() || principalId.length > 128)) {
      return reply.code(400).send({ error: "MODEL_USAGE_PRINCIPAL_INVALID" });
    }
    if (provider !== undefined && (!provider.trim() || provider.length > 64)) {
      return reply.code(400).send({ error: "MODEL_USAGE_PROVIDER_INVALID" });
    }
    if (model !== undefined && (!model.trim() || model.length > 128)) {
      return reply.code(400).send({ error: "MODEL_USAGE_MODEL_INVALID" });
    }
    if (status !== undefined && !STATUSES.includes(status as typeof STATUSES[number])) {
      return reply.code(400).send({ error: "MODEL_USAGE_STATUS_INVALID" });
    }

    const clauses: string[] = [];
    const values: Array<string> = [];
    if (principalId) { clauses.push("principal_id = ?"); values.push(principalId); }
    if (from) { clauses.push("created_at >= ?"); values.push(from + "T00:00:00.000Z"); }
    if (to) { clauses.push("created_at < ?"); values.push(nextUtcDay(to)); }
    if (provider) { clauses.push("provider = ?"); values.push(provider); }
    if (model) { clauses.push("model = ?"); values.push(model); }
    if (status) { clauses.push("status = ?"); values.push(status); }
    const where = clauses.length ? " WHERE " + clauses.join(" AND ") : "";

    try {
      const summary = database.prepare(`
        SELECT
          COUNT(*) AS invocationCount,
          SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completedCount,
          SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failedCount,
          SUM(CASE WHEN status = 'indeterminate' THEN 1 ELSE 0 END) AS indeterminateCount,
          SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pendingCount,
          SUM(input_tokens) AS inputTotal, COUNT(input_tokens) AS inputKnown,
          SUM(output_tokens) AS outputTotal, COUNT(output_tokens) AS outputKnown,
          SUM(total_tokens) AS totalTotal, COUNT(total_tokens) AS totalKnown,
          SUM(cache_hit_input_tokens) AS cacheHitTotal, COUNT(cache_hit_input_tokens) AS cacheHitKnown,
          SUM(cache_miss_input_tokens) AS cacheMissTotal, COUNT(cache_miss_input_tokens) AS cacheMissKnown,
          SUM(reasoning_tokens) AS reasoningTotal, COUNT(reasoning_tokens) AS reasoningKnown,
          SUM(duration_ms) AS durationTotal, COUNT(duration_ms) AS durationKnown
        FROM model_invocations${where}
      `).get(...values) as {
        invocationCount: number; completedCount: number | null; failedCount: number | null;
        indeterminateCount: number | null; pendingCount: number | null;
        inputTotal: number | null; inputKnown: number; outputTotal: number | null; outputKnown: number;
        totalTotal: number | null; totalKnown: number; cacheHitTotal: number | null; cacheHitKnown: number;
        cacheMissTotal: number | null; cacheMissKnown: number; reasoningTotal: number | null; reasoningKnown: number;
        durationTotal: number | null; durationKnown: number;
      };

      const statusRows = database.prepare(
        "SELECT status, COUNT(*) AS count FROM model_invocations" + where + " GROUP BY status ORDER BY status"
      ).all(...values) as Array<{ status: string; count: number }>;
      const costRows = database.prepare(`
        SELECT created_at, provider, model, input_tokens, output_tokens,
          cache_hit_input_tokens, cache_miss_input_tokens
        FROM model_invocations${where}
        ORDER BY created_at DESC, id DESC LIMIT 100001
      `).all(...values) as ModelCostInput[];
      const costEstimateTruncated = costRows.length > 100000;
      const costEstimate = estimateModelCosts(costRows.slice(0, 100000));
      const dailyRows = database.prepare(`
        SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS invocationCount,
          SUM(input_tokens) AS inputTokens, COUNT(input_tokens) AS inputKnown,
          SUM(output_tokens) AS outputTokens, COUNT(output_tokens) AS outputKnown,
          SUM(total_tokens) AS totalTokens, COUNT(total_tokens) AS totalKnown
        FROM model_invocations${where}
        GROUP BY substr(created_at, 1, 10)
        ORDER BY day DESC LIMIT 91
      `).all(...values) as Array<Record<string, string | number | null>>;
      const breakdownRows = database.prepare(`
        SELECT COALESCE(provider, 'unknown') AS provider, COALESCE(model, 'unknown') AS model,
          COUNT(*) AS invocationCount,
          SUM(input_tokens) AS inputTokens, COUNT(input_tokens) AS inputKnown,
          SUM(output_tokens) AS outputTokens, COUNT(output_tokens) AS outputKnown,
          SUM(total_tokens) AS totalTokens, COUNT(total_tokens) AS totalKnown
        FROM model_invocations${where}
        GROUP BY provider, model
        ORDER BY invocationCount DESC, provider, model LIMIT 51
      `).all(...values) as Array<Record<string, string | number | null>>;

      const usage = (total: number | null, known: number, field: string) => ({
        knownTotal: total, knownRecords: known,
        unknownRecords: Math.max(0, summary.invocationCount - known),
        meaning: field
      });
      return {
        filters: { from: from ?? null, to: to ?? null, principalId: principalId ?? null, provider: provider ?? null, model: model ?? null, status: status ?? null },
        summary: {
          invocationCount: summary.invocationCount,
          status: {
            completed: summary.completedCount ?? 0, failed: summary.failedCount ?? 0,
            indeterminate: summary.indeterminateCount ?? 0, pending: summary.pendingCount ?? 0
          },
          inputTokens: usage(summary.inputTotal, summary.inputKnown, "输入 Token 总量；缓存命中/未命中是其细分，不可重复相加。"),
          outputTokens: usage(summary.outputTotal, summary.outputKnown, "输出 Token 总量。"),
          totalTokens: usage(summary.totalTotal, summary.totalKnown, "供应商报告的总 Token。"),
          cacheHitInputTokens: usage(summary.cacheHitTotal, summary.cacheHitKnown, "输入 Token 的缓存命中细分。"),
          cacheMissInputTokens: usage(summary.cacheMissTotal, summary.cacheMissKnown, "输入 Token 的缓存未命中细分。"),
          reasoningTokens: usage(summary.reasoningTotal, summary.reasoningKnown, "供应商报告的推理 Token。"),
          durationMs: usage(summary.durationTotal, summary.durationKnown, "模型调用耗时毫秒合计。")
        },
        byStatus: statusRows,
        daily: dailyRows.slice(0, 90).reverse(),
        dailyTruncated: dailyRows.length > 90,
        byProviderModel: breakdownRows.slice(0, 50),
        breakdownTruncated: breakdownRows.length > 50,
        costEstimate,
        costEstimateTruncated,
        providerReportedSpendAvailable: false,
        spendDataPolicy: "DeepSeek 官方余额接口不提供周期消费/逐笔账单；此处仅按调用账本与当前公开价格估算，不能冒充供应商实际账单。",
        dataPolicy: "仅汇总 model_invocations 中已持久化的字段。NULL 表示未知，不按 0 处理；输入 Token 与缓存命中/未命中细分不重复相加。不返回提示词、回复正文、请求 ID、凭据或供应商响应内容。"
      };
    } catch {
      return reply.code(503).send({ error: "MODEL_USAGE_UNAVAILABLE" });
    }
  });
}
