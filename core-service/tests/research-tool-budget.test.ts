import assert from "node:assert/strict";
import test from "node:test";
import { ResearchToolResultBudget } from "../src/cognition/research-tool-budget.js";

test("keeps successful tool results inside the shared budget and marks oversized results", () => {
  const budget = new ResearchToolResultBudget(2_000, 4);
  const small = JSON.stringify({ ok: true, text: "short" });
  const first = budget.append("web_search", small);
  assert.equal(first.content, small);
  assert.equal(first.truncated, false);

  const oversized = budget.append("read_public_page", "x".repeat(1_500));
  assert.equal(oversized.truncated, true);
  assert.match(oversized.content, /TOOL_OUTPUT_TOO_LARGE/);
  assert.ok(budget.totalCharacters <= 2_000);
});

test("reserves enough room for explicit error markers across the maximum tool calls", () => {
  const budget = new ResearchToolResultBudget(1_000, 4);
  const results = Array.from({ length: 4 }, (_, index) =>
    budget.append("read_public_page", "z".repeat(1_500 + index))
  );
  assert.ok(results.every(result => result.truncated));
  assert.ok(budget.totalCharacters <= 1_000);
  assert.ok(results.every(result => result.content.length <= 384));
});
