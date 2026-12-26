export type ModelCapability = "chat" | "reasoning" | "streaming" | "tool-calling" | "vision";
export interface ModelPriceRates {
  readonly cacheHitIdle: number; readonly cacheHitPeak: number;
  readonly cacheMissIdle: number; readonly cacheMissPeak: number;
  readonly outputIdle: number; readonly outputPeak: number;
}
interface Evidence { readonly status: "verified" | "unverified"; readonly sourceUrl: string | null; readonly verifiedAt: string | null; readonly validUntil: string | null; }
interface PricingEvidence extends Evidence { readonly currency: "CNY" | null; readonly planId: string | null; readonly ratesMicroPerMillion: ModelPriceRates | null; }
export interface ModelCatalogEntry {
  readonly providerId: "deepseek" | "openai" | "gemini" | "ollama"; readonly providerName: string;
  readonly modelId: string; readonly displayName: string;
  readonly contextWindow: number | null; readonly maxOutputTokens: number | null;
  readonly capabilities: readonly ModelCapability[]; readonly status: "available" | "deprecated" | "unavailable";
  readonly capabilityEvidence: Evidence; readonly pricingEvidence: PricingEvidence;
  readonly pricingStatus: "verified" | "not_configured";
}
export const MODEL_CATALOG_VERSION = "p5.2-2026-12-26.1";
export const MODEL_CATALOG_VERIFIED_AT = "2026-12-23T00:00:00.000Z";
export const DEEPSEEK_MODEL_EVIDENCE_URL = "https://api-docs.deepseek.com/zh-cn/quick_start/pricing/";
export const DEEPSEEK_PRICE_VERIFIED_AT = "2026-12-23";
export const DEEPSEEK_PRICE_SOURCE = DEEPSEEK_MODEL_EVIDENCE_URL;
export const DEEPSEEK_EVIDENCE_VALID_UNTIL = "2026-12-30T00:00:00.000Z";
export const MODEL_PRICE_RATES_MICRO_CNY_PER_MILLION: Readonly<Record<string, ModelPriceRates>> = {
  "deepseek-flash": { cacheHitIdle: 20_000, cacheHitPeak: 40_000, cacheMissIdle: 1_000_000, cacheMissPeak: 2_000_000, outputIdle: 4_000_000, outputPeak: 8_000_000 },
  "deepseek-v4-pro": { cacheHitIdle: 150_000, cacheHitPeak: 300_000, cacheMissIdle: 4_500_000, cacheMissPeak: 9_000_000, outputIdle: 13_500_000, outputPeak: 27_000_000 }
};
const deepseekEvidence: Evidence = { status: "verified", sourceUrl: DEEPSEEK_MODEL_EVIDENCE_URL, verifiedAt: MODEL_CATALOG_VERIFIED_AT, validUntil: DEEPSEEK_EVIDENCE_VALID_UNTIL };
function deepseekPricing(modelId: string): PricingEvidence {
  return { status: "verified", sourceUrl: DEEPSEEK_MODEL_EVIDENCE_URL, verifiedAt: MODEL_CATALOG_VERIFIED_AT, validUntil: DEEPSEEK_EVIDENCE_VALID_UNTIL, currency: "CNY", planId: "deepseek-public-standard-cny-2026-12-23", ratesMicroPerMillion: MODEL_PRICE_RATES_MICRO_CNY_PER_MILLION[modelId] ?? null };
}
const unknownEvidence: Evidence = { status: "unverified", sourceUrl: null, verifiedAt: null, validUntil: null };
const unknownPricing: PricingEvidence = { ...unknownEvidence, currency: null, planId: null, ratesMicroPerMillion: null };
/** Reviewed snapshot only. Unverified providers remain explicitly selectable but never auto-routed. */
export const MODEL_CATALOG: readonly ModelCatalogEntry[] = [
  { providerId: "deepseek", providerName: "DeepSeek", modelId: "deepseek-flash", displayName: "DeepSeek V4.1 Flash", contextWindow: 1_000_000, maxOutputTokens: 384_000, capabilities: ["chat", "reasoning", "streaming", "tool-calling", "vision"], status: "available", capabilityEvidence: deepseekEvidence, pricingEvidence: deepseekPricing("deepseek-flash"), pricingStatus: "verified" },
  { providerId: "deepseek", providerName: "DeepSeek", modelId: "deepseek-v4-pro", displayName: "DeepSeek V4 Pro", contextWindow: 1_000_000, maxOutputTokens: 384_000, capabilities: ["chat", "reasoning", "streaming", "tool-calling"], status: "available", capabilityEvidence: deepseekEvidence, pricingEvidence: deepseekPricing("deepseek-v4-pro"), pricingStatus: "verified" },
  { providerId: "openai", providerName: "OpenAI", modelId: "gpt-5.4-mini", displayName: "GPT-5.4 mini", contextWindow: null, maxOutputTokens: null, capabilities: [], status: "available", capabilityEvidence: unknownEvidence, pricingEvidence: unknownPricing, pricingStatus: "not_configured" },
  { providerId: "gemini", providerName: "Google Gemini", modelId: "gemini-3.8-flash", displayName: "Gemini 3.8 Flash", contextWindow: null, maxOutputTokens: null, capabilities: [], status: "available", capabilityEvidence: unknownEvidence, pricingEvidence: unknownPricing, pricingStatus: "not_configured" },
  { providerId: "ollama", providerName: "Ollama (LAN)", modelId: "qwen3.5:9b-q4_K_M", displayName: "Qwen3.5 9B Q4_K_M (Local)", contextWindow: 4_096, maxOutputTokens: null, capabilities: ["chat", "streaming", "tool-calling"], status: "available", capabilityEvidence: unknownEvidence, pricingEvidence: unknownPricing, pricingStatus: "not_configured" }
] as const;
export interface ModelCandidateConstraints {
  readonly providerId?: string; readonly requiredCapabilities?: readonly ModelCapability[];
  readonly minimumContextWindow?: number; readonly maximumInputCostMicrosCny?: number;
  readonly maximumOutputCostMicrosCny?: number; readonly now?: Date;
}
function evidenceIsCurrent(evidence: Evidence, now: Date): boolean {
  if (evidence.status !== "verified" || !evidence.verifiedAt || !evidence.validUntil) return false;
  const verifiedAt = Date.parse(evidence.verifiedAt), validUntil = Date.parse(evidence.validUntil);
  return Number.isFinite(verifiedAt) && Number.isFinite(validUntil) && verifiedAt <= now.getTime() && now.getTime() < validUntil;
}
export function isModelPricingCurrent(providerId: string, modelId: string, now: Date = new Date()): boolean {
  const model = MODEL_CATALOG.find(entry => entry.providerId === providerId && entry.modelId === modelId);
  return model !== undefined && model.pricingEvidence.ratesMicroPerMillion !== null && evidenceIsCurrent(model.pricingEvidence, now);
}

