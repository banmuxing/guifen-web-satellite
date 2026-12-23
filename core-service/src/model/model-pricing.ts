import { DEEPSEEK_PRICE_SOURCE, DEEPSEEK_PRICE_VERIFIED_AT, MODEL_PRICE_RATES_MICRO_CNY_PER_MILLION, isModelPricingCurrent } from "./model-capability-catalog.js";
export { DEEPSEEK_PRICE_SOURCE, DEEPSEEK_PRICE_VERIFIED_AT };
interface ModelPrice { readonly cacheHitIdle: number; readonly cacheHitPeak: number; readonly cacheMissIdle: number; readonly cacheMissPeak: number; readonly outputIdle: number; readonly outputPeak: number; }
const PRICE_MICRO_CNY_PER_MILLION: Readonly<Record<string, ModelPrice>> = MODEL_PRICE_RATES_MICRO_CNY_PER_MILLION;
export interface ModelCostInput { readonly created_at: string; readonly provider: string | null; readonly model: string | null; readonly input_tokens: number | null; readonly output_tokens: number | null; readonly cache_hit_input_tokens: number | null; readonly cache_miss_input_tokens: number | null; }
interface CostAccumulator { min: bigint; max: bigint; pricedCalls: number; incompleteCalls: number; unpricedCalls: number; unknownTokenCalls: number; peakWindowUncertainCalls: number; }
function emptyAccumulator(): CostAccumulator { return { min: 0n, max: 0n, pricedCalls: 0, incompleteCalls: 0, unpricedCalls: 0, unknownTokenCalls: 0, peakWindowUncertainCalls: 0 }; }
function tokenCount(value: number | null): bigint | null { if (value === null || !Number.isSafeInteger(value) || value < 0) return null; return BigInt(value); }
const BEIJING_TIME_FORMATTER = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", weekday: "short", hour: "2-digit", hourCycle: "h23" });
function potentiallyPeak(createdAt: string): boolean {
  const date = new Date(createdAt); if (Number.isNaN(date.getTime())) return true;
  const parts = BEIJING_TIME_FORMATTER.formatToParts(date), weekday = parts.find(part => part.type === "weekday")?.value, hour = Number(parts.find(part => part.type === "hour")?.value);
  return ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(weekday ?? "") && ((hour >= 9 && hour < 12) || (hour >= 14 && hour < 18));
}
function microCost(tokens: bigint, price: number): bigint { return tokens * BigInt(price) / 1_000_000n; }
function microCostUpper(tokens: bigint, price: number): bigint { const numerator = tokens * BigInt(price); return (numerator + 999_999n) / 1_000_000n; }
function formatMicroCny(value: bigint): string { return (value / 1_000_000n).toString() + "." + (value % 1_000_000n).toString().padStart(6, "0"); }
function add(acc: CostAccumulator, row: ModelCostInput, now: Date): void {
  const price = row.provider === "deepseek" && row.model && isModelPricingCurrent(row.provider, row.model, now) ? PRICE_MICRO_CNY_PER_MILLION[row.model] : undefined;
  if (!price) { acc.unpricedCalls += 1; return; }
  acc.pricedCalls += 1; let min = 0n, max = 0n, incomplete = false;
  const peakPossible = potentiallyPeak(row.created_at); if (peakPossible) acc.peakWindowUncertainCalls += 1;
  const input = tokenCount(row.input_tokens), cacheHit = tokenCount(row.cache_hit_input_tokens), cacheMiss = tokenCount(row.cache_miss_input_tokens), output = tokenCount(row.output_tokens);
  if (input === null) { incomplete = true; acc.unknownTokenCalls += 1; }
  else if (cacheHit !== null && cacheMiss !== null && cacheHit + cacheMiss <= input) {
    const unclassified = input - cacheHit - cacheMiss;
    min += microCost(cacheHit, price.cacheHitIdle); max += microCostUpper(cacheHit, peakPossible ? price.cacheHitPeak : price.cacheHitIdle);
    min += microCost(cacheMiss, price.cacheMissIdle); max += microCostUpper(cacheMiss, peakPossible ? price.cacheMissPeak : price.cacheMissIdle);
    min += microCost(unclassified, price.cacheHitIdle); max += microCostUpper(unclassified, peakPossible ? price.cacheMissPeak : price.cacheMissIdle);
    if (unclassified > 0n) incomplete = true;
  } else { min += microCost(input, price.cacheHitIdle); max += microCostUpper(input, peakPossible ? price.cacheMissPeak : price.cacheMissIdle); incomplete = true; }
  if (output === null) { incomplete = true; if (input !== null) acc.unknownTokenCalls += 1; }
  else { min += microCost(output, price.outputIdle); max += microCostUpper(output, peakPossible ? price.outputPeak : price.outputIdle); }
  if (incomplete) acc.incompleteCalls += 1; acc.min += min; acc.max += max;
}
function serialize(acc: CostAccumulator) { return { minCny: formatMicroCny(acc.min), maxCny: formatMicroCny(acc.max), pricedCalls: acc.pricedCalls, incompleteCalls: acc.incompleteCalls, unpricedCalls: acc.unpricedCalls, unknownTokenCalls: acc.unknownTokenCalls, peakWindowUncertainCalls: acc.peakWindowUncertainCalls }; }
export function estimateModelCosts(rows: readonly ModelCostInput[], now: Date = new Date()) {
  const total = emptyAccumulator(), byDay = new Map<string, CostAccumulator>(), byProviderModel = new Map<string, CostAccumulator>();
  for (const row of rows) {
    add(total, row, now);
    const day = row.created_at.slice(0, 10), dayAccumulator = byDay.get(day) ?? emptyAccumulator(); add(dayAccumulator, row, now); byDay.set(day, dayAccumulator);
    const key = (row.provider ?? "unknown") + "\\u0000" + (row.model ?? "unknown"), modelAccumulator = byProviderModel.get(key) ?? emptyAccumulator(); add(modelAccumulator, row, now); byProviderModel.set(key, modelAccumulator);
  }
  return {
    currency: "CNY", total: serialize(total),
    daily: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-90).map(([day, value]) => ({ day, ...serialize(value) })),
    byProviderModel: [...byProviderModel.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([key, value]) => { const [provider, model] = key.split("\\u0000"); return { provider, model, ...serialize(value) }; }),
    priceVerifiedAt: DEEPSEEK_PRICE_VERIFIED_AT, priceSource: DEEPSEEK_PRICE_SOURCE,
    policy: "Core 按当前核验的 DeepSeek 公开单价估算，不是供应商账单。金额为 CNY；工作日北京时间高峰窗口按空闲价至高峰价给出区间（未接入法定节假日日历）；缓存细分未知时按缓存命中价至未命中价给出区间；缺失 Token 或未知模型会标记不完整/未定价。历史调用使用当前核验价格作参考，不代表历史实际扣费。"
  };
}
