import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createEvaluationRunPlan } from "../src/evaluation/runner.js";

test("execute rejects a modified benchmark prompt before reading credentials or making network requests", t => {
  const directory = mkdtempSync(join(tmpdir(), "guifen-eval-plan-integrity-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const datasetRaw = readFileSync(resolve(process.cwd(), "evaluation/agent-capability-baseline.v1.json"), "utf8");
  const plan = JSON.parse(JSON.stringify(createEvaluationRunPlan({
    datasetRaw,
    metadata: {
      coreCommitSha: "a".repeat(40),
      deploymentState: "isolated-test",
      provider: "synthetic",
      modelId: "fake-only",
      promptPolicyVersion: "test-v1",
      toolsMocked: true,
      runId: "tampered-plan-test"
    }
  }))) as { cases: Array<{ prompt: string }> };
  plan.cases[0]!.prompt = "A modified prompt that is not in the benchmark dataset.";
  writeFileSync(join(directory, "benchmark-dataset.json"), datasetRaw, { mode: 0o600 });
  writeFileSync(join(directory, "run-plan.json"), JSON.stringify(plan), { mode: 0o600 });

  const cli = resolve(process.cwd(), "dist/src/evaluation/cli.js");
  const result = spawnSync(process.execPath, [
    cli, "execute",
    "--dir", directory,
    "--config", join(directory, "missing-runner-config.json"),
    "--currency", "USD",
    "--budget-limit-micros", "1000000",
    "--per-step-reservation-micros", "1000"
  ], { encoding: "utf8" });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /EVALUATION_PLAN_DATASET_MISMATCH/);
  assert.doesNotMatch(result.stderr, /RUNNER_CONFIG/);
});
