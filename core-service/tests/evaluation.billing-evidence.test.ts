import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createProviderBillingEvidence, verifyProviderBillingEvidenceArtifacts } from "../src/evaluation/billing-evidence.js";

function fixture(t: { after(callback: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "guifen-billing-evidence-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const usage = join(root, "usage.csv");
  const statement = join(root, "statement.pdf");
  writeFileSync(usage, "date,amount\n2026-12-23,1.25\n");
  writeFileSync(statement, "%PDF-1.4 synthetic statement fixture");
  return { root, usage, statement };
}

function input(root: string, usage: string, statement: string) {
  return {
    runId: "run-1",
    provider: "deepseek",
    keyFingerprintSha256: "a".repeat(64),
    currency: "USD" as const,
    actualCostMicros: 1_250_000,
    billingTimezone: "Asia/Shanghai",
    usageWindowStartedAt: "2026-12-23T00:00:00.000Z",
    usageWindowCompletedAt: "2026-12-23T01:00:00.000Z",
    exportedAt: "2026-12-23T01:05:00.000Z",
    exclusiveKeyForRun: true,
    artifacts: [
      { kind: "usage_csv" as const, path: usage },
      { kind: "official_statement" as const, path: statement }
    ],
    repositoryRoot: resolve(root, "repo"),
    now: () => new Date("2026-12-23T01:06:00.000Z")
  };
}

test("captures immutable artifact hashes and keeps settlement pending operator review", t => {
  const f = fixture(t);
  mkdirSync(resolve(f.root, "repo"));
  const record = createProviderBillingEvidence(input(f.root, f.usage, f.statement));
  const usageHash = createHash("sha256").update(readFileSync(f.usage)).digest("hex");
  assert.equal(record.run_id, "run-1");
  assert.equal(record.actual_cost_micros, 1_250_000);
  assert.equal(record.artifacts[0]?.sha256, usageHash);
  assert.equal(record.artifacts[0]?.byte_length, readFileSync(f.usage).byteLength);
  assert.equal(record.settlement_status, "pending_operator_review");
  verifyProviderBillingEvidenceArtifacts(record, resolve(f.root, "repo"));
});

test("rejects a non-exclusive provider key and incomplete billing artifacts", t => {
  const f = fixture(t);
  mkdirSync(resolve(f.root, "repo"));
  assert.throws(() => createProviderBillingEvidence({
    ...input(f.root, f.usage, f.statement), exclusiveKeyForRun: false
  }), /EVALUATION_BILLING_KEY_NOT_EXCLUSIVE/);
  assert.throws(() => createProviderBillingEvidence({
    ...input(f.root, f.usage, f.statement), artifacts: [{ kind: "usage_csv", path: f.usage }]
  }), /EVALUATION_BILLING_ARTIFACTS_INCOMPLETE/);
});

test("rejects symlinks and artifacts stored inside the source repository", t => {
  const f = fixture(t);
  const repo = resolve(f.root, "repo");
  mkdirSync(repo);
  const link = join(f.root, "statement-link.pdf");
  symlinkSync(f.statement, link);
  assert.throws(() => createProviderBillingEvidence({
    ...input(f.root, f.usage, link)
  }), /EVALUATION_BILLING_ARTIFACT_NOT_REGULAR_FILE/);
  const inside = join(repo, "usage.csv");
  writeFileSync(inside, "private billing bytes");
  assert.throws(() => createProviderBillingEvidence({
    ...input(f.root, inside, f.statement)
  }), /EVALUATION_BILLING_ARTIFACT_INSIDE_REPOSITORY/);
});

test("detects billing source files changed after evidence capture", t => {
  const f = fixture(t);
  const repo = resolve(f.root, "repo");
  mkdirSync(repo);
  const record = createProviderBillingEvidence(input(f.root, f.usage, f.statement));
  writeFileSync(f.usage, "changed after capture");
  assert.throws(() => verifyProviderBillingEvidenceArtifacts(record, repo),
    /EVALUATION_BILLING_ARTIFACT_CHANGED/);
});

test("rejects invalid time windows, timezone, and non-integer amounts", t => {
  const f = fixture(t);
  mkdirSync(resolve(f.root, "repo"));
  assert.throws(() => createProviderBillingEvidence({
    ...input(f.root, f.usage, f.statement), billingTimezone: "Not/A_Timezone"
  }), /EVALUATION_BILLING_TIMEZONE_INVALID/);
  assert.throws(() => createProviderBillingEvidence({
    ...input(f.root, f.usage, f.statement), actualCostMicros: 1.25
  }), /EVALUATION_BILLING_AMOUNT_INVALID/);
  assert.throws(() => createProviderBillingEvidence({
    ...input(f.root, f.usage, f.statement),
    usageWindowCompletedAt: "2026-12-22T23:59:59.000Z"
  }), /EVALUATION_BILLING_TIME_WINDOW_INVALID/);
});


test("rejects mutated billing metadata even when the source artifact bytes are unchanged", t => {
  const fixtureData = fixture(t);
  const repo = resolve(fixtureData.root, "repo");
  mkdirSync(repo);
  const record = createProviderBillingEvidence(input(fixtureData.root, fixtureData.usage, fixtureData.statement));
  assert.throws(() => verifyProviderBillingEvidenceArtifacts({
    ...record, actual_cost_micros: 9_999_999
  }, repo), /EVALUATION_BILLING_EVIDENCE_RECORD_INVALID/);
  assert.throws(() => verifyProviderBillingEvidenceArtifacts({
    ...record, key_fingerprint_sha256: "b".repeat(64)
  }, repo), /EVALUATION_BILLING_EVIDENCE_RECORD_INVALID/);
  assert.throws(() => verifyProviderBillingEvidenceArtifacts({
    ...record, billing_timezone: "Not/A_Timezone"
  }, repo), /EVALUATION_BILLING_EVIDENCE_RECORD_INVALID/);
  assert.throws(() => verifyProviderBillingEvidenceArtifacts({
    ...record, exclusive_key_for_run: false
  } as never, repo), /EVALUATION_BILLING_EVIDENCE_RECORD_INVALID/);
});

test("rejects duplicate, malformed, or missing artifact records during revalidation", t => {
  const fixtureData = fixture(t);
  const repo = resolve(fixtureData.root, "repo");
  mkdirSync(repo);
  const record = createProviderBillingEvidence(input(fixtureData.root, fixtureData.usage, fixtureData.statement));
  const duplicate = [record.artifacts[0]!, record.artifacts[0]!];
  assert.throws(() => verifyProviderBillingEvidenceArtifacts({
    ...record, artifacts: duplicate
  }, repo), /EVALUATION_BILLING_EVIDENCE_RECORD_INVALID/);
  assert.throws(() => verifyProviderBillingEvidenceArtifacts({
    ...record, artifacts: [record.artifacts[0]!]
  }, repo), /EVALUATION_BILLING_EVIDENCE_RECORD_INVALID/);
});
