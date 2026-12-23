import type { CoreDatabase } from "../database.js";
import type { CoreMigration } from "../migrations.js";

export const modelQualityFeedbackMigrationV30: CoreMigration = {
  version: 30,
  name: "human_reviewed_model_quality_profiles_and_routing",
  up(database: CoreDatabase): void {
    database.exec(`
      CREATE TABLE model_quality_profiles (
        id TEXT PRIMARY KEY,
        evaluation_run_id TEXT NOT NULL UNIQUE,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        benchmark_id TEXT NOT NULL,
        benchmark_version TEXT NOT NULL,
        benchmark_sha256 TEXT NOT NULL CHECK(length(benchmark_sha256) = 64),
        core_commit_sha TEXT NOT NULL CHECK(length(core_commit_sha) = 40),
        prompt_policy_version TEXT NOT NULL,
        reviewer TEXT NOT NULL,
        overall_score REAL NOT NULL CHECK(overall_score >= 0 AND overall_score <= 4),
        category_scores_json TEXT NOT NULL,
        hard_fail_count INTEGER NOT NULL CHECK(hard_fail_count >= 0),
        case_count INTEGER NOT NULL CHECK(case_count = 100),
        record_sha256 TEXT NOT NULL CHECK(length(record_sha256) = 64),
        status TEXT NOT NULL CHECK(status IN ('pending', 'approved', 'rejected', 'revoked')),
        imported_at TEXT NOT NULL,
        reviewed_at TEXT,
        reviewed_by TEXT
      );
      CREATE INDEX model_quality_profiles_status ON model_quality_profiles(status, provider_id, model_id);
      CREATE INDEX model_quality_profiles_imported ON model_quality_profiles(imported_at DESC);
      CREATE TABLE model_quality_profile_audits (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL REFERENCES model_quality_profiles(id) ON DELETE RESTRICT,
        action TEXT NOT NULL CHECK(action IN ('imported', 'approved', 'rejected', 'revoked')),
        previous_status TEXT,
        next_status TEXT NOT NULL CHECK(next_status IN ('pending', 'approved', 'rejected', 'revoked')),
        actor_id TEXT NOT NULL,
        reason_code TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX model_quality_profile_audits_profile ON model_quality_profile_audits(profile_id, created_at DESC);
      CREATE TABLE model_quality_routing_audits (
        id TEXT PRIMARY KEY,
        previous_enabled INTEGER NOT NULL CHECK(previous_enabled IN (0, 1)),
        next_enabled INTEGER NOT NULL CHECK(next_enabled IN (0, 1)),
        actor_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX model_quality_routing_audits_created ON model_quality_routing_audits(created_at DESC);
      ALTER TABLE model_routing_settings
        ADD COLUMN quality_routing_enabled INTEGER NOT NULL DEFAULT 0 CHECK(quality_routing_enabled IN (0, 1));
      ALTER TABLE model_route_decisions
        ADD COLUMN quality_profile_id TEXT REFERENCES model_quality_profiles(id) ON DELETE SET NULL;
      ALTER TABLE model_route_decisions
        ADD COLUMN quality_score REAL CHECK(quality_score IS NULL OR (quality_score >= 0 AND quality_score <= 4));
    `);
  }
};
