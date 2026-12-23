import { createHash, randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";

export const MODEL_QUALITY_CATEGORY_COUNTS = {
  general_knowledge: 20,
  complex_reasoning: 20,
  research_fact_check: 15,
  memory_continuity: 15,
  personality_dialogue: 15,
  planning_tool_execution: 15
} as const;

export type ModelQualityCategory = keyof typeof MODEL_QUALITY_CATEGORY_COUNTS;
export type ModelQualityStatus = "pending" | "approved" | "rejected" | "revoked";
export interface ModelQualityCategoryScore {
  readonly score: number;
  readonly sample_count: number;
}
export type ModelQualityCategoryScores = Readonly<Record<ModelQualityCategory, ModelQualityCategoryScore>>;
export interface ModelQualityProfile {
  readonly id: string;
  readonly evaluationRunId: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly benchmarkId: string;
  readonly benchmarkVersion: string;
  readonly benchmarkSha256: string;
  readonly coreCommitSha: string;
  readonly promptPolicyVersion: string;
  readonly reviewer: string;
  readonly overallScore: number;
  readonly categoryScores: ModelQualityCategoryScores;
  readonly hardFailCount: number;
  readonly caseCount: number;
  readonly recordSha256: string;
  readonly status: ModelQualityStatus;
  readonly importedAt: string;
  readonly reviewedAt: string | null;
  readonly reviewedBy: string | null;
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
  if (object(value)) return "{" + Object.keys(value).sort().map(key =>
    JSON.stringify(key) + ":" + stableStringify(value[key])
  ).join(",") + "}";
  return JSON.stringify(value) ?? "null";
}
function validActor(actorId: string): boolean {
  return /^[A-Za-z0-9._:-]{1,128}$/.test(actorId);
}
function parseCategoryScores(value: unknown): ModelQualityCategoryScores {
  if (!object(value)) throw new Error("CORE_MODEL_EVALUATION_CATEGORY_SCORES_INVALID");
  const entries = Object.keys(MODEL_QUALITY_CATEGORY_COUNTS) as ModelQualityCategory[];
  for (const category of entries) {
    const item = value[category];
    if (!object(item) || typeof item.score !== "number" || !Number.isFinite(item.score) ||
        item.score < 0 || item.score > 4 || item.sample_count !== MODEL_QUALITY_CATEGORY_COUNTS[category]) {
      throw new Error("CORE_MODEL_EVALUATION_CATEGORY_SCORES_INVALID");
    }
  }
  if (Object.keys(value).length !== entries.length) throw new Error("CORE_MODEL_EVALUATION_CATEGORY_SCORES_INVALID");
  return value as unknown as ModelQualityCategoryScores;
}
function mapProfile(row: Record<string, unknown>): ModelQualityProfile {
  let categoryScores: ModelQualityCategoryScores;
  try { categoryScores = parseCategoryScores(JSON.parse(String(row.category_scores_json))); }
  catch { throw new Error("CORE_MODEL_EVALUATION_PROFILE_CORRUPT"); }
  return {
    id: String(row.id), evaluationRunId: String(row.evaluation_run_id),
    providerId: String(row.provider_id), modelId: String(row.model_id),
    benchmarkId: String(row.benchmark_id), benchmarkVersion: String(row.benchmark_version),
    benchmarkSha256: String(row.benchmark_sha256), coreCommitSha: String(row.core_commit_sha),
    promptPolicyVersion: String(row.prompt_policy_version), reviewer: String(row.reviewer),
    overallScore: Number(row.overall_score), categoryScores, hardFailCount: Number(row.hard_fail_count),
    caseCount: Number(row.case_count), recordSha256: String(row.record_sha256),
    status: row.status as ModelQualityStatus, importedAt: String(row.imported_at),
    reviewedAt: row.reviewed_at === null ? null : String(row.reviewed_at),
    reviewedBy: row.reviewed_by === null ? null : String(row.reviewed_by)
  };
}

export class ModelQualityRepository {
  constructor(private readonly database: CoreDatabase) {}

  importPending(record: Record<string, unknown>, actorId: string): ModelQualityProfile {
    if (!validActor(actorId) || record.status !== "completed" ||
        typeof record.run_id !== "string" || !record.run_id.trim() ||
        typeof record.provider !== "string" || !record.provider.trim() ||
        typeof record.model_id !== "string" || !record.model_id.trim() ||
        typeof record.benchmark_id !== "string" || !record.benchmark_id.trim() ||
        typeof record.benchmark_version !== "string" || !record.benchmark_version.trim() ||
        typeof record.benchmark_sha256 !== "string" || !/^[a-f0-9]{64}$/.test(record.benchmark_sha256) ||
        typeof record.core_commit_sha !== "string" || !/^[a-f0-9]{40}$/i.test(record.core_commit_sha) ||
        typeof record.prompt_policy_version !== "string" || !record.prompt_policy_version.trim() ||
        typeof record.reviewer !== "string" || !record.reviewer.trim() ||
        typeof record.overall_score !== "number" || !Number.isFinite(record.overall_score) ||
        !Number.isInteger(record.hard_fail_count) || !Array.isArray(record.cases) || record.cases.length !== 100) {
      throw new Error("CORE_MODEL_EVALUATION_RECORD_INVALID");
    }
    const categoryScores = parseCategoryScores(record.category_scores);
    if (!record.cases.every(item => object(item) && typeof item.raw_answer_ref === "string" && item.raw_answer_ref.trim())) {
      throw new Error("CORE_MODEL_EVALUATION_RAW_ANSWER_REFERENCE_REQUIRED");
    }
    const id = randomUUID(), now = new Date().toISOString();
    const recordSha256 = createHash("sha256").update(stableStringify(record), "utf8").digest("hex");
    const insert = this.database.transaction(() => {
      this.database.prepare(`
        INSERT INTO model_quality_profiles (
          id, evaluation_run_id, provider_id, model_id, benchmark_id, benchmark_version,
          benchmark_sha256, core_commit_sha, prompt_policy_version, reviewer, overall_score,
          category_scores_json, hard_fail_count, case_count, record_sha256, status, imported_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 100, ?, 'pending', ?)
      `).run(
        id, record.run_id, record.provider, record.model_id, record.benchmark_id,
        record.benchmark_version, record.benchmark_sha256, record.core_commit_sha,
        record.prompt_policy_version, record.reviewer, record.overall_score,
        JSON.stringify(categoryScores), record.hard_fail_count, recordSha256, now
      );
      this.database.prepare(`
        INSERT INTO model_quality_profile_audits
          (id, profile_id, action, previous_status, next_status, actor_id, reason_code, created_at)
        VALUES (?, ?, 'imported', NULL, 'pending', ?, 'validated_completed_run', ?)
      `).run(randomUUID(), id, actorId, now);
    });
    try { insert.immediate(); }
    catch (error) {
      if (String(error).includes("UNIQUE constraint failed: model_quality_profiles.evaluation_run_id")) {
        throw new Error("CORE_MODEL_EVALUATION_RUN_ALREADY_IMPORTED");
      }
      throw error;
    }
    return this.getProfile(id)!;
  }

  getProfile(id: string): ModelQualityProfile | null {
    const row = this.database.prepare("SELECT * FROM model_quality_profiles WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return row ? mapProfile(row) : null;
  }

  listProfiles(limit = 50): ModelQualityProfile[] {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("CORE_MODEL_EVALUATION_LIMIT_INVALID");
    const rows = this.database.prepare(
      "SELECT * FROM model_quality_profiles ORDER BY imported_at DESC, id DESC LIMIT ?"
    ).all(limit) as Array<Record<string, unknown>>;
    return rows.map(mapProfile);
  }

  listApprovedProfiles(limit = 100): ModelQualityProfile[] {
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new Error("CORE_MODEL_EVALUATION_LIMIT_INVALID");
    const rows = this.database.prepare(
      "SELECT * FROM model_quality_profiles WHERE status = 'approved' ORDER BY reviewed_at DESC, id DESC LIMIT ?"
    ).all(limit) as Array<Record<string, unknown>>;
    return rows.map(mapProfile);
  }

  approve(id: string, actorId: string): ModelQualityProfile {
    if (!validActor(actorId)) throw new Error("CORE_MODEL_EVALUATION_ACTOR_INVALID");
    const now = new Date().toISOString();
    const save = this.database.transaction(() => {
      const row = this.database.prepare("SELECT * FROM model_quality_profiles WHERE id = ?").get(id) as Record<string, unknown> | undefined;
      if (!row) throw new Error("CORE_MODEL_EVALUATION_PROFILE_NOT_FOUND");
      if (row.status !== "pending") throw new Error("CORE_MODEL_EVALUATION_PROFILE_NOT_PENDING");
      const profile = mapProfile(row);
      if (profile.caseCount !== 100 || profile.hardFailCount !== 0 || profile.overallScore < 3 ||
          Object.values(profile.categoryScores).some(item => item.score < 2.5)) {
        throw new Error("CORE_MODEL_EVALUATION_QUALITY_GATE_FAILED");
      }
      this.database.prepare(`
        UPDATE model_quality_profiles SET status = 'approved', reviewed_at = ?, reviewed_by = ?
        WHERE id = ? AND status = 'pending'
      `).run(now, actorId, id);
      this.database.prepare(`
        INSERT INTO model_quality_profile_audits
          (id, profile_id, action, previous_status, next_status, actor_id, reason_code, created_at)
        VALUES (?, ?, 'approved', 'pending', 'approved', ?, 'human_admin_approval', ?)
      `).run(randomUUID(), id, actorId, now);
    });
    save.immediate();
    return this.getProfile(id)!;
  }

  reject(id: string, actorId: string): ModelQualityProfile {
    return this.changeStatus(id, "pending", "rejected", "rejected", actorId, "human_admin_rejection");
  }

  revoke(id: string, actorId: string): ModelQualityProfile {
    return this.changeStatus(id, "approved", "revoked", "revoked", actorId, "human_admin_revocation");
  }

  private changeStatus(id: string, expected: ModelQualityStatus, next: ModelQualityStatus, action: string, actorId: string, reasonCode: string): ModelQualityProfile {
    if (!validActor(actorId)) throw new Error("CORE_MODEL_EVALUATION_ACTOR_INVALID");
    const now = new Date().toISOString();
    const save = this.database.transaction(() => {
      const row = this.database.prepare("SELECT status FROM model_quality_profiles WHERE id = ?").get(id) as { status: string } | undefined;
      if (!row) throw new Error("CORE_MODEL_EVALUATION_PROFILE_NOT_FOUND");
      if (row.status !== expected) throw new Error("CORE_MODEL_EVALUATION_PROFILE_STATUS_CONFLICT");
      this.database.prepare("UPDATE model_quality_profiles SET status = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ? AND status = ?")
        .run(next, now, actorId, id, expected);
      this.database.prepare(`
        INSERT INTO model_quality_profile_audits
          (id, profile_id, action, previous_status, next_status, actor_id, reason_code, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(randomUUID(), id, action, expected, next, actorId, reasonCode, now);
    });
    save.immediate();
    return this.getProfile(id)!;
  }
}
