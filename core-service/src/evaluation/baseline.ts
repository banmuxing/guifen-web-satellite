import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEvaluationDataset } from "./runner.js";
import type { ExpectedEvaluationDataset } from "./run-record.validation.js";

export interface LoadedEvaluationBaseline {
  readonly raw: string;
  readonly snapshot: ExpectedEvaluationDataset;
}

export function loadEvaluationBaseline(): LoadedEvaluationBaseline {
  const path = fileURLToPath(new URL("../../../evaluation/agent-capability-baseline.v1.json", import.meta.url));
  const raw = readFileSync(path, "utf8");
  const dataset = parseEvaluationDataset(raw);
  return {
    raw,
    snapshot: {
      benchmarkVersion: dataset.benchmark_version,
      benchmarkSha256: createHash("sha256").update(raw, "utf8").digest("hex"),
      cases: dataset.cases.map(item => ({ id: item.id, category: item.category }))
    }
  };
}
