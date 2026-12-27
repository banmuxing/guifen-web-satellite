import { createHash } from "node:crypto";
import { MEMORY_TYPES, type MemoryType } from "../memory/memory.types.js";
import type { MemoryRepository } from "../memory/memory.repository.js";
import type { CoreDatabase } from "../database.js";
import type { ModelService } from "../model/model.service.js";
import type { ModelMessage } from "../model/model.types.js";
import { normalizeGrowthCode } from "./growth-event.repository.js";
import {
  GrowthReflectionRepository, type GrowthReflectionEvent,
  type GrowthReflectionRun, type GrowthReflectionRunDetails
} from "./growth-reflection.repository.js";

const POLICY_VERSION = 1;
const MAX_EVENTS = 20;
const MAX_INPUT_CHARS = 8_000;
const MAX_CANDIDATES = 3;
const MAX_SOURCE_EVENTS = 5;
const OUTPUT_TOKENS = 2_048;
const SENSITIVE_PATTERNS = [
  /(?:password|passphrase|api[_ -]?key|access[_ -]?token|private[_ -]?key|secret|验证码|密码|口令|私钥|令牌)/iu,
  /(?:诊断|病历|疾病|治疗|药物|处方|精神健康|心理治疗|health condition|diagnosis|medication|therapy)/iu,
  /(?:宗教|信仰|政治党派|政治立场|性取向|性生活|犯罪记录|religion|political affiliation|sexual orientation|criminal record)/iu,
  /(?:身份证号|护照号|社会安全号|银行卡号|信用卡号|银行账号|SSN|passport number|credit card number|bank account number)/iu,
  /(?:详细地址|家庭住址|门牌号|精确位置|GPS坐标|home address|exact location|latitude|longitude)/iu
] as const;

