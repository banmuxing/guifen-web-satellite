import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import {
  buildEvaluationRunRecord,
  compareEvaluationRunRecords,
  createEvaluationReviewTemplate,
  createEvaluationResponsesTemplate,
  createEvaluationRunPlan,
  parseEvaluationDataset
} from "./runner.js";
import type { EvaluationReview, EvaluationResponses, EvaluationRunPlan } from "./runner.js";

type Flags = Map<string, string>;

function parseFlags(args: readonly string[]): Flags {
  const flags = new Map<string, string>();
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]!;
    if (!token.startsWith("--") || token.length < 3) throw new Error("EVALUATION_ARGUMENT_INVALID");
    const key = token.slice(2);
    const value = args[index + 1];
    if (!value || value.startsWith("--") || flags.has(key)) throw new Error("EVALUATION_ARGUMENT_VALUE_INVALID");
    flags.set(key, value);
    index += 1;
  }
  return flags;
}

function required(flags: Flags, key: string): string {
  const value = flags.get(key);
  if (!value?.trim()) throw new Error("EVALUATION_ARGUMENT_REQUIRED_" + key.replace(/-/g, "_").toUpperCase());
  return value;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch {
    throw new Error("EVALUATION_INPUT_JSON_INVALID");
  }
}

function ensureOutsideRepository(pathValue: string): string {
  if (!isAbsolute(pathValue)) throw new Error("EVALUATION_PATH_MUST_BE_ABSOLUTE");
  const requested = resolve(pathValue);
  let canonical: string;
  try {
    if (existsSync(requested)) {
      canonical = realpathSync(requested);
    } else {
      const suffix = [basename(requested)];
      let ancestor = dirname(requested);
      while (!existsSync(ancestor)) {
        const parent = dirname(ancestor);
        if (parent === ancestor) throw new Error("EVALUATION_PATH_PARENT_MUST_EXIST");
        suffix.unshift(basename(ancestor));
        ancestor = parent;
      }
      canonical = resolve(realpathSync(ancestor), ...suffix);
    }
  } catch {
    throw new Error("EVALUATION_PATH_PARENT_MUST_EXIST");
  }
  const rel = relative(realpathSync(process.cwd()), canonical);
  const insideRepository = rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel));
  if (insideRepository) throw new Error("EVALUATION_ARTIFACTS_MUST_BE_OUTSIDE_REPOSITORY");
  return canonical;
}

function containsCredentialField(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsCredentialField);
  if (typeof value !== "object" || value === null) return false;
  return Object.entries(value).some(([key, nested]) =>
    /api[_-]?key|secret|password|credential|authorization|private[_-]?key/i.test(key) ||
    containsCredentialField(nested)
  );
}

function writeNew(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
}

