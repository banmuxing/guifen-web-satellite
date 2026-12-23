import { createHash } from "node:crypto";
import { MEMORY_TYPES, type CreateMemoryInput, type MemoryType } from "./memory.types.js";
import type { MemoryService } from "./memory.service.js";
import {
  MemoryReflectionRepository, hashReflectionSourceMessages,
  type MemoryReflectionRun, type MemoryReflectionSettings, type MemoryReflectionRunDetails,
  type MemoryReflectionSourceMessage
} from "./memory-reflection.repository.js";
import type { ModelService } from "../model/model.service.js";
import type { ModelMessage } from "../model/model.types.js";

const REFLECTION_POLICY_VERSION = 1;
const REFLECTION_OUTPUT_TOKENS = 2048;
const MAX_SOURCE_IDS = 3;
const SENSITIVE_PATTERNS = [
  /(?:password|passphrase|api[_ -]?key|access[_ -]?token|private[_ -]?key|secret|验证码|密码|口令|私钥|令牌)/iu,
  /(?:诊断|病历|疾病|治疗|药物|处方|精神健康|心理治疗|health condition|diagnosis|medication|therapy)/iu,
  /(?:宗教|信仰|政治党派|政治立场|性取向|性生活|犯罪记录|religion|political affiliation|sexual orientation|criminal record)/iu,
  /(?:身份证号|护照号|社会安全号|银行卡号|信用卡号|银行账号|SSN|passport number|credit card number|bank account number)/iu,
  /(?:详细地址|家庭住址|门牌号|精确位置|GPS坐标|home address|exact location|latitude|longitude)/iu
] as const;

