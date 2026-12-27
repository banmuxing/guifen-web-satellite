import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { CoreDatabase } from "../database.js";
import type { IdentityService } from "../identity/identity.service.js";
import type { MemoryRepository } from "../memory/memory.repository.js";
import { MEMORY_TYPES, type MemoryType } from "../memory/memory.types.js";
import type { MemoryDeletionLedger } from "../memory/memory.deletion-ledger.js";
import { normalizeGrowthCode } from "../growth/growth-event.repository.js";

const ADMIN_ACTOR = "lan-admin";
const GROWTH_AGENT_ID = "guifen";
const GROWTH_EVENT_TYPES = [
  "experience_recorded", "preference_formed", "preference_changed",
  "viewpoint_changed", "interest_explored", "activity_completed"
] as const;
const EVIDENCE_KINDS = [
  "dialogue_message", "model_invocation", "device_event",
  "external_record", "user_confirmation", "research_tool_execution", "memory_event"
] as const;

function integerParam(value: string): number | null {
  if (!/^[1-9][0-9]{0,5}$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function validDate(value: string): boolean {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function assertIdentityHash(identity: IdentityService, version: number, expectedHash: string): void {
  const record = identity.getVersion(version);
  if (!record) throw new Error("IDENTITY_VERSION_NOT_FOUND");
  if (!/^[a-f0-9]{64}$/.test(expectedHash) || record.contentHash !== expectedHash) {
    throw new Error("IDENTITY_CONTENT_HASH_CONFIRMATION_MISMATCH");
  }
}

function collectIdentityDiff(before: unknown, after: unknown, path = "$", output: Array<{ path: string; before: unknown; after: unknown }> = []): Array<{ path: string; before: unknown; after: unknown }> {
  if (JSON.stringify(before) === JSON.stringify(after) || output.length >= 300) return output;
  const beforeObject = before !== null && typeof before === "object" && !Array.isArray(before);
  const afterObject = after !== null && typeof after === "object" && !Array.isArray(after);
  if (beforeObject && afterObject) {
    const left = before as Record<string, unknown>;
    const right = after as Record<string, unknown>;
    for (const key of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
      collectIdentityDiff(left[key], right[key], path + "." + key, output);
      if (output.length >= 300) break;
    }
    return output;
  }
  output.push({ path, before, after });
  return output;
}

export function registerAdminGrowthRoutes(
  app: FastifyInstance,
  options: {
    database: CoreDatabase;
    identity: IdentityService;
    memories: MemoryRepository;
    deletionLedger: MemoryDeletionLedger;
  }
): void {
  const { database, identity, memories, deletionLedger } = options;

  // Identity is versioned and immutable. Every UI edit creates a new draft;
  // review and activation require the exact persisted SHA-256 and a typed phrase.
  app.get("/admin/api/identity", async () => ({
    current: identity.getCurrent(),
    versions: identity.listVersions(),
    events: identity.listEvents(200)
  }));

  app.get<{ Params: { version: string } }>("/admin/api/identity/:version", async (request, reply) => {
    const version = integerParam(request.params.version);
    if (!version) return reply.code(400).send({ error: "IDENTITY_VERSION_INVALID" });
    const record = identity.getVersion(version);
    if (!record) return reply.code(404).send({ error: "IDENTITY_VERSION_NOT_FOUND" });
    return { version: record, events: identity.listEvents(200).filter(event => event.versionId === record.id) };
  });

  app.post<{ Body: { document?: unknown; summary?: string; source?: string } }>("/admin/api/identity/drafts", {
    bodyLimit: 48 * 1024,
    schema: {
      body: {
        type: "object", additionalProperties: false,
        required: ["document", "summary"],
        properties: {
          document: { type: "object" },
          summary: { type: "string", minLength: 1, maxLength: 1000 }
        }
      }
    }
  }, async (request, reply) => {
    try {
      const version = identity.createDraft(request.body.document, request.body.summary!, "lan-admin-ui", ADMIN_ACTOR);
      return reply.code(201).send({ version });
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : "IDENTITY_DRAFT_REJECTED" });
    }
  });

  app.post<{ Params: { version: string }; Body: { expectedHash?: string; confirmation?: string } }>("/admin/api/identity/:version/review", {
    schema: { body: { type: "object", additionalProperties: false, required: ["expectedHash", "confirmation"], properties: {
      expectedHash: { type: "string", minLength: 64, maxLength: 64 },
      confirmation: { type: "string", minLength: 1, maxLength: 80 }
    } } }
  }, async (request, reply) => {
    const version = integerParam(request.params.version);
    if (!version) return reply.code(400).send({ error: "IDENTITY_VERSION_INVALID" });
    try {
      assertIdentityHash(identity, version, request.body.expectedHash!);
      if (request.body.confirmation !== "REVIEW v" + version) return reply.code(400).send({ error: "IDENTITY_REVIEW_CONFIRMATION_REQUIRED" });
      return { version: identity.submitForReview(version, ADMIN_ACTOR) };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : "IDENTITY_REVIEW_REJECTED" });
    }
  });

  app.post<{ Params: { version: string }; Body: { expectedHash?: string; confirmation?: string } }>("/admin/api/identity/:version/activate", {
    schema: { body: { type: "object", additionalProperties: false, required: ["expectedHash", "confirmation"], properties: {
      expectedHash: { type: "string", minLength: 64, maxLength: 64 },
      confirmation: { type: "string", minLength: 1, maxLength: 80 }
    } } }
  }, async (request, reply) => {
    const version = integerParam(request.params.version);
    if (!version) return reply.code(400).send({ error: "IDENTITY_VERSION_INVALID" });
    try {
      assertIdentityHash(identity, version, request.body.expectedHash!);
      if (request.body.confirmation !== "ACTIVATE v" + version) return reply.code(400).send({ error: "IDENTITY_ACTIVATION_CONFIRMATION_REQUIRED" });
      const result = identity.activate(version, ADMIN_ACTOR);
      if (result.contentHash !== request.body.expectedHash || identity.getCurrent()?.id !== result.id) {
        return reply.code(500).send({ error: "IDENTITY_ACTIVATION_READBACK_MISMATCH" });
      }
      return { version: result, current: identity.getCurrent() };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : "IDENTITY_ACTIVATION_REJECTED" });
    }
  });

  app.post<{ Params: { version: string }; Body: { expectedHash?: string; confirmation?: string } }>("/admin/api/identity/:version/rollback-draft", {
    schema: { body: { type: "object", additionalProperties: false, required: ["expectedHash", "confirmation"], properties: {
      expectedHash: { type: "string", minLength: 64, maxLength: 64 },
      confirmation: { type: "string", minLength: 1, maxLength: 100 }
    } } }
  }, async (request, reply) => {
    const version = integerParam(request.params.version);
    if (!version) return reply.code(400).send({ error: "IDENTITY_VERSION_INVALID" });
    try {
      assertIdentityHash(identity, version, request.body.expectedHash!);
      if (request.body.confirmation !== "ROLLBACK DRAFT FROM v" + version) return reply.code(400).send({ error: "IDENTITY_ROLLBACK_CONFIRMATION_REQUIRED" });
      return reply.code(201).send({ version: identity.createRollbackDraft(version, ADMIN_ACTOR) });
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : "IDENTITY_ROLLBACK_REJECTED" });
    }
  });

  app.get<{ Params: { from: string; to: string } }>("/admin/api/identity/diff/:from/:to", async (request, reply) => {
    const fromVersion = integerParam(request.params.from);
    const toVersion = integerParam(request.params.to);
    if (!fromVersion || !toVersion) return reply.code(400).send({ error: "IDENTITY_DIFF_VERSION_INVALID" });
    const before = identity.getVersion(fromVersion);
    const after = identity.getVersion(toVersion);
    if (!before || !after) return reply.code(404).send({ error: "IDENTITY_DIFF_VERSION_NOT_FOUND" });
    const changes = collectIdentityDiff(before.document, after.document);
    return { from: { version: before.version, hash: before.contentHash }, to: { version: after.version, hash: after.contentHash }, changes, truncated: changes.length >= 300 };
  });

  // Memory list and detail stay on the existing repository. A deleted record
  // can still be opened by ID to inspect its hash-chain deletion audit; body
  // and versions remain erased and are never reconstructed from the ledger.
  app.get<{ Querystring: { principalId?: string; limit?: string; status?: string; memoryType?: string } }>("/admin/api/memories", async (request, reply) => {
    const principalId = request.query.principalId ?? "";
    if (!principalId) return reply.code(400).send({ error: "MEMORY_PRINCIPAL_REQUIRED" });
    const limit = request.query.limit === undefined ? 100 : Number(request.query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) return reply.code(400).send({ error: "MEMORY_LIMIT_INVALID" });
    try {
      const items = memories.listMemories(principalId, limit)
        .filter(item => !request.query.status || item.status === request.query.status)
        .filter(item => !request.query.memoryType || item.memoryType === request.query.memoryType)
        .map(item => ({ item, currentVersion: memories.getMemory(principalId, item.id)?.currentVersion ?? null }));
      return { principalId, items, count: items.length };
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : "MEMORY_LIST_FAILED" });
    }
  });

  app.get<{ Params: { memoryId: string }; Querystring: { principalId?: string } }>("/admin/api/memories/:memoryId", async (request, reply) => {
    const principalId = request.query.principalId ?? "";
    if (!principalId) return reply.code(400).send({ error: "MEMORY_PRINCIPAL_REQUIRED" });
    try {
      const deletionAudit = deletionLedger.listMemoryAudit(principalId, request.params.memoryId);
      const memory = memories.getMemory(principalId, request.params.memoryId);
      if (!memory && deletionAudit.length === 0) return reply.code(404).send({ error: "MEMORY_NOT_FOUND" });
      if (!memory) return { memory: null, versions: [], events: [], deletionAudit, deleted: true };
      const versions = database.prepare(
        "SELECT id, version_no AS versionNo, content, confirmation_state AS confirmationState, confidence, importance, change_reason AS changeReason, actor_type AS actorType, actor_id AS actorId, recorded_at AS recordedAt FROM memory_versions WHERE principal_id = ? AND memory_id = ? ORDER BY version_no DESC"
      ).all(principalId, request.params.memoryId);
      const events = database.prepare(
        "SELECT id, event_type AS eventType, actor_type AS actorType, actor_id AS actorId, reason_code AS reasonCode, recorded_at AS recordedAt FROM memory_events WHERE principal_id = ? AND memory_id = ? ORDER BY recorded_at DESC, id DESC LIMIT 100"
      ).all(principalId, request.params.memoryId);
      return { memory, versions, events, deletionAudit, deleted: false };
    } catch (error) {
      return reply.code(503).send({ error: error instanceof Error ? error.message : "MEMORY_DETAIL_UNAVAILABLE" });
    }
  });

  app.post<{ Params: { memoryId: string }; Body: { principalId?: string; confirmation?: string } }>("/admin/api/memories/:memoryId/confirm", async (request, reply) => {
    const principalId = request.body.principalId ?? "";
    if (request.body.confirmation !== "CONFIRM MEMORY " + request.params.memoryId) return reply.code(400).send({ error: "MEMORY_CONFIRMATION_REQUIRED" });
    try {
      const result = memories.confirmMemory(principalId, request.params.memoryId, { principalId, actorType: "user", actorId: ADMIN_ACTOR });
      return { memory: result };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : "MEMORY_CONFIRM_FAILED" });
    }
  });

  app.patch<{ Params: { memoryId: string }; Body: { principalId?: string; content?: string; reason?: string; confirmation?: string } }>("/admin/api/memories/:memoryId", {
    bodyLimit: 24 * 1024,
    schema: { body: { type: "object", additionalProperties: false, required: ["principalId", "content", "reason", "confirmation"], properties: {
      principalId: { type: "string", minLength: 1, maxLength: 80 },
      content: { type: "string", minLength: 1, maxLength: 8000 },
      reason: { type: "string", minLength: 1, maxLength: 240 },
      confirmation: { type: "string", minLength: 1, maxLength: 120 }
    } } }
  }, async (request, reply) => {
    const principalId = request.body.principalId!;
    if (request.body.confirmation !== "CORRECT MEMORY " + request.params.memoryId) return reply.code(400).send({ error: "MEMORY_CORRECTION_CONFIRMATION_REQUIRED" });
    try {
      const now = new Date().toISOString();
      const result = memories.correctMemory({
        principalId, memoryId: request.params.memoryId, content: request.body.content!,
        changeReason: request.body.reason!,
        sources: [{
          sourceKind: "user_correction", sourceType: "core_event",
          sourceRef: "admin-correction:" + randomUUID(), sourceCapturedAt: now,
          extractionMethod: "core-admin-ui"
        }]
      }, { principalId, actorType: "user", actorId: ADMIN_ACTOR });
      return { memory: result };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : "MEMORY_CORRECTION_FAILED" });
    }
  });

  app.post<{ Params: { memoryId: string }; Body: { principalId?: string; confirmation?: string } }>("/admin/api/memories/:memoryId/retract", async (request, reply) => {
    const principalId = request.body.principalId ?? "";
    if (request.body.confirmation !== "RETRACT MEMORY " + request.params.memoryId) return reply.code(400).send({ error: "MEMORY_RETRACTION_CONFIRMATION_REQUIRED" });
    try {
      return { memory: memories.retractMemory(principalId, request.params.memoryId, { principalId, actorType: "user", actorId: ADMIN_ACTOR }) };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : "MEMORY_RETRACTION_FAILED" });
    }
  });

  app.delete<{ Params: { memoryId: string }; Body: { principalId?: string; reasonCode?: string; confirmation?: string } }>("/admin/api/memories/:memoryId", {
    schema: { body: { type: "object", additionalProperties: false, required: ["principalId", "reasonCode", "confirmation"], properties: {
      principalId: { type: "string", minLength: 1, maxLength: 80 },
      reasonCode: { type: "string", pattern: "^[A-Z0-9_]{1,80}$" },
      confirmation: { type: "string", minLength: 1, maxLength: 120 }
    } } }
  }, async (request, reply) => {
    const principalId = request.body.principalId!;
    if (request.body.confirmation !== "DELETE MEMORY " + request.params.memoryId) return reply.code(400).send({ error: "MEMORY_DELETE_CONFIRMATION_REQUIRED" });
    try {
      const result = memories.deleteMemory(principalId, request.params.memoryId, request.body.reasonCode!, { principalId, actorType: "user", actorId: ADMIN_ACTOR });
      return { result, deletionAudit: deletionLedger.listMemoryAudit(principalId, request.params.memoryId) };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : "MEMORY_DELETE_FAILED" });
    }
  });

  app.get<{ Querystring: { principalId?: string } }>("/admin/api/analytics", async (request, reply) => {
    const principalId = request.query.principalId || null;
    try {
      const wherePrincipal = principalId ? " WHERE principal_id = ?" : "";
      const args = principalId ? [principalId] : [];
      const grouped = (sql: string) => database.prepare(sql).all(...args);
      const memoryByStatus = grouped("SELECT status AS label, COUNT(*) AS count FROM memory_items" + wherePrincipal + " GROUP BY status ORDER BY status");
      const memoryByType = grouped("SELECT memory_type AS label, COUNT(*) AS count FROM memory_items" + wherePrincipal + " GROUP BY memory_type ORDER BY memory_type");
      const sourcesByKind = grouped("SELECT source_kind AS label, COUNT(*) AS count FROM memory_sources" + wherePrincipal + " GROUP BY source_kind ORDER BY source_kind");
      const sourcesByValidation = grouped("SELECT validation_status AS label, COUNT(*) AS count FROM memory_sources" + wherePrincipal + " GROUP BY validation_status ORDER BY validation_status");
      const growthByType = grouped("SELECT event_type AS label, COUNT(*) AS count FROM growth_events" + wherePrincipal + " GROUP BY event_type ORDER BY event_type");
      const growthByVerification = grouped("SELECT verification_status AS label, COUNT(*) AS count FROM growth_events" + wherePrincipal + " GROUP BY verification_status ORDER BY verification_status");
      const dialogueByStatus = grouped("SELECT status AS label, COUNT(*) AS count FROM dialogue_turns" + wherePrincipal + " GROUP BY status ORDER BY status");
      const model = database.prepare(
        "SELECT COUNT(*) AS invocations, SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed, SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed, SUM(input_tokens) AS inputTokens, COUNT(input_tokens) AS inputTokensKnown, COUNT(*) - COUNT(input_tokens) AS inputTokensUnknown, SUM(output_tokens) AS outputTokens, COUNT(output_tokens) AS outputTokensKnown, COUNT(*) - COUNT(output_tokens) AS outputTokensUnknown, SUM(total_tokens) AS totalTokens, COUNT(total_tokens) AS totalTokensKnown, COUNT(*) - COUNT(total_tokens) AS totalTokensUnknown, AVG(duration_ms) AS averageDurationMs FROM model_invocations" + wherePrincipal
      ).get(...args);
      const identityByStatus = database.prepare("SELECT status AS label, COUNT(*) AS count FROM identity_versions GROUP BY status ORDER BY status").all();
      const devices = database.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN revoked_at IS NULL AND expires_at > ? THEN 1 ELSE 0 END) AS active FROM device_tokens" + (principalId ? " WHERE principal_id = ?" : ""))
        .get(...(principalId ? [new Date().toISOString(), principalId] : [new Date().toISOString()]));
      const ledger = deletionLedger.getStatus();
      const scopedTombstones = principalId
        ? database.prepare("SELECT SUM(CASE WHEN released_at IS NULL THEN 1 ELSE 0 END) AS active, SUM(CASE WHEN released_at IS NOT NULL THEN 1 ELSE 0 END) AS released FROM memory_deletion_tombstones WHERE principal_id = ?").get(principalId) as { active: number | null; released: number | null }
        : null;
      return {
        scope: { principalId },
        identity: { byStatus: identityByStatus },
        memory: { byStatus: memoryByStatus, byType: memoryByType, sourcesByKind, sourcesByValidation },
        growth: { byType: growthByType, byVerification: growthByVerification },
        dialogue: { byStatus: dialogueByStatus },
        model,
        devices,
        deletionLedger: {
          sequence: ledger.sequence, totalEntries: ledger.totalEntries,
          activeTombstones: scopedTombstones ? (scopedTombstones.active ?? 0) : ledger.activeTombstones,
          releasedTombstones: scopedTombstones ? (scopedTombstones.released ?? 0) : ledger.releasedTombstones
        },
        metricPolicy: "仅统计 Core 已持久化的真实记录；不计算或生成成长评分。"
      };
    } catch (error) {
      return reply.code(503).send({ error: error instanceof Error ? error.message : "ANALYTICS_UNAVAILABLE" });
    }
  });

  app.get<{ Querystring: { principalId?: string; limit?: string } }>("/admin/api/timeline", async (request, reply) => {
    const principalId = request.query.principalId || null;
    const limit = request.query.limit === undefined ? 100 : Number(request.query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) return reply.code(400).send({ error: "TIMELINE_LIMIT_INVALID" });
    try {
      const events: Array<Record<string, unknown> & { occurredAt: string }> = [];
      const add = (rows: Array<Record<string, unknown>>, domain: string, map: (row: Record<string, unknown>) => Record<string, unknown> & { occurredAt: string }) => {
        for (const row of rows) {
          const mapped = map(row);
          events.push({
            ...mapped,
            eventId: domain + ":" + String(mapped.eventId ?? ""),
            schemaVersion: 1,
            sourceDomain: domain,
            evidenceRefs: Array.isArray(mapped.evidenceRefs) ? mapped.evidenceRefs : [],
            visibility: "admin_only",
            redactionState: mapped.redactionState ?? "none"
          });
        }
      };
      const identityRows = database.prepare("SELECT id, version_id, event_type, actor, summary, created_at FROM identity_events ORDER BY created_at DESC, id DESC LIMIT 200").all() as Array<Record<string, unknown>>;
      add(identityRows, "identity", row => ({ eventId: row.id, sourceRecordId: row.version_id, eventType: "identity." + row.event_type, principalId: null, actorType: "admin", actorId: row.actor, summary: row.summary, occurredAt: String(row.created_at), recordedAt: row.created_at }));
      const scoped = principalId ? " WHERE principal_id = ?" : "";
      const args = principalId ? [principalId] : [];
      const memoryRows = database.prepare("SELECT id, principal_id, memory_id, event_type, actor_type, actor_id, reason_code, recorded_at FROM memory_events" + scoped + " ORDER BY recorded_at DESC, id DESC LIMIT 200").all(...args) as Array<Record<string, unknown>>;
      add(memoryRows, "memory", row => ({ eventId: row.id, sourceRecordId: row.memory_id, principalId: row.principal_id, eventType: "memory." + row.event_type, actorType: row.actor_type, actorId: row.actor_id, summary: String(row.reason_code), occurredAt: String(row.recorded_at), recordedAt: row.recorded_at }));
      const deletionRows = deletionLedger.listRecentAudit(200)
        .filter(row => !principalId || row.principalId === principalId)
        .map(row => ({
          id: "ledger-" + row.sequence,
          principal_id: row.principalId,
          memory_id: row.memoryId,
          event_type: row.eventType,
          actor_type: row.actorType,
          actor_id: row.actorId,
          reason_code: row.reasonCode,
          recorded_at: row.recordedAt,
          tombstone_count: row.tombstoneCount,
          entry_hash: row.entryHash
        }));
      add(deletionRows, "memory_deletion_ledger", row => ({
        eventId: row.id, sourceRecordId: row.memory_id, principalId: row.principal_id,
        eventType: "memory." + (row.event_type === "delete" ? "deleted" : "suppression_released"),
        actorType: row.actor_type, actorId: row.actor_id,
        summary: String(row.reason_code) + " · tombstones=" + String(row.tombstone_count),
        auditHash: row.entry_hash, redactionState: row.event_type === "delete" ? "body_erased" : "none", occurredAt: String(row.recorded_at), recordedAt: row.recorded_at
      }));
      const deviceRows = database.prepare("SELECT id, principal_id, device_id, event_type, actor_type, actor_id, reason_code, recorded_at FROM device_events" + scoped + " ORDER BY recorded_at DESC, id DESC LIMIT 200").all(...args) as Array<Record<string, unknown>>;
      add(deviceRows, "device", row => ({ eventId: row.id, sourceRecordId: row.device_id, principalId: row.principal_id, eventType: "device." + row.event_type, actorType: row.actor_type, actorId: row.actor_id, summary: String(row.reason_code), occurredAt: String(row.recorded_at), recordedAt: row.recorded_at }));
      const turnRows = database.prepare("SELECT id, principal_id, status, error_code, created_at, updated_at, completed_at FROM dialogue_turns" + scoped + " ORDER BY updated_at DESC, id DESC LIMIT 200").all(...args) as Array<Record<string, unknown>>;
      add(turnRows, "dialogue", row => ({ eventId: row.id, sourceRecordId: row.id, principalId: row.principal_id, eventType: "dialogue.turn_" + row.status, actorType: "system", actorId: null, summary: row.error_code ? String(row.error_code) : "对话轮次状态：" + String(row.status), occurredAt: String(row.completed_at || row.updated_at || row.created_at), recordedAt: row.updated_at }));
      const modelRows = database.prepare("SELECT id, principal_id, status, provider, model, total_tokens, duration_ms, error_code, created_at, completed_at FROM model_invocations" + scoped + " ORDER BY created_at DESC, id DESC LIMIT 200").all(...args) as Array<Record<string, unknown>>;
      add(modelRows, "model", row => ({ eventId: row.id, sourceRecordId: row.id, principalId: row.principal_id, eventType: "model.invocation_" + row.status, actorType: "system", actorId: null, summary: [row.provider, row.model, row.error_code].filter(Boolean).join(" · ") || "模型调用", metrics: { totalTokens: row.total_tokens, durationMs: row.duration_ms }, occurredAt: String(row.completed_at || row.created_at), recordedAt: row.created_at }));
      const growthRows = database.prepare("SELECT id, principal_id, event_type, subject, summary, evidence_kind, evidence_ref, evidence_locator, verification_status, actor_type, actor_id, occurred_at, recorded_at, origin FROM growth_events" + scoped + " ORDER BY occurred_at DESC, id DESC LIMIT 200").all(...args) as Array<Record<string, unknown>>;
      add(growthRows, "growth", row => ({ eventId: row.id, sourceRecordId: row.id, principalId: row.principal_id, eventType: "growth." + row.event_type, actorType: row.actor_type, actorId: row.actor_id, subject: row.subject, summary: row.summary, evidenceRefs: [{ kind: row.evidence_kind, ref: row.evidence_ref, locator: row.evidence_locator }], verificationStatus: row.verification_status, origin: row.origin, occurredAt: String(row.occurred_at), recordedAt: row.recorded_at }));
      const growthAuditRows = database.prepare("SELECT id, growth_event_id, principal_id, action, actor_type, actor_id, summary, recorded_at FROM growth_event_audits" + scoped + " ORDER BY recorded_at DESC, id DESC LIMIT 200").all(...args) as Array<Record<string, unknown>>;
      add(growthAuditRows, "growth_audit", row => ({ eventId: row.id, sourceRecordId: row.growth_event_id, principalId: row.principal_id, eventType: "growth_event." + row.action, actorType: row.actor_type, actorId: row.actor_id, summary: row.summary, occurredAt: String(row.recorded_at), recordedAt: row.recorded_at }));
      events.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || String(b.eventId).localeCompare(String(a.eventId)));
      return { schemaVersion: 1, events: events.slice(0, limit), count: Math.min(events.length, limit), scope: { principalId } };
    } catch (error) {
      return reply.code(503).send({ error: error instanceof Error ? error.message : "TIMELINE_UNAVAILABLE" });
    }
  });

  app.post<{ Body: {
    principalId?: string; eventType?: string; subject?: string; summary?: string;
    details?: unknown; evidenceKind?: string; evidenceRef?: string;
    evidenceLocator?: string | null; occurredAt?: string;
  } }>("/admin/api/growth-events", {
    bodyLimit: 16 * 1024,
    schema: { body: { type: "object", additionalProperties: false,
      required: ["principalId", "eventType", "subject", "summary", "evidenceKind", "evidenceRef", "occurredAt"],
      properties: {
        principalId: { type: "string", minLength: 1, maxLength: 80 },
        eventType: { type: "string", enum: [...GROWTH_EVENT_TYPES] },
        subject: { type: "string", minLength: 1, maxLength: 200 },
        summary: { type: "string", minLength: 1, maxLength: 2000 },
        details: { type: "object", additionalProperties: true },
        evidenceKind: { type: "string", enum: [...EVIDENCE_KINDS] },
        evidenceRef: { type: "string", minLength: 1, maxLength: 2048 },
        evidenceLocator: { type: ["string", "null"], maxLength: 2048 },
        occurredAt: { type: "string", minLength: 1, maxLength: 40 }
      }
    } }
  }, async (request, reply) => {
    const body = request.body;
    if (!validDate(body.occurredAt!)) return reply.code(400).send({ error: "GROWTH_EVENT_DATE_INVALID" });
    const exists = database.prepare("SELECT 1 AS found FROM principals WHERE id = ?").get(body.principalId!);
    if (!exists) return reply.code(404).send({ error: "CORE_PRINCIPAL_NOT_FOUND" });
    const id = randomUUID();
    const now = new Date().toISOString();
    const details = body.details ?? {};
    database.transaction(() => {
      database.prepare("INSERT INTO growth_events (id, principal_id, event_type, subject, summary, details_json, evidence_kind, evidence_ref, evidence_locator, verification_status, actor_type, actor_id, occurred_at, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unverified', 'agent', ?, ?, ?)")
        .run(id, body.principalId!, body.eventType!, body.subject!, body.summary!, JSON.stringify(details), body.evidenceKind!, body.evidenceRef!, body.evidenceLocator ?? null, GROWTH_AGENT_ID, body.occurredAt!, now);
      database.prepare("INSERT INTO growth_event_audits (id, growth_event_id, principal_id, action, actor_type, actor_id, summary, recorded_at) VALUES (?, ?, ?, 'created', 'user', ?, ?, ?)")
        .run(randomUUID(), id, body.principalId!, ADMIN_ACTOR, "管理员登记成长事件；证据待核实。", now);
    })();
    return reply.code(201).send({ event: { id, principalId: body.principalId, eventType: body.eventType, subject: body.subject, summary: body.summary, evidenceKind: body.evidenceKind, evidenceRef: body.evidenceRef, verificationStatus: "unverified", occurredAt: body.occurredAt, recordedAt: now } });
  });

  app.get<{ Querystring: { principalId?: string; verificationStatus?: string; eventType?: string; limit?: string } }>("/admin/api/growth-events", async (request, reply) => {
    const limit = request.query.limit === undefined ? 100 : Number(request.query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) return reply.code(400).send({ error: "GROWTH_EVENT_LIMIT_INVALID" });
    const clauses: string[] = [];
    const args: Array<string | number> = [];
    if (request.query.principalId) { clauses.push("principal_id = ?"); args.push(request.query.principalId); }
    if (request.query.verificationStatus) { clauses.push("verification_status = ?"); args.push(request.query.verificationStatus); }
    if (request.query.eventType) { clauses.push("event_type = ?"); args.push(request.query.eventType); }
    const where = clauses.length ? " WHERE " + clauses.join(" AND ") : "";
    const rows = database.prepare("SELECT id, principal_id AS principalId, event_type AS eventType, subject, summary, details_json AS detailsJson, evidence_kind AS evidenceKind, evidence_ref AS evidenceRef, evidence_locator AS evidenceLocator, verification_status AS verificationStatus, verified_by AS verifiedBy, verified_at AS verifiedAt, actor_type AS actorType, actor_id AS actorId, occurred_at AS occurredAt, recorded_at AS recordedAt, origin FROM growth_events" + where + " ORDER BY occurred_at DESC, id DESC LIMIT ?").all(...args, limit);
    return { events: rows, count: rows.length };
  });

  app.post<{ Params: { eventId: string }; Body: { confirmation?: string } }>("/admin/api/growth-events/:eventId/verify", {
    schema: { body: { type: "object", additionalProperties: false, required: ["confirmation"], properties: { confirmation: { type: "string", minLength: 1, maxLength: 160 } } } }
  }, async (request, reply) => {
    const event = database.prepare("SELECT id, principal_id, event_type, evidence_kind, evidence_ref, evidence_locator FROM growth_events WHERE id = ? AND verification_status = 'unverified'").get(request.params.eventId) as { id: string; principal_id: string; event_type: string; evidence_kind: string; evidence_ref: string; evidence_locator: string | null } | undefined;
    if (!event) return reply.code(404).send({ error: "GROWTH_EVENT_NOT_FOUND_OR_ALREADY_VERIFIED" });
    let verificationStatus: "system_verified" | "user_confirmed";
    let auditSummary: string;
    const expected = "CONFIRM EVIDENCE FOR GROWTH EVENT " + request.params.eventId;
    const requireConfirmation = () => request.body.confirmation === expected;
    if (event.evidence_kind === "model_invocation") {
      const evidence = database.prepare("SELECT status, error_code FROM model_invocations WHERE id = ? AND principal_id = ?")
        .get(event.evidence_ref, event.principal_id) as { status: string; error_code: string | null } | undefined;
      if (!evidence) return reply.code(409).send({ error: "GROWTH_EVIDENCE_NOT_FOUND_OR_NOT_OWNED" });
      if (event.event_type !== "experience_recorded" || !["failed", "indeterminate"].includes(evidence.status)) {
        return reply.code(409).send({ error: "GROWTH_MODEL_EVIDENCE_OUTCOME_MISMATCH" });
      }
      verificationStatus = "system_verified";
      auditSummary = "已核验模型调用属于该 Principal，且数据库状态为 " + evidence.status + "；错误码=" + normalizeGrowthCode(evidence.error_code ?? "unknown") + "。";
    } else if (event.evidence_kind === "research_tool_execution") {
      const evidence = database.prepare(`
        SELECT execution.status, execution.tool_id, execution.error_code
        FROM research_tool_executions AS execution
        INNER JOIN model_invocations AS invocation ON invocation.id = execution.invocation_id
        WHERE execution.id = ? AND invocation.principal_id = ?
      `).get(event.evidence_ref, event.principal_id) as { status: string; tool_id: string; error_code: string | null } | undefined;
      if (!evidence) return reply.code(409).send({ error: "GROWTH_EVIDENCE_NOT_FOUND_OR_NOT_OWNED" });
      if (event.event_type !== "experience_recorded" || !["failed", "indeterminate"].includes(evidence.status)) {
        return reply.code(409).send({ error: "GROWTH_TOOL_EVIDENCE_OUTCOME_MISMATCH" });
      }
      verificationStatus = "system_verified";
      auditSummary = "已核验只读工具执行属于该 Principal，工具=" + evidence.tool_id + "，状态=" + evidence.status + "。";
    } else if (event.evidence_kind === "memory_event") {
      const evidence = database.prepare("SELECT event_type, actor_type FROM memory_events WHERE id = ? AND principal_id = ? AND memory_id IS NOT NULL")
        .get(event.evidence_ref, event.principal_id) as { event_type: string; actor_type: string } | undefined;
      if (!evidence) return reply.code(409).send({ error: "GROWTH_EVIDENCE_NOT_FOUND_OR_NOT_OWNED" });
      if (event.event_type !== "experience_recorded" || evidence.event_type !== "corrected" || evidence.actor_type !== "user") {
        return reply.code(409).send({ error: "GROWTH_MEMORY_EVIDENCE_OUTCOME_MISMATCH" });
      }
      verificationStatus = "user_confirmed";
      auditSummary = "已核验该 Principal 的用户记忆纠正事件；不读取或复制记忆正文。";
    } else if (event.evidence_kind === "dialogue_message") {
      const evidence = database.prepare(`
        SELECT m.id FROM dialogue_messages AS m
        INNER JOIN conversations AS c ON c.id = m.conversation_id
        INNER JOIN dialogue_turns AS t ON t.id = m.turn_id AND t.principal_id = c.principal_id
        WHERE m.id = ? AND c.principal_id = ? AND m.role = 'user' AND t.status = 'completed'
      `).get(event.evidence_ref, event.principal_id);
      if (!evidence) return reply.code(409).send({ error: "GROWTH_EVIDENCE_NOT_FOUND_OR_NOT_OWNED_OR_NOT_COMPLETED_USER_MESSAGE" });
      if (!requireConfirmation()) return reply.code(400).send({ error: "GROWTH_EVIDENCE_USER_CONFIRMATION_REQUIRED", requiredConfirmation: expected });
      verificationStatus = "user_confirmed";
      auditSummary = "用户确认该已完成对话中的原始用户消息支持成长事件；Core 未声称自动理解其语义。";
    } else if (event.evidence_kind === "device_event") {
      const evidence = database.prepare("SELECT id FROM device_events WHERE id = ? AND principal_id = ?").get(event.evidence_ref, event.principal_id);
      if (!evidence) return reply.code(409).send({ error: "GROWTH_EVIDENCE_NOT_FOUND_OR_NOT_OWNED" });
      if (!requireConfirmation()) return reply.code(400).send({ error: "GROWTH_EVIDENCE_USER_CONFIRMATION_REQUIRED", requiredConfirmation: expected });
      verificationStatus = "user_confirmed";
      auditSummary = "用户确认设备事件与成长事件的语义关系；Core 仅核验记录归属。";
    } else {
      if (!requireConfirmation()) return reply.code(400).send({ error: "GROWTH_EVIDENCE_USER_CONFIRMATION_REQUIRED", requiredConfirmation: expected });
      if (event.evidence_kind === "external_record" && (!event.evidence_locator || !/^https:\/\//i.test(event.evidence_locator))) return reply.code(400).send({ error: "GROWTH_EXTERNAL_EVIDENCE_LOCATOR_REQUIRED" });
      verificationStatus = "user_confirmed";
      auditSummary = "用户明确确认外部或人工证据；Core 未声称独立验证外部内容。";
    }
    const now = new Date().toISOString();
    const result = database.transaction(() => {
      const verifier = verificationStatus === "system_verified" ? "core-growth-verifier-v1" : ADMIN_ACTOR;
      const changed = database.prepare("UPDATE growth_events SET verification_status = ?, verified_by = ?, verified_at = ? WHERE id = ? AND verification_status = 'unverified'").run(verificationStatus, verifier, now, request.params.eventId);
      if (changed.changes !== 1) return false;
      database.prepare("INSERT INTO growth_event_audits (id, growth_event_id, principal_id, action, actor_type, actor_id, summary, recorded_at) VALUES (?, ?, ?, 'verified', 'user', ?, ?, ?)").run(randomUUID(), request.params.eventId, event.principal_id, ADMIN_ACTOR, auditSummary, now);
      return true;
    })();
    if (!result) return reply.code(409).send({ error: "GROWTH_EVENT_CONCURRENTLY_VERIFIED" });
    return { verified: true, verificationStatus, verifiedAt: now, auditSummary };
  });

  app.post<{ Params: { eventId: string }; Body: {
    principalId?: string; memoryType?: string; content?: string; importance?: number; confirmation?: string;
  } }>("/admin/api/growth-events/:eventId/propose-memory", {
    bodyLimit: 12 * 1024,
    schema: { body: { type: "object", additionalProperties: false,
      required: ["principalId", "memoryType", "content", "importance", "confirmation"],
      properties: {
        principalId: { type: "string", minLength: 1, maxLength: 80 },
        memoryType: { type: "string", enum: [...MEMORY_TYPES] },
        content: { type: "string", minLength: 1, maxLength: 8000 },
        importance: { type: "integer", minimum: 0, maximum: 100 },
        confirmation: { type: "string", minLength: 1, maxLength: 160 }
      }
    } }
  }, async (request, reply) => {
    const { principalId, memoryType, content, importance, confirmation } = request.body;
    if (typeof principalId !== "string" || typeof memoryType !== "string" ||
        typeof content !== "string" || typeof importance !== "number") {
      return reply.code(400).send({ error: "GROWTH_MEMORY_PROPOSAL_INVALID" });
    }
    const event = database.prepare(`
      SELECT id, principal_id, event_type, occurred_at, verification_status
      FROM growth_events WHERE id = ? AND principal_id = ?
    `).get(request.params.eventId, principalId) as {
      id: string; principal_id: string; event_type: string; occurred_at: string; verification_status: string;
    } | undefined;
    if (!event) return reply.code(404).send({ error: "GROWTH_EVENT_NOT_FOUND_OR_NOT_OWNED" });
    if (!["user_confirmed", "system_verified"].includes(event.verification_status)) {
      return reply.code(409).send({ error: "GROWTH_EVENT_MUST_BE_VERIFIED_BEFORE_MEMORY_PROPOSAL" });
    }
    const expected = "PROPOSE GROWTH MEMORY " + event.id;
    if (confirmation !== expected) return reply.code(400).send({ error: "GROWTH_MEMORY_PROPOSAL_CONFIRMATION_REQUIRED", requiredConfirmation: expected });
    if (!(MEMORY_TYPES as readonly string[]).includes(String(memoryType)) || !content?.trim()) {
      return reply.code(400).send({ error: "GROWTH_MEMORY_PROPOSAL_INVALID" });
    }
    const sourceKind = event.event_type === "preference_formed" || event.event_type === "preference_changed"
      ? "agent_preference" as const
      : event.event_type === "viewpoint_changed"
        ? "agent_viewpoint" as const
        : "agent_experience" as const;
    try {
      const result = database.transaction(() => {
        const existing = database.prepare("SELECT memory_id FROM growth_event_memory_links WHERE principal_id = ? AND growth_event_id = ?")
          .get(principalId, event.id) as { memory_id: string } | undefined;
        if (existing) throw new Error("GROWTH_EVENT_MEMORY_ALREADY_LINKED");
        const now = new Date().toISOString();
        const memory = memories.createProposedMemory({
          principalId, memoryType: memoryType as MemoryType, sensitivity: "ordinary",
          content: content!.trim(), confidence: 0.7, importance: importance!,
          changeReason: "GROWTH_EVENT_REVIEWED_PROPOSAL",
          sources: [{
            sourceKind, sourceType: "core_event", sourceRef: event.id,
            sourceOccurredAt: event.occurred_at, sourceCapturedAt: now,
            extractionMethod: "growth-memory-v1"
          }]
        }, { principalId, actorType: "system", actorId: "growth-memory-v1" });
        database.prepare(`
          INSERT INTO growth_event_memory_links
            (id, principal_id, growth_event_id, memory_id, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, 'proposed', ?, ?)
        `).run(randomUUID(), principalId, event.id, memory.item.id, now, now);
        database.prepare(`
          INSERT INTO growth_event_audits
            (id, growth_event_id, principal_id, action, actor_type, actor_id, summary, recorded_at)
          VALUES (?, ?, ?, 'memory_proposed', 'user', ?, ?, ?)
        `).run(randomUUID(), event.id, principalId, ADMIN_ACTOR,
          "用户基于已核验成长事件提交记忆提案；提案仍为 proposed/unconfirmed，尚未进入记忆召回。", now);
        return memory;
      })();
      return reply.code(201).send({ memory: result, status: "proposed_unconfirmed" });
    } catch (error) {
      const code = error instanceof Error ? error.message : "GROWTH_MEMORY_PROPOSAL_FAILED";
      if (code === "GROWTH_EVENT_MEMORY_ALREADY_LINKED") return reply.code(409).send({ error: code });
      if (code.startsWith("MEMORY_") || code.startsWith("GROWTH_")) return reply.code(409).send({ error: code });
      throw error;
    }
  });

}
