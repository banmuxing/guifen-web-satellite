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
  readonly record_sha256: string;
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

function validIso(value: unknown): value is string {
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

function recordSha256(record: Omit<ProviderBillingEvidenceRecord, "record_sha256"> | ProviderBillingEvidenceRecord): string {
  const { record_sha256: _ignored, ...payload } = record as ProviderBillingEvidenceRecord;
  return createHash("sha256").update(JSON.stringify(payload), "utf8").digest("hex");
}

function validateEvidenceRecord(record: ProviderBillingEvidenceRecord): void {
  if (!record || typeof record !== "object" ||
      record.schema_version !== "1.0.0" ||
      typeof record.evidence_id !== "string" || !/^[0-9a-f-]{36}$/i.test(record.evidence_id) ||
      typeof record.record_sha256 !== "string" || !/^[a-f0-9]{64}$/.test(record.record_sha256) ||
      typeof record.run_id !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(record.run_id) ||
      typeof record.provider !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(record.provider) ||
      typeof record.key_fingerprint_sha256 !== "string" || !/^[a-f0-9]{64}$/.test(record.key_fingerprint_sha256) ||
      (record.currency !== "CNY" && record.currency !== "USD") ||
      !Number.isSafeInteger(record.actual_cost_micros) || record.actual_cost_micros < 0 ||
      record.exclusive_key_for_run !== true ||
      record.settlement_status !== "pending_operator_review" ||
      !validIso(record.usage_window_started_at) ||
      !validIso(record.usage_window_completed_at) ||
      !validIso(record.exported_at) || !validIso(record.created_at) ||
      Date.parse(record.usage_window_completed_at) <= Date.parse(record.usage_window_started_at) ||
      Date.parse(record.exported_at) < Date.parse(record.usage_window_completed_at) ||
      Date.parse(record.created_at) < Date.parse(record.exported_at) ||
      !Array.isArray(record.artifacts) || record.artifacts.length !== 2) {
    throw new Error("EVALUATION_BILLING_EVIDENCE_RECORD_INVALID");
  }
  try { validateTimezone(record.billing_timezone); }
  catch { throw new Error("EVALUATION_BILLING_EVIDENCE_RECORD_INVALID"); }
  const kinds = new Set<string>();
  const paths = new Set<string>();
  for (const artifact of record.artifacts) {
    if (!artifact || (artifact.kind !== "usage_csv" && artifact.kind !== "official_statement") ||
        typeof artifact.path !== "string" || !isAbsolute(artifact.path) ||
        typeof artifact.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(artifact.sha256) ||
        !Number.isSafeInteger(artifact.byte_length) || artifact.byte_length <= 0 ||
        kinds.has(artifact.kind) || paths.has(artifact.path)) {
      throw new Error("EVALUATION_BILLING_EVIDENCE_RECORD_INVALID");
    }
    kinds.add(artifact.kind);
    paths.add(artifact.path);
  }
  if (!kinds.has("usage_csv") || !kinds.has("official_statement")) {
    throw new Error("EVALUATION_BILLING_EVIDENCE_RECORD_INVALID");
  }
  if (record.record_sha256 !== recordSha256(record)) {
    throw new Error("EVALUATION_BILLING_EVIDENCE_RECORD_INVALID");
  }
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
  if (input.exclusiveKeyForRun !== true) throw new Error("EVALUATION_BILLING_KEY_NOT_EXCLUSIVE");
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
  if (!Number.isFinite(now.getTime()) || now.toISOString() < input.exportedAt) {
    throw new Error("EVALUATION_BILLING_CLOCK_INVALID");
  }
  const payload: Omit<ProviderBillingEvidenceRecord, "record_sha256"> = {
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
  const record: ProviderBillingEvidenceRecord = {
    ...payload,
    record_sha256: recordSha256(payload)
  };
  validateEvidenceRecord(record);
  return record;
}

/** Revalidate every record field and re-hash source files before a review decision. */
export function verifyProviderBillingEvidenceArtifacts(
  record: ProviderBillingEvidenceRecord,
  repositoryRoot = process.cwd()
): void {
  validateEvidenceRecord(record);
  const root = realpathSync(resolve(repositoryRoot));
  for (const artifact of record.artifacts) {
    const current = artifactRecord({ kind: artifact.kind, path: artifact.path }, root);
    if (current.path !== artifact.path || current.sha256 !== artifact.sha256 ||
        current.byte_length !== artifact.byte_length) {
      throw new Error("EVALUATION_BILLING_ARTIFACT_CHANGED");
    }
  }
}