/** Deterministic fail-closed filtering: only current, priced, source-backed and capable models survive. */
export function selectModelCandidates(constraints: ModelCandidateConstraints = {}): readonly ModelCatalogEntry[] {
  const now = constraints.now ?? new Date(), required = constraints.requiredCapabilities ?? [];
  return MODEL_CATALOG.filter(model => {
    if (model.status !== "available" || (constraints.providerId && model.providerId !== constraints.providerId)) return false;
    if (!evidenceIsCurrent(model.capabilityEvidence, now) || !evidenceIsCurrent(model.pricingEvidence, now)) return false;
    if (model.pricingEvidence.currency !== "CNY" || !model.pricingEvidence.ratesMicroPerMillion) return false;
    if (model.contextWindow === null || model.maxOutputTokens === null) return false;
    if (constraints.minimumContextWindow !== undefined && model.contextWindow < constraints.minimumContextWindow) return false;
    if (!required.every(capability => model.capabilities.includes(capability))) return false;
    const rates = model.pricingEvidence.ratesMicroPerMillion;
    if (constraints.maximumInputCostMicrosCny !== undefined && rates.cacheMissPeak > constraints.maximumInputCostMicrosCny) return false;
    if (constraints.maximumOutputCostMicrosCny !== undefined && rates.outputPeak > constraints.maximumOutputCostMicrosCny) return false;
    return true;
  }).sort((a, b) => {
    const aRates = a.pricingEvidence.ratesMicroPerMillion!, bRates = b.pricingEvidence.ratesMicroPerMillion!;
    return (aRates.cacheMissPeak + aRates.outputPeak) - (bRates.cacheMissPeak + bRates.outputPeak) || a.modelId.localeCompare(b.modelId);
  });
}