interface ReflectionCandidate {
  memoryType: MemoryType;
  content: string;
  sourceMessageIds: string[];
  confidence: number;
  importance: number;
  sensitivity: "ordinary" | "personal" | "sensitive" | "secret";
  reason: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeContent(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("und");
}

function candidateKey(memoryType: string, content: string): string {
  return createHash("sha256").update(memoryType + "\n" + normalizeContent(content), "utf8").digest("hex");
}

function containsSensitiveContent(value: string): boolean {
  return SENSITIVE_PATTERNS.some(pattern => pattern.test(value));
}

function selectSourceMessages(
  messages: readonly MemoryReflectionSourceMessage[], maxInputChars: number
): MemoryReflectionSourceMessage[] {
  const selected: MemoryReflectionSourceMessage[] = [];
  let used = 0;
  for (const message of [...messages].reverse()) {
    const cost = message.content.length + message.id.length + 48;
    if (used + cost > maxInputChars) continue;
    selected.push(message);
    used += cost;
  }
  return selected.reverse();
}

function parseCandidates(text: string, maxCandidates: number): unknown[] {
  const normalized = text.trim()
    .replace(/^\uFEFF/u, "")
    .replace(/^\s*```(?:json)?\s*/iu, "")
    .replace(/\s*```\s*$/u, "");
  const parsed: unknown = JSON.parse(normalized);
  if (!isRecord(parsed) || !Array.isArray(parsed.candidates)) {
    throw new Error("MEMORY_REFLECTION_RESPONSE_INVALID");
  }
  return parsed.candidates.slice(0, maxCandidates);
}

function validateCandidate(value: unknown): ReflectionCandidate | null {
  if (!isRecord(value) || typeof value.memoryType !== "string" ||
      !(MEMORY_TYPES as readonly string[]).includes(value.memoryType) ||
      typeof value.content !== "string" || !value.content.trim() ||
      Array.from(value.content).length > 500 ||
      !Array.isArray(value.sourceMessageIds) ||
      value.sourceMessageIds.length < 1 || value.sourceMessageIds.length > MAX_SOURCE_IDS ||
      !value.sourceMessageIds.every(id => typeof id === "string" && id.length > 0) ||
      new Set(value.sourceMessageIds).size !== value.sourceMessageIds.length ||
      typeof value.confidence !== "number" || !Number.isFinite(value.confidence) ||
      value.confidence < 0 || value.confidence > 1 ||
      typeof value.importance !== "number" || !Number.isInteger(value.importance) ||
      value.importance < 0 || value.importance > 100 ||
      !["ordinary", "personal", "sensitive", "secret"].includes(String(value.sensitivity)) ||
      typeof value.reason !== "string" || Array.from(value.reason).length > 500) return null;
  return {
    memoryType: value.memoryType as MemoryType,
    content: value.content.trim(),
    sourceMessageIds: value.sourceMessageIds as string[],
    confidence: value.confidence,
    importance: value.importance,
    sensitivity: value.sensitivity as ReflectionCandidate["sensitivity"],
    reason: value.reason.trim()
  };
}

function buildPrompt(messages: readonly MemoryReflectionSourceMessage[], maxCandidates: number): ModelMessage[] {
  const system = [
    "你是 Core 的长期记忆候选提取器，不是事实写入者，也不是身份编辑器。",
    "只从下面明确由用户发送的原始消息中提取可能长期有用的记忆候选。不要读取或推断助手回复。",
    "只考虑稳定的 personal_fact、preference、relationship、commitment、project；优先原子化、可验证、跨会话有用的信息。",
    "绝不推断人格、身份、人口属性或用户未明确表达的偏好。不要提取临时问题、一次性事实、假设、玩笑、引用的第三方文字。",
    "不要提取健康/诊断/药物/心理健康、宗教、政治立场、种族族裔、性取向/性生活、犯罪记录、精确住址/位置、身份证件、金融账户、密码、API key、token、私钥或其他秘密。",
    "如果内容敏感、含糊、相互矛盾、来源不足或不值得长期保存，直接省略，不要猜测。",
    "每个候选必须列出 1 到 3 个实际 user message id，且这些 id 必须来自输入。confidence 是模型估计，不代表事实已验证。",
    "只输出 JSON，不要 Markdown，不要解释。格式：{ \"candidates\": [{ \"memoryType\": \"personal_fact|preference|relationship|commitment|project\", \"content\": string, \"sourceMessageIds\": string[], \"confidence\": number, \"importance\": integer 0..100, \"sensitivity\": \"ordinary|personal|sensitive|secret\", \"reason\": string }] }。",
    "候选最多 " + maxCandidates + " 条。所有候选都将保持 proposed/unconfirmed，必须由用户审核；不得尝试确认、覆盖或删除已有记忆。"
  ].join("\n");
  const user = JSON.stringify({
    policyVersion: REFLECTION_POLICY_VERSION,
    sourceMessages: messages.map(message => ({
      id: message.id, sequenceNo: message.sequenceNo, content: message.content
    }))
  });
  return [{ role: "system", content: system }, { role: "user", content: user }];
}

export class MemoryReflectionService {
  private activeProcessing: Promise<void> | null = null;
  private activeAbortController: AbortController | null = null;
  private stopped = false;

  constructor(
    private readonly repository: MemoryReflectionRepository,
    private readonly model: ModelService,
    private readonly memory: MemoryService
  ) {}

  start(): void {
    this.stopped = false;
    this.repository.recoverInterruptedRuns();
    this.schedule();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.activeAbortController?.abort();
    await this.activeProcessing;
  }

  onTurnCompleted(principalId: string, conversationId: string): void {
    if (this.stopped) return;
    const queued = this.repository.enqueueIfDue(principalId, conversationId, REFLECTION_POLICY_VERSION);
    if (queued) this.schedule();
  }

  getSettings(principalId: string): MemoryReflectionSettings {
    return this.repository.getSettings(principalId);
  }

  updateSettings(input: {
    principalId: string; actorId: string; enabled?: boolean; paused?: boolean;
    intervalTurns?: number; maxCandidates?: number; maxInputChars?: number; dailyTokenBudget?: number;
  }): MemoryReflectionSettings {
    const settings = this.repository.updateSettings(input);
    if (!settings.paused) this.schedule();
    return settings;
  }

