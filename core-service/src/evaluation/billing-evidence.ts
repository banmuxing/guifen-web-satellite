import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

export type BillingCurrency = "CNY" | "USD";
export type BillingArtifactKind = "usage_csv" | "official_statement";

export interface BillingArtifactInput {
  readonly kind: BillingArtifactKind;
  readonly path: string;
}

export interface BillingArtifactRecord {
  readonly kind: BillingArtifactKind;
  readonly path: string;
  readonly sha256: string;
  readonly byte_length: number;
}

export interface ProviderBillingEvidenceRecord {
  readonly schema_version: "1.0.0";
  readonly evidence_id: string;
  readonly run_id: string;
  readonly provider: string;
  readonly key_fingerprint_sha256: string;
  readonly currency: BillingCurrency;
  readonly actual_cost_micros: number;
  readonly billing_timezone: string;
  readonly usage_window_started_at: string;
  readonly usage_window_completed_at: string;
  readonly exported_at: string;
  readonly exclusive_key_for_run: true;
  readonly artifacts: readonly BillingArtifactRecord[];
  readonly settlement_status: "pending_operator_review";
  readonly created_at: string;
}

function validIso(value: string): boolean {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
}

function validateTimezone(value: string): void {
  try { new Intl.DateTimeFormat("en-US", { timeZone: value }).format(0); }
  catch { throw new Error("EVALUATION_BILLING_TIMEZONE_INVALID"); }
}

function artifactRecord(input: BillingArtifactInput, repositoryRoot: string): BillingArtifactRecord {
  if (input.kind !== "usage_csv" && input.kind !== "official_statement") {
    throw new Error("EVALUATION_BILLING_ARTIFACT_KIND_INVALID");
  }
  if (typeof input.path !== "string" || !isAbsolute(input.path)) {
    throw new Error("EVALUATION_BILLING_ARTIFACT_PATH_INVALID");
  }
  const requested = resolve(input.path);
  const stat = lstatSync(requested);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0) {
    throw new Error("EVALUATION_BILLING_ARTIFACT_NOT_REGULAR_FILE");
  }
  const canonical = realpathSync(requested);
  const rel = relative(repositoryRoot, canonical);
  if (rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel))) {
    throw new Error("EVALUATION_BILLING_ARTIFACT_INSIDE_REPOSITORY");
  }
  const bytes = readFileSync(canonical);
  return {
    kind: input.kind,
    path: canonical,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    byte_length: bytes.byteLength
  };
}

/**
 * Records the exact bytes and operator-supplied amount from a provider export.
 * This deliberately does not claim that the provider cryptographically signed
 * the export or that the amount is independently verified. Review remains pending.
 */
export function createProviderBillingEvidence(input: {
  readonly runId: string;
  readonly provider: string;
  readonly keyFingerprintSha256: string;
  readonly currency: BillingCurrency;
  readonly actualCostMicros: number;
  readonly billingTimezone: string;
  readonly usageWindowStartedAt: string;
  readonly usageWindowCompletedAt: string;
  readonly exportedAt: string;
  readonly exclusiveKeyForRun: boolean;
  readonly artifacts: readonly BillingArtifactInput[];
  readonly repositoryRoot?: string;
  readonly now?: () => Date;
}): ProviderBillingEvidenceRecord {
  if (typeof input.runId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(input.runId) ||
      typeof input.provider !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(input.provider) ||
      !/^[a-f0-9]{64}$/i.test(input.keyFingerprintSha256)) {
    throw new Error("EVALUATION_BILLING_IDENTITY_INVALID");
  }
  if (input.currency !== "CNY" && input.currency !== "USD") {
    throw new Error("EVALUATION_BILLING_CURRENCY_INVALID");
  }
  if (!Number.isSafeInteger(input.actualCostMicros) || input.actualCostMicros < 0) {
    throw new Error("EVALUATION_BILLING_AMOUNT_INVALID");
  }
  validateTimezone(input.billingTimezone);
  if (!validIso(input.usageWindowStartedAt) || !validIso(input.usageWindowCompletedAt) ||
      !validIso(input.exportedAt) ||
      Date.parse(input.usageWindowCompletedAt) <= Date.parse(input.usageWindowStartedAt) ||
      Date.parse(input.exportedAt) < Date.parse(input.usageWindowCompletedAt)) {
    throw new Error("EVALUATION_BILLING_TIME_WINDOW_INVALID");
  }
  if (input.exclusiveKeyForRun !== true) {
    throw new Error("EVALUATION_BILLING_KEY_NOT_EXCLUSIVE");
  }
  if (!Array.isArray(input.artifacts) ||
      !input.artifacts.some(item => item.kind === "usage_csv") ||
      !input.artifacts.some(item => item.kind === "official_statement")) {
    throw new Error("EVALUATION_BILLING_ARTIFACTS_INCOMPLETE");
  }
  const repositoryRoot = realpathSync(resolve(input.repositoryRoot ?? process.cwd()));
  const artifacts = input.artifacts.map(item => artifactRecord(item, repositoryRoot));
  if (new Set(artifacts.map(item => item.kind)).size !== artifacts.length ||
      new Set(artifacts.map(item => item.path)).size !== artifacts.length) {
    throw new Error("EVALUATION_BILLING_ARTIFACT_DUPLICATE");
  }
  const now = input.now?.() ?? new Date();
  if (!Number.isFinite(now.getTime())) throw new Error("EVALUATION_BILLING_CLOCK_INVALID");
  return {
    schema_version: "1.0.0",
    evidence_id: randomUUID(),
    run_id: input.runId,
    provider: input.provider,
    key_fingerprint_sha256: input.keyFingerprintSha256.toLowerCase(),
    currency: input.currency,
    actual_cost_micros: input.actualCostMicros,
    billing_timezone: input.billingTimezone,
    usage_window_started_at: input.usageWindowStartedAt,
    usage_window_completed_at: input.usageWindowCompletedAt,
    exported_at: input.exportedAt,
    exclusive_key_for_run: true,
    artifacts,
    settlement_status: "pending_operator_review",
    created_at: now.toISOString()
  };
}

/** Re-hash source files immediately before any settlement decision. */
export function verifyProviderBillingEvidenceArtifacts(
  record: ProviderBillingEvidenceRecord,
  repositoryRoot = process.cwd()
): void {
  if (record.schema_version !== "1.0.0" ||
      record.settlement_status !== "pending_operator_review" ||
      !Array.isArray(record.artifacts) || record.artifacts.length !== 2) {
    throw new Error("EVALUATION_BILLING_EVIDENCE_RECORD_INVALID");
  }
  const root = realpathSync(resolve(repositoryRoot));
  for (const artifact of record.artifacts) {
    const current = artifactRecord({ kind: artifact.kind, path: artifact.path }, root);
    if (current.sha256 !== artifact.sha256 || current.byte_length !== artifact.byte_length) {
      throw new Error("EVALUATION_BILLING_ARTIFACT_CHANGED");
    }
  }
}
