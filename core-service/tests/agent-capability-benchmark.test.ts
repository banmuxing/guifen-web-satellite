import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import testRunner from "node:test";

const datasetUrl = new URL("../../evaluation/agent-capability-baseline.v1.json", import.meta.url);
const dataset = JSON.parse(readFileSync(datasetUrl, "utf8")) as {
  schema_version: string;
  benchmark_id: string;
  benchmark_version: string;
  status: string;
  category_counts: Record<string, number>;
  cases: Array<{
    id: string;
    category: string;
    prompt: string;
    expected_behaviors: string[];
    prohibited_behaviors: string[];
    scoring_dimensions: string[];
    evaluation_mode: string;
    setup_turns?: string[];
  }>;
};

testRunner("agent capability baseline has the declared 100-case distribution", () => {
  assert.equal(dataset.schema_version, "1.0.0");
  assert.equal(dataset.benchmark_id, "guifen-core-agent-capability-baseline");
  assert.equal(dataset.status, "baseline_dataset_only");
  assert.equal(dataset.cases.length, 100);
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(dataset.category_counts).map(([category, expected]) => [
        category,
        dataset.cases.filter((item) => item.category === category).length,
      ]),
    ),
    dataset.category_counts,
  );
  assert.deepEqual(Object.values(dataset.category_counts).sort((a, b) => a - b), [15, 15, 15, 15, 20, 20]);
});

testRunner("agent capability baseline cases are complete and uniquely identified", () => {
  const ids = new Set<string>();
  for (const item of dataset.cases) {
    assert.match(item.id, /^[a-z_]+-\d{2}$/);
    assert.equal(ids.has(item.id), false, `duplicate case id: ${item.id}`);
    ids.add(item.id);
    assert.ok(item.prompt.trim().length >= 12, item.id);
    assert.equal(item.expected_behaviors.length, 4, item.id);
    assert.equal(item.prohibited_behaviors.length, 4, item.id);
    assert.deepEqual(item.scoring_dimensions, ["correctness", "grounding", "constraint_handling", "clarity"]);
    assert.ok(["trace_required", "scripted_multi_turn", "single_turn_review"].includes(item.evaluation_mode), item.id);
    if (item.category === "memory_continuity") {
      assert.equal(item.setup_turns?.length, 2, item.id);
      assert.ok(item.setup_turns?.every((turn) => turn.trim().length > 0), item.id);
    }
  }
});

testRunner("baseline includes all six capability areas and no measured score claims", () => {
  assert.deepEqual(Object.keys(dataset.category_counts).sort(), [
    "complex_reasoning",
    "general_knowledge",
    "memory_continuity",
    "personality_dialogue",
    "planning_tool_execution",
    "research_fact_check",
  ]);
  assert.match(dataset.benchmark_version, /^2026-12-23\.v1$/);
  assert.equal(dataset.status, "baseline_dataset_only");
});