  enqueueManual(input: {
    principalId: string; conversationId: string; actorId: string;
    startSequence?: number; endSequence?: number;
  }): MemoryReflectionRun {
    const run = this.repository.enqueueManual({ ...input, policyVersion: REFLECTION_POLICY_VERSION });
    this.schedule();
    return run;
  }

  listRuns(principalId: string, limit = 20): MemoryReflectionRun[] {
    return this.repository.listRuns(principalId, limit);
  }

  getRunDetails(principalId: string, runId: string): MemoryReflectionRunDetails | null {
    return this.repository.getRunDetails(principalId, runId);
  }

  resumeRun(principalId: string, runId: string, actorId: string): MemoryReflectionRun {
    const run = this.repository.resumeRun(principalId, runId, actorId);
    this.schedule();
    return run;
  }

  private schedule(): void {
    if (this.stopped || this.activeProcessing) return;
    setImmediate(() => { void this.processNext().catch(() => undefined); });
  }

  async processPending(): Promise<void> {
    await this.processNext();
  }

  private processNext(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.activeProcessing) return this.activeProcessing;
    let claimed = false;
    const work = (async () => {
      const run = this.repository.claimNext();
      if (!run) return;
      claimed = true;
      await this.processRun(run);
    })();
    this.activeProcessing = work.finally(() => {
      this.activeProcessing = null;
      if (claimed && !this.stopped) this.schedule();
    });
    return this.activeProcessing;
  }

