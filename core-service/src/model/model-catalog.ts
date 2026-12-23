/**
 * Versioned, evidence-backed model catalog.
 *
 * Provider documentation describes model capabilities and published prices;
 * coreCapabilities describes the subset currently supported by Core adapters.
 * Routing must use coreCapabilities, never providerCapabilities alone.
 */
export const MODEL_CATALOG_VERSION = "2026-12-23.1";
export const MODEL_PRICE_CATALOG_VERSION = "2026-12-23.1";
export const MODEL_PRICE_MAX_AGE_DAYS = 30;

export type ModelCoreCapability = "text" | "reasoning" | "streaming" | "function_calling" | "native_web_search";
export type ModelProviderId = "deepseek" | "openai" | "gemini";

export interface ModelCatalogEntry {
  readonly providerId: ModelProviderId;
  readonly providerName: string;
  readonly modelId: string;
  readonly displayName: string;
  readonly upstreamVersion: string;
  readonly contextWindow: number;
  readonly maxOutputTokens: number;
  readonly capabilities: readonly string[];
  readonly providerCapabilities: readonly string[];
  readonly coreCapabilities: readonly ModelCoreCapability[];
  readonly status: "available";
  readonly pricingStatus: "verified";
  readonly pricingCurrency: "USD";
  readonly capabilitySources: readonly string[];
  readonly capabilityVerifiedAt: string;
}

export const MODEL_CATALOG: readonly ModelCatalogEntry[] = [
  {
    providerId: "deepseek",
    providerName: "DeepSeek",
    modelId: "deepseek-flash",
    displayName: "DeepSeek V4.1 Flash",
    upstreamVersion: "DeepSeek-V4.1-Flash-1214",
    contextWindow: 1_000_000,
    maxOutputTokens: 384_000,
    capabilities: ["chat", "reasoning", "streaming", "tool-calling", "native-web-search"],
    providerCapabilities: ["text", "reasoning", "streaming", "function_calling", "vision", "native_web_search"],
    coreCapabilities: ["text", "reasoning", "streaming", "function_calling", "native_web_search"],
    status: "available",
    pricingStatus: "verified",
    pricingCurrency: "USD",
    capabilitySources: [
      "https://api-docs.deepseek.com/quick_start/pricing/",
      "https://api-docs.deepseek.com/updates/"
    ],
    capabilityVerifiedAt: "2026-12-23"
  },
  {
    providerId: "deepseek",
    providerName: "DeepSeek",
    modelId: "deepseek-v4-pro",
    displayName: "DeepSeek V4 Pro",
    upstreamVersion: "DeepSeek-V4-Pro-0813",
    contextWindow: 1_000_000,
    maxOutputTokens: 384_000,
    capabilities: ["chat", "reasoning", "streaming", "tool-calling"],
    providerCapabilities: ["text", "reasoning", "streaming", "function_calling"],
    coreCapabilities: ["text", "reasoning", "streaming", "function_calling"],
    status: "available",
    pricingStatus: "verified",
    pricingCurrency: "USD",
    capabilitySources: ["https://api-docs.deepseek.com/quick_start/pricing/"],
    capabilityVerifiedAt: "2026-12-23"
  },
  {
    providerId: "openai",
    providerName: "OpenAI",
    modelId: "gpt-5.4-mini",
    displayName: "GPT-5.4 mini",
    upstreamVersion: "gpt-5.4-mini-2026-03-17",
    contextWindow: 400_000,
    maxOutputTokens: 128_000,
    capabilities: ["chat", "streaming", "tool-calling"],
    providerCapabilities: ["text", "reasoning", "streaming", "function_calling", "image_input", "native_web_search"],
    coreCapabilities: ["text", "streaming", "function_calling"],
    status: "available",
    pricingStatus: "verified",
    pricingCurrency: "USD",
    capabilitySources: ["https://developers.openai.com/api/docs/models/gpt-5.4-mini"],
    capabilityVerifiedAt: "2026-12-23"
  },
  {
    providerId: "gemini",
    providerName: "Google Gemini",
    modelId: "gemini-3.8-flash",
    displayName: "Gemini 3.8 Flash",
    upstreamVersion: "gemini-3.8-flash",
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
    capabilities: ["chat", "streaming", "tool-calling"],
    providerCapabilities: ["text", "reasoning", "streaming", "function_calling", "image_input", "audio_input", "video_input", "native_web_search"],
    coreCapabilities: ["text", "streaming", "function_calling"],
    status: "available",
    pricingStatus: "verified",
    pricingCurrency: "USD",
    capabilitySources: ["https://aistudio.google.com/docs/models/gemini-3.8-flash"],
    capabilityVerifiedAt: "2026-12-23"
  }
] as const;

