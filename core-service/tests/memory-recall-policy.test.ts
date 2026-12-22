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

  it("splits multi-part requests into a bounded set of distinct queries", () => {
    const plan = buildMemoryRecallPlan("项目进度？之前决定了什么？还有哪些待办？");
    assert.equal(plan.queries.length, 3);
    assert.equal(new Set(plan.queries).size, 3);
    assert.equal(plan.continuityIntent, true);
  });

  it("rejects oversized input instead of silently changing the query", () => {
    assert.throws(() => buildMemoryRecallPlan("字".repeat(201)), /MEMORY_INVALID_SEARCH_QUERY/);
  });
});
