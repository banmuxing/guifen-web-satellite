import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildMemoryRecallPlan } from "../src/cognition/memory-recall-policy.js";

describe("Memory recall policy", () => {
  it("prioritizes project and commitment memories for continuity requests", () => {
    const plan = buildMemoryRecallPlan("继续我们之前讨论的项目，进度做到哪了？");
    assert.equal(plan.continuityIntent, true);
    assert.deepEqual(plan.priorityMemoryTypes, ["project", "commitment"]);
    assert.equal(plan.queries[0], "继续我们之前讨论的项目，进度做到哪了？");
  });

  it("does not apply project prioritization to ordinary questions", () => {
    const plan = buildMemoryRecallPlan("什么是 SQLite FTS5？");
    assert.equal(plan.continuityIntent, false);
    assert.deepEqual(plan.priorityMemoryTypes, []);
  });

  it("prioritizes confirmed preference memories for explicit preference questions", () => {
    const plan = buildMemoryRecallPlan("我平时的偏好是什么？");
    assert.equal(plan.continuityIntent, false);
    assert.deepEqual(plan.priorityMemoryTypes, ["preference"]);
  });

  it("extracts structured identifiers from natural-language recall queries", () => {
    const plan = buildMemoryRecallPlan("我之前说的 PR #322 是负责什么的？");
    assert.equal(plan.continuityIntent, true);
    assert.ok(plan.queries.includes("#322"));
    assert.ok(plan.queries.includes("322"));
  });

  it("does not turn ordinary dates into broad memory search terms", () => {
    const plan = buildMemoryRecallPlan("2026年12月27日天气如何？");
    assert.equal(plan.queries.includes("2026"), false);
    assert.equal(plan.queries.includes("12"), false);
    assert.equal(plan.queries.includes("27"), false);
  });

  it("splits multi-part requests into a bounded set of distinct queries", () => {
    const plan = buildMemoryRecallPlan("项目进度？之前决定了什么？还有哪些待办？");
    assert.equal(plan.queries.length, 4);
    assert.equal(new Set(plan.queries).size, 4);
    assert.equal(plan.continuityIntent, true);
  });

  it("preserves bounded chunking for long messages", () => {
    const plan = buildMemoryRecallPlan("项目".repeat(300));
    assert.ok(plan.queries.length > 1);
    assert.ok(plan.queries.length <= 8);
    assert.ok(plan.queries.every(query => Array.from(query).length <= 200));
  });

  it("rejects input beyond the Dialogue message ceiling", () => {
    assert.throws(() => buildMemoryRecallPlan("字".repeat(32_001)), /MEMORY_INVALID_SEARCH_QUERY/);
  });
});