export interface ModelPriceRecord {
  readonly priceVersion: string;
  readonly providerId: ModelProviderId;
  readonly modelId: string;
  readonly currency: "USD";
  readonly plan: "standard";
  readonly inputUsdPerMillion: string;
  readonly cachedInputUsdPerMillion: string | null;
  readonly outputUsdPerMillion: string;
  readonly validFrom: string | null;
  readonly validThrough: string | null;
  readonly observedAt: string;
  readonly source: string;
  readonly pricingNotes: string;
}

export const MODEL_PRICE_CATALOG: readonly ModelPriceRecord[] = [
  {
    priceVersion: "deepseek-standard-2026-12-23",
    providerId: "deepseek",
    modelId: "deepseek-flash",
    currency: "USD",
    plan: "standard",
    inputUsdPerMillion: "0.30",
    cachedInputUsdPerMillion: "0.006",
    outputUsdPerMillion: "1.20",
    validFrom: null,
    validThrough: null,
    observedAt: "2026-12-23",
    source: "https://api-docs.deepseek.com/quick_start/pricing/",
    pricingNotes: "Upper-bound rates use peak cache-miss input and peak output prices; off-peak and cache-hit rates are lower. Peak schedule is UTC and excludes Chinese public holidays."
  },
  {
    priceVersion: "deepseek-standard-2026-12-23",
    providerId: "deepseek",
    modelId: "deepseek-v4-pro",
    currency: "USD",
    plan: "standard",
    inputUsdPerMillion: "1.32",
    cachedInputUsdPerMillion: "0.044",
    outputUsdPerMillion: "3.96",
    validFrom: null,
    validThrough: null,
    observedAt: "2026-12-23",
    source: "https://api-docs.deepseek.com/quick_start/pricing/",
    pricingNotes: "Upper-bound rates use peak cache-miss input and peak output prices; off-peak and cache-hit rates are lower. Peak schedule is UTC and excludes Chinese public holidays."
  },
  {
    priceVersion: "openai-gpt-5.4-mini-standard-2026-12-23",
    providerId: "openai",
    modelId: "gpt-5.4-mini",
    currency: "USD",
    plan: "standard",
    inputUsdPerMillion: "0.75",
    cachedInputUsdPerMillion: "0.075",
    outputUsdPerMillion: "4.50",
    validFrom: null,
    validThrough: null,
    observedAt: "2026-12-23",
    source: "https://developers.openai.com/api/docs/models/gpt-5.4-mini",
    pricingNotes: "Standard token rates; excludes regional-processing uplift and tool-specific charges. Candidate upper bound does not assume cached input."
  },
  {
    priceVersion: "gemini-3.8-flash-standard-through-2026-12-31",
    providerId: "gemini",
    modelId: "gemini-3.8-flash",
    currency: "USD",
    plan: "standard",
    inputUsdPerMillion: "0.75",
    cachedInputUsdPerMillion: "0.075",
    outputUsdPerMillion: "3.75",
    validFrom: null,
    validThrough: "2026-12-31",
    observedAt: "2026-12-23",
    source: "https://aistudio.google.com/docs/models/gemini-3.8-flash",
    pricingNotes: "Paid-tier standard rates through 2026-12-31; output includes thinking tokens. Tool grounding and context-cache storage may add separate charges."
  },
  {
    priceVersion: "gemini-3.8-flash-standard-from-2027-01-01",
    providerId: "gemini",
    modelId: "gemini-3.8-flash",
    currency: "USD",
    plan: "standard",
    inputUsdPerMillion: "1.50",
    cachedInputUsdPerMillion: "0.15",
    outputUsdPerMillion: "7.50",
    validFrom: "2027-01-01",
    validThrough: null,
    observedAt: "2026-12-23",
    source: "https://aistudio.google.com/docs/models/gemini-3.8-flash",
    pricingNotes: "Published paid-tier rates starting 2027-01-01; output includes thinking tokens. Tool grounding and context-cache storage may add separate charges."
  }
] as const;