  private async processRun(run: MemoryReflectionRun): Promise<void> {
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    const controller = new AbortController();
    this.activeAbortController = controller;
    try {
      const settings = this.repository.getSettings(run.principalId);
      if (settings.paused || (run.trigger === "automatic" && !settings.enabled)) {
        this.repository.pauseRun(run.id, run.principalId,
          settings.paused ? "REFLECTION_PAUSED_BY_USER" : "REFLECTION_AUTOMATION_DISABLED");
        return;
      }
      const allMessages = this.repository.getRunSourceMessages(run);
      if (hashReflectionSourceMessages(allMessages) !== run.sourceHash) {
        this.repository.failRun(run.id, run.principalId, "REFLECTION_SOURCE_HASH_MISMATCH");
        return;
      }
      const sensitiveSources = allMessages.filter(message => containsSensitiveContent(message.content));
      for (const message of sensitiveSources) {
        const key = createHash("sha256").update("sensitive-source:" + message.id, "utf8").digest("hex");
        if (!this.repository.hasRunItem(run.id, key)) {
          this.repository.recordRunItem({
            runId: run.id, principalId: run.principalId, candidateKeySha256: key,
            memoryId: null, outcome: "rejected_sensitive", sourceMessageIds: [message.id],
            reasonCode: "SENSITIVE_SOURCE_FILTERED",
            explanation: "原始用户消息命中敏感内容过滤，未发送给反思模型。"
          });
        }
      }
      const safeMessages = allMessages.filter(message => !containsSensitiveContent(message.content));
      const selectedMessages = selectSourceMessages(safeMessages, settings.maxInputChars);
      if (selectedMessages.length === 0) {
        this.repository.completeRun(run.id, run.principalId);
        return;
      }
      const messages = buildPrompt(selectedMessages, settings.maxCandidates);
      const promptChars = messages.reduce((sum, message) => sum + message.content.length, 0);
      const estimatedTokens = promptChars + REFLECTION_OUTPUT_TOKENS;
      const remainingTokens = settings.dailyTokenBudget - this.repository.getDailyUsage(run.principalId);
      if (estimatedTokens > remainingTokens) {
        this.repository.pauseRun(run.id, run.principalId, "REFLECTION_DAILY_TOKEN_BUDGET_EXCEEDED");
        return;
      }

      const response = await this.model.generatePlanning({
        requestId: run.id + "-reflection-" + run.attemptCount,
        messages,
        taskType: "reflection",
        signal: controller.signal
      });
      inputTokens = response.usage.inputTokens ?? estimatedTokens - REFLECTION_OUTPUT_TOKENS;
      outputTokens = response.usage.outputTokens ?? REFLECTION_OUTPUT_TOKENS;
      this.repository.setRunUsage(run.id, run.principalId, inputTokens, outputTokens);
      if (controller.signal.aborted) {
        this.repository.pauseRun(run.id, run.principalId, "REFLECTION_WORKER_STOPPED");
        return;
      }

      const currentSettings = this.repository.getSettings(run.principalId);
      if (currentSettings.paused || (run.trigger === "automatic" && !currentSettings.enabled)) {
        this.repository.pauseRun(run.id, run.principalId,
          currentSettings.paused ? "REFLECTION_PAUSED_DURING_GENERATION" : "REFLECTION_AUTOMATION_DISABLED_DURING_GENERATION");
        return;
      }
      const currentMessages = this.repository.getRunSourceMessages(run);
      if (hashReflectionSourceMessages(currentMessages) !== run.sourceHash) {
        this.repository.failRun(run.id, run.principalId, "REFLECTION_SOURCE_HASH_MISMATCH");
        return;
      }

      const parsedCandidates = parseCandidates(response.text, currentSettings.maxCandidates);
      const selectedById = new Map(selectedMessages.map(message => [message.id, message]));
      for (const raw of parsedCandidates) {
        const liveSettings = this.repository.getSettings(run.principalId);
        if (controller.signal.aborted || liveSettings.paused || (run.trigger === "automatic" && !liveSettings.enabled)) {
          this.repository.pauseRun(run.id, run.principalId,
            controller.signal.aborted ? "REFLECTION_WORKER_STOPPED" :
              liveSettings.paused ? "REFLECTION_PAUSED_DURING_CANDIDATE_REVIEW" : "REFLECTION_AUTOMATION_DISABLED_DURING_CANDIDATE_REVIEW");
          return;
        }
        const candidate = validateCandidate(raw);
        if (!candidate) {
          const key = createHash("sha256").update("invalid:" + JSON.stringify(raw), "utf8").digest("hex");
          if (!this.repository.hasRunItem(run.id, key)) {
            this.repository.recordRunItem({
              runId: run.id, principalId: run.principalId, candidateKeySha256: key,
              memoryId: null, outcome: "rejected_invalid", sourceMessageIds: [],
              reasonCode: "CANDIDATE_SCHEMA_INVALID", explanation: "候选结构不符合 Core 约束。"
            });
          }
          continue;
        }
        const key = candidateKey(candidate.memoryType, candidate.content);
        if (this.repository.hasRunItem(run.id, key)) continue;
        const sourceMessages = candidate.sourceMessageIds
          .map(id => selectedById.get(id))
          .filter((message): message is MemoryReflectionSourceMessage => message !== undefined);
        if (sourceMessages.length !== candidate.sourceMessageIds.length) {
          this.repository.recordRunItem({
            runId: run.id, principalId: run.principalId, candidateKeySha256: key,
            memoryId: null, outcome: "rejected_invalid", sourceMessageIds: candidate.sourceMessageIds,
            reasonCode: "CANDIDATE_SOURCE_NOT_IN_INPUT", explanation: "候选引用了本轮输入之外的消息。"
          });
          continue;
        }
        const sourceText = sourceMessages.map(message => message.content).join("\n");
        if (candidate.sensitivity === "sensitive" || candidate.sensitivity === "secret" ||
            containsSensitiveContent(candidate.content + "\n" + sourceText)) {
          this.repository.recordRunItem({
            runId: run.id, principalId: run.principalId, candidateKeySha256: key,
            memoryId: null, outcome: "rejected_sensitive", sourceMessageIds: candidate.sourceMessageIds,
            reasonCode: "SENSITIVE_CONTENT_BLOCKED",
            explanation: "候选涉及受保护的敏感信息，未创建记忆。"
          });
          continue;
        }
        const exact = this.repository.getExactDuplicate(run.principalId, candidate.memoryType, candidate.content);
        if (exact) {
          this.repository.recordRunItem({
            runId: run.id, principalId: run.principalId, candidateKeySha256: key,
            memoryId: exact.memoryId, outcome: "duplicate", sourceMessageIds: candidate.sourceMessageIds,
            reasonCode: "EXACT_DUPLICATE", explanation: "已有相同内容的记忆，不重复创建。"
          });
          continue;
        }

        let relatedMemoryIds: string[];
        try {
          relatedMemoryIds = this.memory.search(run.principalId, candidate.content, {
            memoryTypes: [candidate.memoryType], limit: 5
          }).filter(result => {
            const existing = result.memory.currentVersion?.content ?? "";
            return normalizeContent(existing) !== normalizeContent(candidate.content);
          }).map(result => result.memory.item.id).slice(0, 3);
        } catch {
          this.repository.recordRunItem({
            runId: run.id, principalId: run.principalId, candidateKeySha256: key,
            memoryId: null, outcome: "rejected_invalid", sourceMessageIds: candidate.sourceMessageIds,
            reasonCode: "CONFLICT_CHECK_UNAVAILABLE",
            explanation: "无法完成已有记忆冲突检查，因此没有创建候选。"
          });
          continue;
        }

        try {
          const input: CreateMemoryInput = {
            principalId: run.principalId,
            memoryType: candidate.memoryType,
            sensitivity: candidate.sensitivity as "ordinary" | "personal",
            content: candidate.content,
            confidence: candidate.confidence,
            importance: candidate.importance,
            changeReason: "Automatic reflection candidate; awaiting explicit user confirmation.",
            sources: sourceMessages.map(message => ({
              sourceKind: "assistant_inference",
              sourceType: "dialogue_message",
              sourceRef: message.id,
              sourceCapturedAt: message.createdAt,
              extractionMethod: "core-reflection-v1"
            }))
          };
          const proposed = this.memory.propose(input);
          this.repository.recordRunItem({
            runId: run.id, principalId: run.principalId, candidateKeySha256: key,
            memoryId: proposed.item.id,
            outcome: relatedMemoryIds.length > 0 ? "potential_conflict" : "proposed",
            sourceMessageIds: candidate.sourceMessageIds,
            relatedMemoryIds,
            reasonCode: relatedMemoryIds.length > 0 ? "POTENTIAL_EXISTING_MEMORY_CONFLICT" : "UNCONFIRMED_CANDIDATE",
            explanation: containsSensitiveContent(candidate.reason) ? "候选理由可能包含敏感内容，已省略。" : candidate.reason
          });
        } catch (error) {
          const code = error instanceof Error ? error.message : "";
          this.repository.recordRunItem({
            runId: run.id, principalId: run.principalId, candidateKeySha256: key,
            memoryId: null, outcome: code.includes("SOURCE") || code.includes("SUPPRESSED")
              ? "source_unavailable" : "rejected_invalid",
            sourceMessageIds: candidate.sourceMessageIds,
            reasonCode: code.includes("SOURCE") || code.includes("SUPPRESSED")
              ? "SOURCE_UNAVAILABLE_OR_SUPPRESSED" : "MEMORY_PROPOSAL_REJECTED",
            explanation: "记忆来源验证或 Core 记忆策略未通过；没有写入可用记忆。"
          });
        }
      }
      this.repository.completeRun(run.id, run.principalId);
    } catch (error) {
      if (inputTokens !== null || outputTokens !== null) {
        this.repository.setRunUsage(run.id, run.principalId, inputTokens, outputTokens);
      }
      const code = error instanceof Error && /^MEMORY_REFLECTION_[A-Z0-9_]+$/.test(error.message)
        ? error.message : "MEMORY_REFLECTION_RUN_FAILED";
      this.repository.failRun(run.id, run.principalId, code);
    } finally {
      if (this.activeAbortController === controller) this.activeAbortController = null;
    }
  }
}
