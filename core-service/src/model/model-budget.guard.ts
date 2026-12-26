import type { CoreDatabase } from "../database.js";
import { ModelProviderError } from "./model.error.js";
import { estimateModelCosts, type ModelCostInput } from "./model-pricing.js";
import { isModelPricingCurrent } from "./model-capability-catalog.js";
import type { ModelBudgetRepository, ModelBudgetSettings } from "./model-budget.repository.js";

function utcDayStart(date: Date): string {
  return date.toISOString().slice(0, 10) + "T00:00:00.000Z";
}

function utcMonthStart(date: Date): string {
  return date.toISOString().slice(0, 7) + "-01T00:00:00.000Z";
}

function cnyToMicros(value: string): bigint {
  const [whole = "0", fraction = ""] = value.split(".");
  return BigInt(whole) * 1_000_000n + BigInt((fraction + "000000").slice(0, 6));
}

export interface ModelBudgetUsage {
  readonly dailyMaxCny: string;
  readonly monthlyMaxCny: string;
  readonly dailyUnpricedCalls: number;
  readonly monthlyUnpricedCalls: number;
  readonly dailyUnknownTokenCalls: number;
  readonly monthlyUnknownTokenCalls: number;
  readonly pendingInvocations: number;
  readonly dailyTruncated: boolean;
  readonly monthlyTruncated: boolean;
  readonly dailyPercent: number | null;
  readonly monthlyPercent: number | null;
  readonly dailyWarning: "none" | "half" | "high" | "limit";
  readonly monthlyWarning: "none" | "half" | "high" | "limit";
}

export class ModelBudgetGuard {
  constructor(
    private readonly database: CoreDatabase,
    private readonly budgets: ModelBudgetRepository,
    private readonly now: () => Date = () => new Date()
  ) {}

  private estimateSince(start: string, excludeRequestId?: string) {
    const rows = this.database.prepare(`
      SELECT created_at, provider, model, input_tokens, output_tokens,
        cache_hit_input_tokens, cache_miss_input_tokens
      FROM model_invocations
      WHERE created_at >= ?
        AND status IN ('completed', 'indeterminate')
        AND (provider = 'deepseek' OR provider IS NULL)
        AND (? IS NULL OR id <> ?)
      ORDER BY created_at DESC
      LIMIT 100001
    `).all(start, excludeRequestId ?? null, excludeRequestId ?? null) as ModelCostInput[];
    const truncated = rows.length > 100000;
    return { estimate: estimateModelCosts(rows.slice(0, 100000), this.now()), truncated };
  }

  getUsage(settings: ModelBudgetSettings = this.budgets.getSettings(), excludeRequestId?: string): ModelBudgetUsage {
    const now = this.now();
    const day = this.estimateSince(utcDayStart(now), excludeRequestId);
    const month = this.estimateSince(utcMonthStart(now), excludeRequestId);
    const pending = this.database.prepare(
      "SELECT COUNT(*) AS count FROM model_invocations WHERE status = 'pending' AND created_at >= ? AND (? IS NULL OR id <> ?)"
    ).get(utcMonthStart(now), excludeRequestId ?? null, excludeRequestId ?? null) as { count: number };
    const dailyMaxCny = day.estimate.total.maxCny;
    const monthlyMaxCny = month.estimate.total.maxCny;
    const percent = (cost: string, limit: number | null) => limit === null ? null
      : limit === 0 ? (cnyToMicros(cost) > 0n ? 100 : 0)
      : Number(cnyToMicros(cost) * 100n / BigInt(limit));
    const dailyPercent = percent(dailyMaxCny, settings.dailyLimitMicros);
    const monthlyPercent = percent(monthlyMaxCny, settings.monthlyLimitMicros);
    const warning = (percent: number | null): ModelBudgetUsage["dailyWarning"] => {
      if (percent === null || percent < 50) return "none";
      if (percent >= 100) return "limit";
      if (percent >= 80) return "high";
      return "half";
    };
    return {
      dailyMaxCny,
      monthlyMaxCny,
      dailyUnpricedCalls: day.estimate.total.unpricedCalls,
      monthlyUnpricedCalls: month.estimate.total.unpricedCalls,
      dailyUnknownTokenCalls: day.estimate.total.unknownTokenCalls,
      monthlyUnknownTokenCalls: month.estimate.total.unknownTokenCalls,
      pendingInvocations: pending.count,
      dailyTruncated: day.truncated,
      monthlyTruncated: month.truncated,
      dailyPercent: dailyPercent === null ? null : Math.round(dailyPercent * 10) / 10,
      monthlyPercent: monthlyPercent === null ? null : Math.round(monthlyPercent * 10) / 10,
      dailyWarning: warning(dailyPercent),
      monthlyWarning: warning(monthlyPercent)
    };
  }

  assertAllowed(modelId: string, requestId: string, providerId = "deepseek"): void {
    if (providerId === "ollama") return;
    const settings = this.budgets.getSettings();
    if (!settings.hardLimitEnabled) return;
    if (!isModelPricingCurrent("deepseek", modelId, this.now())) {
      throw new ModelProviderError("request_rejected", "Model budget protection cannot price the selected model");
    }
    const usage = this.getUsage(settings, requestId);
    if (usage.pendingInvocations > 0 || usage.dailyTruncated || usage.monthlyTruncated ||
        usage.dailyUnpricedCalls > 0 || usage.monthlyUnpricedCalls > 0 ||
        usage.dailyUnknownTokenCalls > 0 || usage.monthlyUnknownTokenCalls > 0) {
      throw new ModelProviderError("request_rejected", "Model budget protection blocked the request because current usage is not fully known");
    }
    if (settings.dailyLimitMicros !== null &&
        cnyToMicros(usage.dailyMaxCny) >= BigInt(settings.dailyLimitMicros)) {
      throw new ModelProviderError("request_rejected", "Daily model budget limit reached");
    }
    if (settings.monthlyLimitMicros !== null &&
        cnyToMicros(usage.monthlyMaxCny) >= BigInt(settings.monthlyLimitMicros)) {
      throw new ModelProviderError("request_rejected", "Monthly model budget limit reached");
    }
  }
}