function prepare(flags: Flags): void {
  const outputDir = ensureOutsideRepository(required(flags, "out-dir"));
  if (existsSync(outputDir) && readdirSync(outputDir).length > 0) {
    throw new Error("EVALUATION_OUTPUT_DIRECTORY_NOT_EMPTY");
  }
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  const datasetRaw = readFileSync(resolve(process.cwd(), "evaluation/agent-capability-baseline.v1.json"), "utf8");
  let modelSettings: unknown = {};
  if (flags.has("model-settings-json")) {
    try { modelSettings = JSON.parse(required(flags, "model-settings-json")) as unknown; }
    catch { throw new Error("EVALUATION_MODEL_SETTINGS_JSON_INVALID"); }
  }
  if (typeof modelSettings !== "object" || modelSettings === null || Array.isArray(modelSettings)) {
    throw new Error("EVALUATION_MODEL_SETTINGS_INVALID");
  }
  if (containsCredentialField(modelSettings)) throw new Error("EVALUATION_MODEL_SETTINGS_MUST_NOT_CONTAIN_CREDENTIALS");
  const toolsMocked = required(flags, "tools-mocked");
  if (toolsMocked !== "true" && toolsMocked !== "false") throw new Error("EVALUATION_TOOLS_MOCKED_INVALID");
  const routingMode = flags.get("routing-mode") ?? null;
  if (routingMode !== null && !["disabled", "automatic", "provider_pinned", "capability_pinned"].includes(routingMode)) {
    throw new Error("EVALUATION_ROUTING_MODE_INVALID");
  }
  const plan = createEvaluationRunPlan({
    datasetRaw,
    metadata: {
      coreCommitSha: required(flags, "core-commit-sha"),
      deploymentState: required(flags, "deployment-state"),
      provider: required(flags, "provider"),
      modelId: required(flags, "model-id"),
      modelSettings: modelSettings as Record<string, unknown>,
      routingPolicyVersion: flags.get("routing-policy-version") ?? null,
      routingMode: routingMode as EvaluationRunPlan["routing_mode"],
      promptPolicyVersion: required(flags, "prompt-policy-version"),
      environment: { node: process.version, platform: process.platform, arch: process.arch },
      toolsMocked: toolsMocked === "true"
    }
  });
  writeNew(resolve(outputDir, "run-plan.json"), plan);
  writeNew(resolve(outputDir, "responses.json"), createEvaluationResponsesTemplate(plan));
  writeNew(resolve(outputDir, "review.json"), createEvaluationReviewTemplate(plan));
  process.stdout.write(JSON.stringify({
    run_id: plan.run_id,
    benchmark_version: plan.benchmark_version,
    benchmark_sha256: plan.benchmark_sha256,
    case_count: plan.cases.length,
    output_directory: outputDir,
    next_step: "Execute each planned case in an isolated Core test environment, populate responses.json with private artifact references, then complete review.json."
  }, null, 2) + "\n");
}

function finalize(flags: Flags): void {
  const directory = ensureOutsideRepository(required(flags, "dir"));
  const plan = readJson(resolve(directory, "run-plan.json")) as EvaluationRunPlan;
  const responses = readJson(resolve(directory, "responses.json")) as EvaluationResponses;
  const review = readJson(resolve(directory, "review.json")) as EvaluationReview;
  const datasetRaw = readFileSync(resolve(process.cwd(), "evaluation/agent-capability-baseline.v1.json"), "utf8");
  const dataset = parseEvaluationDataset(datasetRaw);
  const datasetHash = createHash("sha256").update(datasetRaw, "utf8").digest("hex");
  if (plan.benchmark_sha256 !== datasetHash || plan.benchmark_version !== dataset.benchmark_version ||
      plan.cases.length !== dataset.cases.length ||
      plan.cases.some((item, index) => item.id !== dataset.cases[index]?.id || item.category !== dataset.cases[index]?.category)) {
    throw new Error("EVALUATION_PLAN_DATASET_MISMATCH");
  }
  const record = buildEvaluationRunRecord({ plan, responses, review, datasetRaw });
  writeNew(resolve(directory, "run-record.json"), record);
  process.stdout.write(JSON.stringify({
    run_id: record.run_id,
    status: record.status,
    overall_score: record.overall_score,
    hard_fail_count: record.hard_fail_count,
    output: resolve(directory, "run-record.json")
  }, null, 2) + "\n");
}

function compare(flags: Flags): void {
  const baselinePath = ensureOutsideRepository(required(flags, "baseline"));
  const candidatePath = ensureOutsideRepository(required(flags, "candidate"));
  const outputPath = ensureOutsideRepository(required(flags, "out"));
  const report = compareEvaluationRunRecords(
    readJson(baselinePath) as Record<string, unknown>,
    readJson(candidatePath) as Record<string, unknown>
  );
  writeNew(outputPath, report);
  process.stdout.write(JSON.stringify({ output: outputPath, baseline_run_id: report.baseline_run_id, candidate_run_id: report.candidate_run_id }, null, 2) + "\n");
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  const flags = parseFlags(args);
  if (command === "prepare") return prepare(flags);
  if (command === "finalize") return finalize(flags);
  if (command === "compare") return compare(flags);
  throw new Error("EVALUATION_COMMAND_INVALID");
}

main().catch(error => {
  const message = error instanceof Error && /^[A-Z0-9_,:-]{3,160}$/.test(error.message)
    ? error.message
    : "EVALUATION_CLI_FAILED";
  process.stderr.write(message + "\n");
  process.exitCode = 1;
});
