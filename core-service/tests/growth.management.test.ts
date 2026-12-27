import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { MemorySourceResolver } from "../src/memory/memory.source-resolver.js";

const EXPECTED_IDENTITY_V3_HASH = "07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad";

describe("Core growth provenance and frozen Identity V3", () => {
  it("preserves the exact approved Identity V3 canonical SHA-256", () => {
    const path = new URL("../../../docs/identity-v3-approved.json", import.meta.url);
    const document = JSON.parse(readFileSync(path, "utf8"));
    const actual = createHash("sha256").update(JSON.stringify(document), "utf8").digest("hex");
    assert.equal(actual, EXPECTED_IDENTITY_V3_HASH);
    assert.equal(document.identity.displayName, "桂芬儿");
    assert.equal(document.capabilityDisclosure.mustNotClaimUnperformedActions, true);
  });

  it("migrates growth event and memory source provenance tables without breaking foreign keys", () => {
    const database = openDatabase(":memory:");
    try {
      const versions = database.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as { version: number };
      assert.equal(versions.version, 34);
      const columns = database.pragma("table_info(memory_sources)") as Array<{ name: string }>;
      assert.ok(columns.some(column => column.name === "source_kind"));
      assert.ok(database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='growth_events'").get());
      assert.ok(database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='growth_event_audits'").get());
      assert.ok(database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='growth_event_memory_links'").get());
      assert.ok((database.pragma("table_info(growth_events)") as Array<{name:string}>).some(column => column.name === "origin"));
      assert.deepEqual(database.pragma("foreign_key_check"), []);
    } finally {
      database.close();
    }
  });

  it("resolves agent preferences only from a matching owned growth event", () => {
    const database = openDatabase(":memory:");
    try {
      const now = new Date().toISOString();
      database.prepare("INSERT INTO principals (id, created_at) VALUES (?, ?)").run("growth-principal", now);
      database.prepare("INSERT INTO growth_events (id, principal_id, event_type, subject, summary, evidence_kind, evidence_ref, verification_status, actor_type, occurred_at, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run("growth-event-1", "growth-principal", "preference_formed", "开源硬件", "形成对开源硬件的兴趣", "user_confirmation", "用户明确确认", "unverified", "agent", now, now);

      const resolver = new MemorySourceResolver(database);
      const source = {
        sourceKind: "agent_preference" as const,
        sourceType: "core_event" as const,
        sourceRef: "growth-event-1",
        sourceCapturedAt: now,
        extractionMethod: "growth-event"
      };
      assert.equal(resolver.resolve("growth-principal", source), "unverified");

      database.prepare("UPDATE growth_events SET verification_status='user_confirmed', verified_by='lan-admin', verified_at=? WHERE id=?")
        .run(now, "growth-event-1");
      assert.equal(resolver.resolve("growth-principal", source), "verified");

      assert.throws(
        () => resolver.resolve("growth-principal", { ...source, sourceKind: "agent_experience" }),
        /MEMORY_AGENT_SOURCE_SEMANTICS_MISMATCH/
      );
      assert.throws(
        () => resolver.resolve("another-principal", source),
        /MEMORY_AGENT_SOURCE_NOT_FOUND_OR_NOT_OWNED/
      );
      database.prepare("INSERT INTO growth_events (id, principal_id, event_type, subject, summary, evidence_kind, evidence_ref, verification_status, verified_by, verified_at, actor_type, occurred_at, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run("growth-event-viewpoint", "growth-principal", "viewpoint_changed", "开源协作", "依据新证据修正观点", "user_confirmation", "用户确认", "user_confirmed", "lan-admin", now, "agent", now, now);
      assert.equal(resolver.resolve("growth-principal", {
        ...source, sourceKind: "agent_viewpoint", sourceRef: "growth-event-viewpoint"
      }), "verified");
    } finally {
      database.close();
    }
  });
});