interface GrowthCandidate {
  memoryType: "project";
  content: string;
  sourceEventIds: string[];
  confidence: number;
  importance: number;
  reason: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function containsSensitiveContent(value: string): boolean {
  return SENSITIVE_PATTERNS.some(pattern => pattern.test(value));
}

function normalizeContent(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("und");
}

function candidateKey(content: string): string {
  return createHash("sha256").update("project\n" + normalizeContent(content), "utf8").digest("hex");
}

function parseCandidates(text: string): unknown[] {
  const normalized = text.trim()
    .replace(/^\uFEFF/u, "")
    .replace(/^\s*\`\`\`(?:json)?\s*/iu, "")
    .replace(/\s*\`\`\`\s*$/u, "");
  const parsed: unknown = JSON.parse(normalized);
  if (!isRecord(parsed) || !Array.isArray(parsed.candidates)) {
    throw new Error("GROWTH_REFLECTION_RESPONSE_INVALID");
  }
  return parsed.candidates.slice(0, MAX_CANDIDATES);
}

function validateCandidate(value: unknown): GrowthCandidate | null {
  if (!isRecord(value) ||
      value.memoryType !== "project" ||
      typeof value.content !== "string" || !value.content.trim() ||
      Array.from(value.content).length > 500 ||
      !Array.isArray(value.sourceEventIds) ||
      value.sourceEventIds.length < 2 || value.sourceEventIds.length > MAX_SOURCE_EVENTS ||
      !value.sourceEventIds.every(id => typeof id === "string" && id.length > 0 && id.length <= 128) ||
      new Set(value.sourceEventIds).size !== value.sourceEventIds.length ||
      typeof value.confidence !== "number" || !Number.isFinite(value.confidence) ||
      value.confidence < 0 || value.confidence > 1 ||
      typeof value.importance !== "number" || !Number.isInteger(value.importance) ||
      value.importance < 0 || value.importance > 100 ||
      typeof value.reason !== "string" || Array.from(value.reason).length > 300) return null;
  return {
    memoryType: "project", content: value.content.trim(),
    sourceEventIds: value.sourceEventIds as string[],
    confidence: value.confidence, importance: value.importance,
    reason: value.reason.trim()
  };
}

function buildPrompt(events: readonly GrowthReflectionEvent[]): ModelMessage[] {
  const system = [
    "你是桂芬儿 Core 的经历复盘器。你只能分析输入中的、已由 Core 持久化并核验的自身执行经历。",
    "这些经历不包含用户原始消息或 Prompt。不要推断用户人格、身份、偏好、健康、政治、宗教或其他人口属性。",
    "只寻找可重复验证的操作经验：哪些失败模式重复出现、哪些安全边界应持续遵守、哪些流程能减少错误。",
    "不要把单次偶发错误包装成普遍规律；候选必须由至少 2 个不同 event id 支持。证据不足就返回空 candidates。",
    "不要编造事件、工具、状态、错误码、成功结果或解决方案。不要把模型推测写成已验证事实。",
    "只输出 project 类型的成长经验候选；每条 content 应是可执行但不越权的经验提醒，避免人格宣言。",
    "sourceEventIds 必须只引用输入中出现的 ID，至少 2 个、最多 5 个且不得重复。",
    "每条候选 content 最多 500 字符，reason 最多 300 字符；confidence 是模型估计，不代表已验证。",
    "只输出 JSON，不要 Markdown，不要解释。格式：{ \"candidates\": [{ \"memoryType\": \"project\", \"content\": string, \"sourceEventIds\": string[], \"confidence\": number, \"importance\": integer 0..100, \"reason\": string }] }。",
    "所有候选都将保持 proposed/unconfirmed，必须由用户审核；不得确认、覆盖、撤回或删除已有记忆。"
  ].join("\n");
  const user = JSON.stringify({
    policyVersion: POLICY_VERSION,
    verifiedExperiences: events.map(event => ({
      id: event.id, eventType: event.eventType, subject: event.subject,
      summary: event.summary, occurredAt: event.occurredAt
    }))
  });
  return [{ role: "system", content: system }, { role: "user", content: user }];
}

function sourceKind(event: GrowthReflectionEvent): "agent_experience" | "agent_preference" | "agent_viewpoint" {
  if (event.eventType === "preference_formed" || event.eventType === "preference_changed") return "agent_preference";
  if (event.eventType === "viewpoint_changed") return "agent_viewpoint";
  return "agent_experience";
}

export class GrowthReflectionService {
  constructor(
    private readonly database: CoreDatabase,
    private readonly repository: GrowthReflectionRepository,
    private readonly model: ModelService,
    private readonly memories: MemoryRepository
  ) {}

  start(): void {
    this.repository.recoverInterruptedRuns();
  }

  runManual(principalId: string, actorId: string): {
    run: GrowthReflectionRun; items: GrowthReflectionRunDetails["items"];
  } {
    const reserved = this.repository.reserveRun(principalId, actorId, MAX_EVENTS);
    const { run } = reserved;
    try {
      const events = this.repository.getRunEvents(principalId, run.id);
      if (events.length < 2) throw new Error("GROWTH_REFLECTION_SOURCE_SET_CHANGED");
      const sourceHash = createHash("sha256").update(JSON.stringify(events), "utf8").digest("hex");
      if (sourceHash !== run.sourceHash) throw new Error("GROWTH_REFLECTION_SOURCE_SET_CHANGED");
      const messages = buildPrompt(events);
      const promptChars = messages.reduce((sum, message) => sum + message.content.length, 0);
      if (promptChars > MAX_INPUT_CHARS) throw new Error("GROWTH_REFLECTION_INPUT_BUDGET_EXCEEDED");

      const responsePromise = this.model.generatePlanning({
        requestId: run.id + "-growth-reflection",
        messages,
        taskType: "reflection"
      });
      return this.runResponse(principalId, run, events, responsePromise);
    } catch (error) {
      this.repository.failRun(principalId, run.id, error instanceof Error ? error.message : "GROWTH_REFLECTION_FAILED");
      throw error;
    }
  }

  private runResponse(
    principalId: string,
    run: GrowthReflectionRun,
    events: GrowthReflectionEvent[],
    responsePromise: Promise<Awaited<ReturnType<ModelService["generatePlanning"]>>>
  ): never {
    // runManual is intentionally async at the model boundary; this method is replaced by runManualAsync below.
    void principalId; void run; void events; void responsePromise;
    throw new Error("GROWTH_REFLECTION_ASYNC_ENTRY_REQUIRED");
  }

  async runManualAsync(principalId: string, actorId: string): Promise<{
    run: GrowthReflectionRun; items: GrowthReflectionRunDetails["items"];
  }> {
    const reserved = this.repository.reserveRun(principalId, actorId, MAX_EVENTS);
    const { run } = reserved;
    try {
      const events = this.repository.getRunEvents(principalId, run.id);
      if (events.length < 2) throw new Error("GROWTH_REFLECTION_SOURCE_SET_CHANGED");
      const sourceHash = createHash("sha256").update(JSON.stringify(events), "utf8").digest("hex");
      if (sourceHash !== run.sourceHash) throw new Error("GROWTH_REFLECTION_SOURCE_SET_CHANGED");
      const messages = buildPrompt(events);
      const promptChars = messages.reduce((sum, message) => sum + message.content.length, 0);
      if (promptChars > MAX_INPUT_CHARS) throw new Error("GROWTH_REFLECTION_INPUT_BUDGET_EXCEEDED");

      const response = await this.model.generatePlanning({
        requestId: run.id + "-growth-reflection",
        messages,
        taskType: "reflection"
      });
      const liveEvents = this.repository.getRunEvents(principalId, run.id);
      if (createHash("sha256").update(JSON.stringify(liveEvents), "utf8").digest("hex") !== run.sourceHash) {
        throw new Error("GROWTH_REFLECTION_SOURCE_SET_CHANGED");
      }
      const parsed = parseCandidates(response.text);
      const selectedById = new Map(events.map(event => [event.id, event]));
      const usedEvents = new Set<string>();
      const seenKeys = new Set<string>();
      let itemCount = 0;
      for (const raw of parsed) {
        const candidate = validateCandidate(raw);
        if (!candidate) {
          const key = createHash("sha256").update("invalid:" + JSON.stringify(raw), "utf8").digest("hex");
          this.repository.recordItem({
            principalId, runId: run.id, candidateKeySha256: key, memoryId: null,
            outcome: "rejected_invalid", sourceEventIds: [],
            reasonCode: "CANDIDATE_SCHEMA_INVALID", explanation: "候选结构不符合 Core 约束。"
          });
          itemCount += 1;
          continue;
        }
        const key = candidateKey(candidate.content);
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        const sourceEvents = candidate.sourceEventIds.map(id => selectedById.get(id))
          .filter((event): event is GrowthReflectionEvent => event !== undefined);
        if (sourceEvents.length !== candidate.sourceEventIds.length ||
            sourceEvents.some(event => usedEvents.has(event.id))) {
          this.repository.recordItem({
            principalId, runId: run.id, candidateKeySha256: key, memoryId: null,
            outcome: "rejected_invalid", sourceEventIds: candidate.sourceEventIds,
            reasonCode: "CANDIDATE_SOURCE_NOT_AVAILABLE_OR_REUSED",
            explanation: "候选引用了本轮之外、已失效或已被其他候选占用的经历。"
          });
          itemCount += 1;
          continue;
        }
        if (containsSensitiveContent(candidate.content) || containsSensitiveContent(candidate.reason)) {
          this.repository.recordItem({
            principalId, runId: run.id, candidateKeySha256: key, memoryId: null,
            outcome: "rejected_sensitive", sourceEventIds: candidate.sourceEventIds,
            reasonCode: "SENSITIVE_CONTENT_BLOCKED",
            explanation: "候选内容命中敏感内容过滤，未创建记忆。"
          });
          itemCount += 1;
          continue;
        }
        const exact = this.memories.searchMemories(principalId, candidate.content, {
          memoryTypes: [candidate.memoryType], limit: 5
        }).find(result => normalizeContent(result.memory.currentVersion?.content ?? "") === normalizeContent(candidate.content));
        if (exact) {
          this.repository.recordItem({
            principalId, runId: run.id, candidateKeySha256: key, memoryId: exact.memory.item.id,
            outcome: "duplicate", sourceEventIds: candidate.sourceEventIds,
            reasonCode: "EXACT_DUPLICATE", explanation: "已有相同内容的记忆，不重复创建。"
          });
          itemCount += 1;
          continue;
        }
        const related = this.memories.searchMemories(principalId, candidate.content, {
          memoryTypes: [candidate.memoryType], limit: 5
        });
        const now = new Date().toISOString();
        const outcome = related.length > 0 ? "potential_conflict" as const : "proposed" as const;
        const proposed = this.database.transaction(() => {
          const memory = this.memories.createProposedMemory({
            principalId, memoryType: candidate.memoryType, sensitivity: "ordinary",
            content: candidate.content, confidence: candidate.confidence,
            importance: candidate.importance,
            changeReason: "GROWTH_REFLECTION_PROPOSAL_AWAITING_USER_CONFIRMATION",
            sources: sourceEvents.map(event => ({
              sourceKind: sourceKind(event), sourceType: "core_event" as const,
              sourceRef: event.id, sourceOccurredAt: event.occurredAt,
              sourceCapturedAt: now, extractionMethod: "growth-reflection-v1"
            }))
          }, { principalId, actorType: "system", actorId: "growth-reflection-v1" });
          for (const event of sourceEvents) {
            this.database.prepare(`
              INSERT INTO growth_event_memory_links
                (id, principal_id, growth_event_id, memory_id, status, created_at, updated_at)
              VALUES (?, ?, ?, ?, 'proposed', ?, ?)
            `).run(cryptoRandomId(), principalId, event.id, memory.item.id, now, now);
            this.database.prepare(`
              INSERT INTO growth_event_audits
                (id, growth_event_id, principal_id, action, actor_type, actor_id, summary, recorded_at)
              VALUES (?, ?, ?, 'memory_proposed', 'system', 'growth-reflection-v1', ?, ?)
            `).run(cryptoRandomId(), event.id, principalId,
              "Growth Reflection 根据多条已核验经历生成 proposed/unconfirmed 记忆；等待用户审核。", now);
          }
          this.repository.recordItem({
            principalId, runId: run.id, candidateKeySha256: key, memoryId: memory.item.id,
            outcome, sourceEventIds: candidate.sourceEventIds,
            reasonCode: outcome === "potential_conflict" ? "POTENTIAL_EXISTING_MEMORY_CONFLICT" : "UNCONFIRMED_GROWTH_CANDIDATE",
            explanation: containsSensitiveContent(candidate.reason) ? "候选理由已省略。" : candidate.reason
          });
          return memory;
        }).immediate();
        for (const event of sourceEvents) usedEvents.add(event.id);
        itemCount += 1;
        void proposed;
      }
      this.repository.completeRun(principalId, run.id, {
        inputTokens: response.usage.inputTokens, outputTokens: response.usage.outputTokens,
        candidateCount: itemCount
      });
      const details = this.repository.getRunDetails(principalId, run.id);
      return { run: details!.run, items: details!.items };
    } catch (error) {
      this.repository.failRun(principalId, run.id, error instanceof Error ? error.message : "GROWTH_REFLECTION_FAILED");
      throw error;
    }
  }

  listRuns(principalId: string, limit = 20): GrowthReflectionRun[] {
    return this.repository.listRuns(principalId, limit);
  }

  getRunDetails(principalId: string, runId: string): GrowthReflectionRunDetails | null {
    return this.repository.getRunDetails(principalId, runId);
  }
}

function cryptoRandomId(): string {
  return createHash("sha256").update(Math.random().toString() + Date.now().toString(), "utf8").digest("hex").slice(0, 32);
}