export interface ModelCandidateConstraints {
  readonly now: Date;
  readonly configuredProviderIds: readonly string[];
  readonly requiredCapabilities: readonly ModelCoreCapability[];
  readonly inputTokens: number;
  readonly maxOutputTokens: number;
  readonly budgetCurrency: string;
  /** Remaining budget in millionths of the requested currency. */
  readonly budgetRemainingMicros: number;
  readonly maxPriceAgeDays?: number;
}

export interface ModelCandidateResult {
  readonly providerId: string;
  readonly modelId: string;
  readonly eligible: boolean;
  readonly reasons: readonly string[];
  readonly currency: "USD";
  readonly priceVersion: string | null;
  readonly estimatedMaxCostMicros: number | null;
}

function validTokenCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function priceForDate(model: ModelCatalogEntry, now: Date): ModelPriceRecord | undefined {
  const date = now.toISOString().slice(0, 10);
  return MODEL_PRICE_CATALOG.find(price =>
    price.providerId === model.providerId &&
    price.modelId === model.modelId &&
    (price.validFrom === null || date >= price.validFrom) &&
    (price.validThrough === null || date <= price.validThrough)
  );
}

function decimalToMicros(value: string): bigint {
  const [whole = "0", fraction = ""] = value.split(".");
  return BigInt(whole) * 1_000_000n + BigInt((fraction + "000000").slice(0, 6));
}

function estimateMaximumCostMicros(price: ModelPriceRecord, inputTokens: number, outputTokens: number): number {
  // Do not assume cache hits. DeepSeek's input rate is the peak cache-miss price.
  const input = BigInt(inputTokens) * decimalToMicros(price.inputUsdPerMillion);
  const output = BigInt(outputTokens) * decimalToMicros(price.outputUsdPerMillion);
  const total = (input + output + 999_999n) / 1_000_000n;
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) return Number.MAX_SAFE_INTEGER;
  return Number(total);
}

function priceAgeDays(observedAt: string, now: Date): number {
  const observed = Date.parse(observedAt + "T00:00:00.000Z");
  const current = Date.parse(now.toISOString().slice(0, 10) + "T00:00:00.000Z");
  return Math.floor((current - observed) / 86_400_000);
}

/**
 * Conservative candidate filter for admin previews and future routing policy.
 * This function does not dispatch requests, enable auto-routing, or modify settings.
 */
export function evaluateModelCandidates(input: ModelCandidateConstraints): ModelCandidateResult[] {
  const validInput = validTokenCount(input.inputTokens);
  const validOutput = validTokenCount(input.maxOutputTokens);
  const validBudget = Number.isSafeInteger(input.budgetRemainingMicros) && input.budgetRemainingMicros >= 0;
  const maxAge = input.maxPriceAgeDays ?? MODEL_PRICE_MAX_AGE_DAYS;

  return MODEL_CATALOG.map(model => {
    const reasons: string[] = [];
    if (!input.configuredProviderIds.includes(model.providerId)) reasons.push("provider_credential_not_configured");
    if (!validInput) reasons.push("input_token_count_invalid");
    else if (input.inputTokens > model.contextWindow) reasons.push("context_window_exceeded");
    if (!validOutput || input.maxOutputTokens < 1) reasons.push("output_token_budget_invalid");
    else if (input.maxOutputTokens > model.maxOutputTokens) reasons.push("model_output_limit_exceeded");
    for (const capability of input.requiredCapabilities) {
      if (!model.coreCapabilities.includes(capability)) reasons.push("core_capability_unavailable:" + capability);
    }
    if (input.budgetCurrency !== "USD") reasons.push("budget_currency_mismatch");
    if (!validBudget) reasons.push("budget_remaining_invalid");

    const price = priceForDate(model, input.now);
    if (!price) {
      reasons.push("price_not_valid_for_requested_date");
    } else {
      const age = priceAgeDays(price.observedAt, input.now);
      if (age < 0 || age > maxAge) reasons.push("price_verification_stale");
    }

    const estimatedMaxCostMicros = price && validInput && validOutput
      ? estimateMaximumCostMicros(price, input.inputTokens, input.maxOutputTokens)
      : null;
    if (estimatedMaxCostMicros !== null && validBudget && input.budgetCurrency === "USD" &&
        estimatedMaxCostMicros > input.budgetRemainingMicros) {
      reasons.push("remaining_budget_exceeded");
    }

    return {
      providerId: model.providerId,
      modelId: model.modelId,
      eligible: reasons.length === 0,
      reasons,
      currency: "USD" as const,
      priceVersion: price?.priceVersion ?? null,
      estimatedMaxCostMicros
    };
  });
}
