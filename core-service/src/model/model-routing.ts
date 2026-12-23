import type { ModelMessage } from "./model.types.js";
import { selectModelCandidates, type ModelCapability, type ModelCatalogEntry } from "./model-capability-catalog.js";
export const MODEL_ROUTING_POLICY_VERSION = "p5.4";
export const MODEL_QUALITY_PROMPT_POLICY_VERSION = "identity-v3-context-v2";
export type ModelTaskType = "conversation" | "tool_grounded" | "research" | "planning" | "complex_reasoning" | "reflection";
export type ModelTaskComplexity = "low" | "medium" | "high";
export type ModelRoutingMode = "disabled" | "automatic" | "provider_pinned" | "capability_pinned";
export interface ModelQualityProfileForRouting {
  readonly id: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly benchmarkVersion: string;
  readonly benchmarkSha256: string;
  readonly promptPolicyVersion: string;
  readonly overallScore: number;
  readonly hardFailCount: number;
  readonly caseCount: number;
  readonly categoryScores: Readonly<Record<string, { readonly score: number; readonly sample_count: number }>>;
  readonly status: "pending" | "approved" | "rejected" | "revoked";
  readonly reviewedAt: string | null;
  readonly reviewedBy: string | null;
  readonly importedAt: string;
}
export interface ModelRoutingInput {
  readonly requestId: string; readonly providerId: string; readonly selectedModelId: string;
  readonly messages: readonly ModelMessage[]; readonly taskType?: ModelTaskType;
  readonly tools?: readonly unknown[]; readonly webSearch?: boolean;
  readonly qualityRoutingEnabled?: boolean;
  readonly qualityProfiles?: readonly ModelQualityProfileForRouting[];
  readonly qualityBenchmarkVersion?: string;
  readonly qualityBenchmarkSha256?: string;
  readonly qualityPromptPolicyVersion?: string;
}
export interface ModelRouteDecision { readonly policyVersion: string; readonly mode: ModelRoutingMode; readonly taskType: ModelTaskType; readonly complexity: ModelTaskComplexity; readonly providerId: string; readonly requestedModelId: string; readonly selectedModelId: string; readonly reason: string; readonly reasoningMode?: "enabled"; readonly maxOutputTokens?: number; readonly qualityProfileId?: string; readonly qualityScore?: number; }
function latestUserText(messages: readonly ModelMessage[]): string { return [...messages].reverse().find(message => message.role === "user")?.content ?? ""; }
export function classifyModelTask(input: Pick<ModelRoutingInput, "messages" | "taskType">): { taskType: ModelTaskType; complexity: ModelTaskComplexity } {
  const text = latestUserText(input.messages).trim(); let taskType = input.taskType;
  if (!taskType) {
    if (/研究|查证|核实|事实核查|最新|近期发布|来源|资料调研|research|fact.check/i.test(text)) taskType = "research";
    else if (/规划|计划|拆解|执行步骤|里程碑|任务步骤|制定方案|plan(?:ning)?/i.test(text)) taskType = "planning";
    else if (/反思|复盘|经验总结|记忆候选|dreaming|reflection/i.test(text)) taskType = "reflection";
    else if (/天气|气温|温度|降雨|天气预报|forecast|temperature/i.test(text)) taskType = "tool_grounded";
    else if (text.length >= 360 || /分析|比较|权衡|设计|审查|排查|调试|架构|多步骤|多个约束|逐项|分别说明|推导|证明|debug|architecture|trade.?off|reasoning/i.test(text)) taskType = "complex_reasoning";
    else taskType = "conversation";
  }
  const complexity: ModelTaskComplexity = taskType === "research" || taskType === "planning" || taskType === "complex_reasoning" || taskType === "reflection" ? "high" : taskType === "tool_grounded" ? "medium" : "low";
  return { taskType, complexity };
}
/** Auto-routing requires current source-backed capability and price evidence. */
export function resolveModelRoute(input: ModelRoutingInput & { readonly enabled: boolean }): ModelRouteDecision {
  const classified = classifyModelTask(input), base = { policyVersion: MODEL_ROUTING_POLICY_VERSION, taskType: classified.taskType, complexity: classified.complexity, providerId: input.providerId, requestedModelId: input.selectedModelId };
  if (!input.enabled) return { ...base, mode: "disabled", selectedModelId: input.selectedModelId, reason: "automatic_routing_disabled" };
  if (input.providerId !== "deepseek") return { ...base, mode: "provider_pinned", selectedModelId: input.selectedModelId, reason: "provider_catalog_evidence_not_verified" };
  if (input.webSearch === true) return { ...base, mode: "capability_pinned", selectedModelId: input.selectedModelId, reason: "native_web_search_capability_is_model_specific" };
  const requiredCapabilities: ModelCapability[] = ["chat", "reasoning", "streaming"];
  if (input.tools && input.tools.length > 0) requiredCapabilities.push("tool-calling");
  const candidates = selectModelCandidates({ providerId: input.providerId, requiredCapabilities });
  if (candidates.length === 0) return { ...base, mode: "capability_pinned", selectedModelId: input.selectedModelId, reason: "no_current_verified_model_candidate" };
  const preferredModelId = classified.complexity === "high" ? "deepseek-v4-pro" : "deepseek-flash";
  const selected = candidates.find(candidate => candidate.modelId === preferredModelId) ?? candidates[0]!;
  const defaultDecision: ModelRouteDecision = {
    ...base, mode: "automatic", selectedModelId: selected.modelId,
    reason: selected.modelId === preferredModelId
      ? (classified.complexity === "high" ? "high_complexity_task_uses_verified_reasoning_model" : "low_or_medium_complexity_task_uses_economical_verified_model")
      : "preferred_model_unavailable_using_verified_eligible_candidate",
    ...(classified.complexity === "high" ? { reasoningMode: "enabled" as const, maxOutputTokens: 2_048 } : {})
  };
  if (!input.qualityRoutingEnabled || !input.qualityProfiles?.length ||
      !input.qualityBenchmarkVersion || !input.qualityBenchmarkSha256 ||
      input.qualityPromptPolicyVersion !== MODEL_QUALITY_PROMPT_POLICY_VERSION) return defaultDecision;

  const categoryByTask: Record<ModelTaskType, string> = {
    conversation: "personality_dialogue", tool_grounded: "planning_tool_execution",
    research: "research_fact_check", planning: "planning_tool_execution",
    complex_reasoning: "complex_reasoning", reflection: "memory_continuity"
  };
  const category = categoryByTask[classified.taskType];
  const expectedSamples: Record<string, number> = {
    general_knowledge: 20, complex_reasoning: 20, research_fact_check: 15,
    memory_continuity: 15, personality_dialogue: 15, planning_tool_execution: 15
  };
  const profileFor = (model: ModelCatalogEntry): { profile: ModelQualityProfileForRouting; score: number } | null => {
    const latestProfile = input.qualityProfiles!
      .filter(item => item.providerId === model.providerId && item.modelId === model.modelId &&
        item.benchmarkVersion === input.qualityBenchmarkVersion &&
        item.benchmarkSha256 === input.qualityBenchmarkSha256 &&
        item.promptPolicyVersion === input.qualityPromptPolicyVersion)
      .sort((left, right) => right.importedAt.localeCompare(left.importedAt))[0];
    const profile = latestProfile;
    const categoryScore = profile?.categoryScores[category];
    if (!profile || profile.status !== "approved" || profile.reviewedAt === null || profile.reviewedBy === null ||
        profile.caseCount !== 100 || profile.hardFailCount !== 0 || profile.overallScore < 3 ||
        !categoryScore || categoryScore.sample_count !== expectedSamples[category] || categoryScore.score < 3) return null;
    return { profile, score: categoryScore.score };
  };
  const selectedQuality = profileFor(selected);
  if (selectedQuality) {
    return { ...defaultDecision, reason: "evaluation_quality_confirmed",
      qualityProfileId: selectedQuality.profile.id, qualityScore: selectedQuality.score };
  }
  const selectedRates = selected.pricingEvidence.ratesMicroPerMillion;
  const fallback = candidates
    .filter(candidate => candidate.modelId !== selected.modelId)
    .filter(candidate => {
      const rates = candidate.pricingEvidence.ratesMicroPerMillion;
      return Boolean(rates && selectedRates &&
        rates.cacheMissPeak <= selectedRates.cacheMissPeak && rates.outputPeak <= selectedRates.outputPeak);
    })
    .map(candidate => ({ candidate, quality: profileFor(candidate) }))
    .filter((item): item is { candidate: ModelCatalogEntry; quality: { profile: ModelQualityProfileForRouting; score: number } } => item.quality !== null)
    .sort((left, right) => right.quality.score - left.quality.score ||
      left.candidate.modelId.localeCompare(right.candidate.modelId))[0];
  return fallback
    ? { ...defaultDecision, selectedModelId: fallback.candidate.modelId,
        reason: "evaluation_quality_fallback", qualityProfileId: fallback.quality.profile.id,
        qualityScore: fallback.quality.score, reasoningMode: undefined, maxOutputTokens: undefined }
    : defaultDecision;
}
