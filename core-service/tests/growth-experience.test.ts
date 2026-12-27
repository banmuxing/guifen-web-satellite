import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../src/database.js";
import { recordAutomaticGrowthExperience } from "../src/growth/growth-event.repository.js";

test("automatic Growth experience capture is idempotent, verified, and content-minimizing", () => {
  const database = openDatabase(":memory:");
  try {
    const now = new Date().toISOString();
    database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run("growth-principal", now);
    const input = {
      principalId: "growth-principal", subject: "模型调用异常",
      summary: "模型调用以 failed 结束（authentication_error / MODEL_AUTHENTICATION_ERROR）。",
      evidenceKind: "model_invocation" as const, evidenceRef: "invocation-123",
      details: { status: "failed", errorCode: "MODEL_AUTHENTICATION_ERROR" }
    };
    const first = recordAutomaticGrowthExperience(database, input);
    const second = recordAutomaticGrowthExperience(database, input);
    assert.equal(first, second);
    const event = database.prepare("SELECT verification_status, verified_by, origin, evidence_kind, evidence_ref, summary FROM growth_events WHERE id = ?")
      .get(first) as { verification_status: string; verified_by: string; origin: string; evidence_kind: string; evidence_ref: string; summary: string };
    assert.deepEqual(event, {
      verification_status: "system_verified", verified_by: "core-growth-verifier-v1",
      origin: "automatic", evidence_kind: "model_invocation", evidence_ref: "invocation-123",
      summary: input.summary
    });
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM growth_event_audits WHERE growth_event_id = ?").get(first) as { count: number }).count, 1);
    assert.equal(JSON.stringify(event).includes("private prompt"), false);
  } finally { database.close(); }
});
