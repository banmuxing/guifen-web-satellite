import { randomUUID } from "node:crypto";
import type { CoreDatabase } from "../database.js";
import { recordAutomaticGrowthExperience } from "../growth/growth-event.repository.js";
import { validateCorrectMemoryInput, validateCreateMemoryInput } from "./memory.validation.js";
import { MemorySourceResolver } from "./memory.source-resolver.js";
import { MemoryDeletionLedger } from "./memory.deletion-ledger.js";
import type {
  CorrectMemoryInput,
  CreateMemoryInput,
  MemoryActor,
  MemoryAggregate,
  MemoryDeleteResult,
  MemoryEventRecord,
  MemoryRecord,
  MemorySearchOptions,
  MemorySearchResult,
  MemorySourceRecord,
  MemoryVersionRecord
} from "./memory.types.js";

interface MemoryItemRow {
  id: string;
  principal_id: string;
  memory_type: MemoryRecord["memoryType"];
  status: MemoryRecord["status"];
  sensitivity: MemoryRecord["sensitivity"];
  sensitive_save_authorized: number;
  current_version_id: string | null;
  valid_from: string | null;
  valid_until: string | null;
  created_at: string;
  updated_at: string;
  last_verified_at: string | null;
  expires_at: string | null;
  supersedes_memory_id: string | null;
}

interface MemoryVersionRow {
  id: string;
  principal_id: string;
  memory_id: string;
  version_no: number;
  content: string;
  confirmation_state: MemoryVersionRecord["confirmationState"];
  confidence: number | null;
  importance: number;
  change_reason: string;
  actor_type: string;
  actor_id: string | null;
  recorded_at: string;
}

interface MemorySourceRow {
  id: string;
  principal_id: string;
  memory_id: string;
  source_kind: MemorySourceRecord["sourceKind"];
  source_type: MemorySourceRecord["sourceType"];
  source_ref: string;
  source_locator: string | null;
  source_occurred_at: string | null;
  source_captured_at: string;
  extraction_method: string;
  validation_status: MemorySourceRecord["validationStatus"];
}

interface MemoryEventRow {
  id: string;
  principal_id: string;
  memory_id: string | null;
  event_type: MemoryEventRecord["eventType"];
  actor_type: string;
  actor_id: string | null;
  reason_code: string;
  metadata_json: string;
  recorded_at: string;
}

function mapItem(row: MemoryItemRow): MemoryRecord {
  return {
    id: row.id,
    principalId: row.principal_id,
    memoryType: row.memory_type,
    status: row.status,
    sensitivity: row.sensitivity,
    sensitiveSaveAuthorized: row.sensitive_save_authorized === 1,
    currentVersionId: row.current_version_id,
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastVerifiedAt: row.last_verified_at,
    expiresAt: row.expires_at,
    supersedesMemoryId: row.supersedes_memory_id
  };
}

function mapVersion(row: MemoryVersionRow): MemoryVersionRecord {
  return {
    id: row.id,
    principalId: row.principal_id,
    memoryId: row.memory_id,
    versionNo: row.version_no,
    content: row.content,
    confirmationState: row.confirmation_state,
    confidence: row.confidence,
    importance: row.importance,
    changeReason: row.change_reason,
    actorType: row.actor_type,
    actorId: row.actor_id,
    recordedAt: row.recorded_at
  };
}

function mapSource(row: MemorySourceRow): MemorySourceRecord {
  return {
    id: row.id,
    principalId: row.principal_id,
    memoryId: row.memory_id,
    sourceKind: row.source_kind,
    sourceType: row.source_type,
    sourceRef: row.source_ref,
    sourceLocator: row.source_locator,
    sourceOccurredAt: row.source_occurred_at,
    sourceCapturedAt: row.source_captured_at,
    extractionMethod: row.extraction_method,
    validationStatus: row.validation_status
  };
}

function validatePrincipalId(principalId: string): void {
  if (typeof principalId !== "string" || !principalId.trim() || principalId.length > 80) {
    throw new Error("MEMORY_INVALID_PRINCIPAL_ID");
  }
}

function validateMemoryActor(actor: MemoryActor, principalId: string, requireUser: boolean): void {
  if (!actor || actor.principalId !== principalId) throw new Error("MEMORY_ACTOR_PRINCIPAL_MISMATCH");
  if (actor.actorType !== "user" && actor.actorType !== "system") throw new Error("MEMORY_INVALID_ACTOR_TYPE");
  if (requireUser && actor.actorType !== "user") throw new Error("MEMORY_USER_ACTOR_REQUIRED");
  if (actor.actorType === "user" && (typeof actor.actorId !== "string" || !actor.actorId.trim() || actor.actorId.length > 80)) {
    throw new Error("MEMORY_INVALID_ACTOR_ID");
  }
}

function quoteFtsPhrase(query: string): string {
  const quote = String.fromCharCode(34);
  return quote + query.replaceAll(quote, quote + quote) + quote;
}

function validateDeleteReasonCode(reasonCode: string): void {
  if (!/^[A-Z0-9_]{1,80}$/.test(reasonCode)) {
    throw new Error("MEMORY_INVALID_REASON_CODE");
  }
}

export class MemoryRepository {
  private readonly sourceResolver: MemorySourceResolver;

  constructor(
    private readonly database: CoreDatabase,
    private readonly deletionLedger: MemoryDeletionLedger
  ) {
    this.sourceResolver = new MemorySourceResolver(database);
    this.deletionLedger.initializeAndReplay();
  }

  private removeSearchIndex(principalId: string, memoryId: string): void {
    this.database.prepare("DELETE FROM memory_fts WHERE principal_id = ? AND memory_id = ?").run(principalId, memoryId);
  }

  private syncSearchIndex(principalId: string, memoryId: string, content: string): void {
    this.removeSearchIndex(principalId, memoryId);
    this.database.prepare("INSERT INTO memory_fts (principal_id, memory_id, content) VALUES (?, ?, ?)").run(principalId, memoryId, content);
  }

  createProposedMemory(input: CreateMemoryInput, actorInput?: MemoryActor): MemoryAggregate {
    this.deletionLedger.assertReady();
    validateCreateMemoryInput(input);
    const actor = actorInput ?? { principalId: input.principalId, actorType: "system" as const, actorId: null };
    validateMemoryActor(actor, input.principalId, false);
    const id = randomUUID();
    const versionId = randomUUID();
    const now = new Date().toISOString();
    const create = this.database.transaction(() => {
      this.database.prepare(`
        INSERT INTO memory_items (
          id, principal_id, memory_type, status, sensitivity,
          sensitive_save_authorized, current_version_id,
          valid_from, valid_until, created_at, updated_at, expires_at
        ) VALUES (?, ?, ?, 'proposed', ?, 0, NULL, ?, ?, ?, ?, ?)
      `).run(
        id,
        input.principalId,
        input.memoryType,
        input.sensitivity,
        input.validFrom ?? null,
        input.validUntil ?? null,
        now,
        now,
        input.expiresAt ?? null
      );

      this.database.prepare(`
        INSERT INTO memory_versions (
          id, principal_id, memory_id, version_no, content,
          confirmation_state, confidence, importance, change_reason,
          actor_type, actor_id, recorded_at
        ) VALUES (?, ?, ?, 1, ?, 'unconfirmed', ?, ?, ?, ?, ?, ?)
      `).run(
        versionId,
        input.principalId,
        id,
        input.content,
        input.confidence ?? null,
        input.importance,
        input.changeReason,
        actor.actorType,
        actor.actorId,
        now
      );

      this.database.prepare(
        "UPDATE memory_items SET current_version_id = ? WHERE principal_id = ? AND id = ?"
      ).run(versionId, input.principalId, id);

      const insertSource = this.database.prepare(`
        INSERT INTO memory_sources (
          id, principal_id, memory_id, source_kind, source_type,
          source_ref, source_locator, source_occurred_at, source_captured_at,
          extraction_method, validation_status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const source of input.sources) {
        const validationStatus = this.sourceResolver.resolve(input.principalId, source);
        insertSource.run(
          randomUUID(),
          input.principalId,
          id,
          source.sourceKind,
          source.sourceType,
          source.sourceRef,
          source.sourceLocator ?? null,
          source.sourceOccurredAt ?? null,
          source.sourceCapturedAt,
          source.extractionMethod,
          validationStatus,
          now
        );
      }

      this.database.prepare(`
        INSERT INTO memory_events (
          id, principal_id, memory_id, event_type, actor_type,
          actor_id, reason_code, metadata_json, recorded_at
        ) VALUES (?, ?, ?, 'proposed', ?, ?, 'MEMORY_PROPOSED', '{}', ?)
      `).run(randomUUID(), input.principalId, id, actor.actorType, actor.actorId, now);
    });

    create();
    const result = this.getMemory(input.principalId, id);
    if (!result) throw new Error("MEMORY_CREATE_READBACK_FAILED");
    return result;
  }


  createRememberedMemory(input: CreateMemoryInput, actor: MemoryActor): MemoryAggregate {
    this.deletionLedger.assertReady();
    validateCreateMemoryInput(input);
    validateMemoryActor(actor, input.principalId, true);
    if (input.sources.some(source => source.sourceKind !== "user_remember_request")) {
      throw new Error("MEMORY_EXPLICIT_REMEMBER_SOURCE_REQUIRED");
    }
    const now = new Date().toISOString();
    let releaseIntent: ReturnType<MemoryDeletionLedger["beginSuppressionRelease"]> | null = null;
    let releaseIntentCreated = false;
    let rememberedMemoryId: string | null = null;
    const remember = () => {
      this.database.exec("BEGIN IMMEDIATE");
      try {
        const result = (() => {
      const tombstoneIds = new Set<string>();
      const findFullSource = this.database.prepare("SELECT id FROM memory_deletion_tombstones WHERE principal_id = ? AND source_type = ? AND source_ref = ? AND source_locator IS NULL AND released_at IS NULL");
      const findExact = this.database.prepare("SELECT id FROM memory_deletion_tombstones WHERE principal_id = ? AND source_type = ? AND source_ref = ? AND source_locator IS ? AND released_at IS NULL");
      const findAll = this.database.prepare("SELECT id FROM memory_deletion_tombstones WHERE principal_id = ? AND source_type = ? AND source_ref = ? AND released_at IS NULL");
      for (const source of input.sources) {
        if (source.sourceLocator !== undefined && source.sourceLocator !== null) {
          const fullSource = findFullSource.get(input.principalId, source.sourceType, source.sourceRef) as { id: string } | undefined;
          if (fullSource) throw new Error("MEMORY_SOURCE_SUPPRESSED");
          const exact = findExact.all(input.principalId, source.sourceType, source.sourceRef, source.sourceLocator) as Array<{ id: string }>;
          for (const row of exact) tombstoneIds.add(row.id);
        } else {
          const all = findAll.all(input.principalId, source.sourceType, source.sourceRef) as Array<{ id: string }>;
          for (const row of all) tombstoneIds.add(row.id);
        }
      }

      if (tombstoneIds.size > 0) {
        releaseIntent = this.deletionLedger.beginSuppressionRelease(input.principalId, [...tombstoneIds]);
        releaseIntentCreated = true;
        this.deletionLedger.stageSuppressionRelease(releaseIntent, now);
      }

      const proposed = this.createProposedMemory(input, actor);
      if (!proposed.currentVersion) throw new Error("MEMORY_CURRENT_VERSION_INTEGRITY_ERROR");
      const versionId = randomUUID();
      this.database.prepare("INSERT INTO memory_versions (id, principal_id, memory_id, version_no, content, confirmation_state, confidence, importance, change_reason, actor_type, actor_id, recorded_at) VALUES (?, ?, ?, ?, ?, 'explicit_remember_request', ?, ?, 'USER_EXPLICITLY_REQUESTED_REMEMBER', ?, ?, ?)")
        .run(versionId, input.principalId, proposed.item.id, proposed.currentVersion.versionNo + 1, proposed.currentVersion.content, proposed.currentVersion.confidence, proposed.currentVersion.importance, actor.actorType, actor.actorId, now);
      this.database.prepare("UPDATE memory_items SET status = 'active', current_version_id = ?, updated_at = ?, last_verified_at = ? WHERE principal_id = ? AND id = ?")
        .run(versionId, now, now, input.principalId, proposed.item.id);
      this.syncSearchIndex(input.principalId, proposed.item.id, proposed.currentVersion.content);
      this.database.prepare("INSERT INTO memory_events (id, principal_id, memory_id, event_type, actor_type, actor_id, reason_code, metadata_json, recorded_at) VALUES (?, ?, ?, 'confirmed', ?, ?, 'USER_EXPLICITLY_REQUESTED_REMEMBER', '{}', ?)")
        .run(randomUUID(), input.principalId, proposed.item.id, actor.actorType, actor.actorId, now);
      rememberedMemoryId = proposed.item.id;
      return proposed.item.id;
        })();
        this.database.exec("COMMIT");
        return result;
      } catch (error) {
        try { this.database.exec("ROLLBACK"); } catch { /* transaction already rolled back */ }
        throw error;
      }
    };

    try {
      remember();
      if (!rememberedMemoryId) throw new Error("MEMORY_REMEMBER_WRITE_FAILED");
      if (releaseIntent) {
        this.deletionLedger.commitSuppressionRelease(releaseIntent, rememberedMemoryId, actor, now);
      }
      const result = this.getMemory(input.principalId, rememberedMemoryId);
      if (!result) throw new Error("MEMORY_REMEMBER_READBACK_FAILED");
      return result;
    } catch (error) {
      if (releaseIntentCreated) this.deletionLedger.markUnavailable();
      throw error;
    }
  }

  getMemory(principalId: string, memoryId: string): MemoryAggregate | null {
    this.deletionLedger.assertReady();
    validatePrincipalId(principalId);
    const row = this.database.prepare(
      "SELECT * FROM memory_items WHERE principal_id = ? AND id = ?"
    ).get(principalId, memoryId) as MemoryItemRow | undefined;
    if (!row) return null;

    const item = mapItem(row);
    let currentVersion: MemoryVersionRecord | null = null;
    if (row.current_version_id) {
      const version = this.database.prepare(`
        SELECT * FROM memory_versions
        WHERE principal_id = ? AND memory_id = ? AND id = ?
      `).get(principalId, memoryId, row.current_version_id) as MemoryVersionRow | undefined;
      if (!version) throw new Error("MEMORY_CURRENT_VERSION_INTEGRITY_ERROR");
      currentVersion = mapVersion(version);
    }

    const sources = this.database.prepare(`
      SELECT * FROM memory_sources
      WHERE principal_id = ? AND memory_id = ?
      ORDER BY created_at ASC, id ASC
    `).all(principalId, memoryId) as MemorySourceRow[];

    return { item, currentVersion, sources: sources.map(mapSource) };
  }

  listMemories(principalId: string, limit = 50): MemoryRecord[] {
    this.deletionLedger.assertReady();
    validatePrincipalId(principalId);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new Error("MEMORY_INVALID_LIST_LIMIT");
    }
    const rows = this.database.prepare(`
      SELECT * FROM memory_items
      WHERE principal_id = ?
      ORDER BY updated_at DESC, id DESC
      LIMIT ?
    `).all(principalId, limit) as MemoryItemRow[];
    return rows.map(mapItem);
  }


  confirmMemory(principalId: string, memoryId: string, actor: MemoryActor): MemoryAggregate {
    this.deletionLedger.assertReady();
    validatePrincipalId(principalId);
    validateMemoryActor(actor, principalId, true);
    const now = new Date().toISOString();
    const confirm = this.database.transaction(() => {
      const item = this.database.prepare("SELECT status, current_version_id FROM memory_items WHERE principal_id = ? AND id = ?")
        .get(principalId, memoryId) as { status: string; current_version_id: string | null } | undefined;
      if (!item) throw new Error("MEMORY_NOT_FOUND");
      if (item.status !== "proposed" || !item.current_version_id) throw new Error("MEMORY_NOT_CONFIRMABLE");
      const current = this.database.prepare("SELECT * FROM memory_versions WHERE principal_id = ? AND memory_id = ? AND id = ?")
        .get(principalId, memoryId, item.current_version_id) as MemoryVersionRow | undefined;
      if (!current || current.confirmation_state !== "unconfirmed") throw new Error("MEMORY_NOT_CONFIRMABLE");
      const nextVersionId = randomUUID();
      this.database.prepare("INSERT INTO memory_versions (id, principal_id, memory_id, version_no, content, confirmation_state, confidence, importance, change_reason, actor_type, actor_id, recorded_at) VALUES (?, ?, ?, ?, ?, 'user_confirmed', ?, ?, 'USER_CONFIRMED_MEMORY', ?, ?, ?)")
        .run(nextVersionId, principalId, memoryId, current.version_no + 1, current.content, current.confidence, current.importance, actor.actorType, actor.actorId, now);
      this.database.prepare("UPDATE memory_items SET status = 'active', current_version_id = ?, updated_at = ?, last_verified_at = ? WHERE principal_id = ? AND id = ?")
        .run(nextVersionId, now, now, principalId, memoryId);
      this.syncSearchIndex(principalId, memoryId, current.content);
      this.database.prepare("INSERT INTO memory_events (id, principal_id, memory_id, event_type, actor_type, actor_id, reason_code, metadata_json, recorded_at) VALUES (?, ?, ?, 'confirmed', ?, ?, 'USER_CONFIRMED_MEMORY', '{}', ?)")
        .run(randomUUID(), principalId, memoryId, actor.actorType, actor.actorId, now);
      const growthLinks = this.database.prepare("SELECT growth_event_id FROM growth_event_memory_links WHERE principal_id = ? AND memory_id = ? AND status = 'proposed'")
        .all(principalId, memoryId) as Array<{ growth_event_id: string }>;
      if (growthLinks.length > 0) {
        this.database.prepare("UPDATE growth_event_memory_links SET status = 'active', updated_at = ? WHERE principal_id = ? AND memory_id = ? AND status = 'proposed'")
          .run(now, principalId, memoryId);
        for (const link of growthLinks) {
          this.database.prepare("INSERT INTO growth_event_audits (id, growth_event_id, principal_id, action, actor_type, actor_id, summary, recorded_at) VALUES (?, ?, ?, 'memory_confirmed', 'user', ?, ?, ?)")
            .run(randomUUID(), link.growth_event_id, principalId, actor.actorId, "用户确认由该经历参与形成的成长记忆；记忆进入 active。", now);
        }
      }
    });
    confirm();
    const result = this.getMemory(principalId, memoryId);
    if (!result) throw new Error("MEMORY_CONFIRM_READBACK_FAILED");
    return result;
  }

  correctMemory(input: CorrectMemoryInput, actor: MemoryActor): MemoryAggregate {
    this.deletionLedger.assertReady();
    validateCorrectMemoryInput(input);
    validateMemoryActor(actor, input.principalId, true);
    const now = new Date().toISOString();
    const correct = this.database.transaction(() => {
      const item = this.database.prepare("SELECT status, current_version_id FROM memory_items WHERE principal_id = ? AND id = ?")
        .get(input.principalId, input.memoryId) as { status: string; current_version_id: string | null } | undefined;
      if (!item) throw new Error("MEMORY_NOT_FOUND");
      if (item.status !== "active" || !item.current_version_id) throw new Error("MEMORY_NOT_CORRECTABLE");
      const current = this.database.prepare("SELECT * FROM memory_versions WHERE principal_id = ? AND memory_id = ? AND id = ?")
        .get(input.principalId, input.memoryId, item.current_version_id) as MemoryVersionRow | undefined;
      if (!current) throw new Error("MEMORY_CURRENT_VERSION_INTEGRITY_ERROR");
      const versionId = randomUUID();
      this.database.prepare("INSERT INTO memory_versions (id, principal_id, memory_id, version_no, content, confirmation_state, confidence, importance, change_reason, actor_type, actor_id, recorded_at) VALUES (?, ?, ?, ?, ?, 'user_confirmed', ?, ?, ?, ?, ?, ?)")
        .run(versionId, input.principalId, input.memoryId, current.version_no + 1, input.content, input.confidence ?? current.confidence, input.importance ?? current.importance, input.changeReason, actor.actorType, actor.actorId, now);
      const insertSource = this.database.prepare("INSERT INTO memory_sources (id, principal_id, memory_id, source_kind, source_type, source_ref, source_locator, source_occurred_at, source_captured_at, extraction_method, validation_status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
      for (const source of input.sources) {
        const validationStatus = this.sourceResolver.resolve(input.principalId, source);
        insertSource.run(randomUUID(), input.principalId, input.memoryId, source.sourceKind, source.sourceType, source.sourceRef, source.sourceLocator ?? null, source.sourceOccurredAt ?? null, source.sourceCapturedAt, source.extractionMethod, validationStatus, now);
      }
      this.database.prepare("UPDATE memory_items SET current_version_id = ?, updated_at = ?, last_verified_at = ? WHERE principal_id = ? AND id = ?")
        .run(versionId, now, now, input.principalId, input.memoryId);
      this.syncSearchIndex(input.principalId, input.memoryId, input.content);
      const correctionEventId = randomUUID();
      this.database.prepare("INSERT INTO memory_events (id, principal_id, memory_id, event_type, actor_type, actor_id, reason_code, metadata_json, recorded_at) VALUES (?, ?, ?, 'corrected', ?, ?, 'USER_CORRECTED_MEMORY', '{}', ?)")
        .run(correctionEventId, input.principalId, input.memoryId, actor.actorType, actor.actorId, now);
      recordAutomaticGrowthExperience(this.database, {
        principalId: input.principalId,
        subject: "用户纠正反馈",
        summary: "用户纠正了一条已保存记忆；本事件仅记录纠正行为，不复制记忆正文或用户输入。",
        evidenceKind: "memory_event", evidenceRef: correctionEventId,
        evidenceLocator: "memory:" + input.memoryId,
        actorType: "user", actorId: actor.actorId,
        verificationStatus: "user_confirmed", verifiedBy: actor.actorId!,
        occurredAt: now
      });
    });
    correct();
    const result = this.getMemory(input.principalId, input.memoryId);
    if (!result) throw new Error("MEMORY_CORRECT_READBACK_FAILED");
    return result;
  }

  retractMemory(principalId: string, memoryId: string, actor: MemoryActor): MemoryRecord {
    this.deletionLedger.assertReady();
    validatePrincipalId(principalId);
    validateMemoryActor(actor, principalId, true);
    const now = new Date().toISOString();
    const retract = this.database.transaction(() => {
      const item = this.database.prepare("SELECT status FROM memory_items WHERE principal_id = ? AND id = ?")
        .get(principalId, memoryId) as { status: string } | undefined;
      if (!item) throw new Error("MEMORY_NOT_FOUND");
      if (item.status !== "proposed" && item.status !== "active") throw new Error("MEMORY_NOT_RETRACTABLE");
      this.database.prepare("UPDATE memory_items SET status = 'retracted', updated_at = ? WHERE principal_id = ? AND id = ?")
        .run(now, principalId, memoryId);
      this.removeSearchIndex(principalId, memoryId);
      this.database.prepare("INSERT INTO memory_events (id, principal_id, memory_id, event_type, actor_type, actor_id, reason_code, metadata_json, recorded_at) VALUES (?, ?, ?, 'retracted', ?, ?, 'USER_RETRACTED_MEMORY', '{}', ?)")
        .run(randomUUID(), principalId, memoryId, actor.actorType, actor.actorId, now);
      const growthLinks = this.database.prepare("SELECT growth_event_id FROM growth_event_memory_links WHERE principal_id = ? AND memory_id = ? AND status IN ('proposed', 'active')")
        .all(principalId, memoryId) as Array<{ growth_event_id: string }>;
      if (growthLinks.length > 0) {
        this.database.prepare("UPDATE growth_event_memory_links SET status = 'retracted', updated_at = ? WHERE principal_id = ? AND memory_id = ? AND status IN ('proposed', 'active')")
          .run(now, principalId, memoryId);
        for (const link of growthLinks) {
          this.database.prepare("INSERT INTO growth_event_audits (id, growth_event_id, principal_id, action, actor_type, actor_id, summary, recorded_at) VALUES (?, ?, ?, 'memory_retracted', 'user', ?, ?, ?)")
            .run(randomUUID(), link.growth_event_id, principalId, actor.actorId, "用户撤回了由该经历参与形成的成长记忆；不再用于召回。", now);
        }
      }
    });
    retract();
    const row = this.database.prepare("SELECT * FROM memory_items WHERE principal_id = ? AND id = ?")
      .get(principalId, memoryId) as MemoryItemRow | undefined;
    if (!row) throw new Error("MEMORY_RETRACT_READBACK_FAILED");
    return mapItem(row);
  }


  searchMemories(principalId: string, query: string, options: MemorySearchOptions = {}): MemorySearchResult[] {
    this.deletionLedger.assertReady();
    validatePrincipalId(principalId);
    if (typeof query !== "string") throw new Error("MEMORY_INVALID_SEARCH_QUERY");
    const normalized = query.trim();
    const codePoints = Array.from(normalized).length;
    if (codePoints > 200) throw new Error("MEMORY_INVALID_SEARCH_QUERY");
    const limit = options.limit ?? 10;
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error("MEMORY_INVALID_SEARCH_LIMIT");
    const memoryTypes = options.memoryTypes ?? [];
    const allowedTypes = ["personal_fact", "preference", "relationship", "commitment", "project"];
    if (!Array.isArray(memoryTypes) || memoryTypes.length > 5 ||
        memoryTypes.some(type => !allowedTypes.includes(type))) {
      throw new Error("MEMORY_INVALID_SEARCH_TYPES");
    }

    const now = new Date().toISOString();
    const params: unknown[] = [];
    let from = "FROM memory_items i INNER JOIN memory_versions v ON v.principal_id = i.principal_id AND v.memory_id = i.id AND v.id = i.current_version_id";
    let where = "WHERE i.principal_id = ? AND i.status = 'active' AND i.sensitivity IN ('ordinary', 'personal') AND v.confirmation_state IN ('user_confirmed', 'explicit_remember_request', 'source_verified') AND (i.expires_at IS NULL OR i.expires_at > ?) AND (i.valid_from IS NULL OR i.valid_from <= ?) AND (i.valid_until IS NULL OR i.valid_until >= ?) AND EXISTS (SELECT 1 FROM memory_sources s WHERE s.principal_id = i.principal_id AND s.memory_id = i.id AND NOT EXISTS (SELECT 1 FROM memory_deletion_tombstones t WHERE t.principal_id = s.principal_id AND t.source_type = s.source_type AND t.source_ref = s.source_ref AND (t.source_locator IS NULL OR t.source_locator IS s.source_locator) AND t.released_at IS NULL))";
    params.push(principalId, now, now, now);
    let matchReason: MemorySearchResult["matchReason"] = "structured";

    if (normalized.length > 0 && codePoints >= 3) {
      from = "FROM memory_fts INNER JOIN memory_items i ON i.principal_id = memory_fts.principal_id AND i.id = memory_fts.memory_id INNER JOIN memory_versions v ON v.principal_id = i.principal_id AND v.memory_id = i.id AND v.id = i.current_version_id";
      where += " AND memory_fts MATCH ? AND memory_fts.principal_id = ?";
      params.push(quoteFtsPhrase(normalized), principalId);
      matchReason = "fts5_trigram";
    } else if (normalized.length > 0) {
      where += " AND instr(v.content, ?) > 0";
      params.push(normalized);
      matchReason = "substring";
    }

    if (memoryTypes.length > 0) {
      where += " AND i.memory_type IN (" + memoryTypes.map(() => "?").join(", ") + ")";
      params.push(...memoryTypes);
    }

    const exactOrder = normalized.length > 0 ? "CASE WHEN v.content = ? THEN 0 ELSE 1 END, " : "";
    if (normalized.length > 0) params.push(normalized);
    params.push(limit);
    const rows = this.database.prepare(
      "SELECT i.id, v.content " + from + " " + where +
      " ORDER BY " + exactOrder + "v.importance DESC, COALESCE(i.last_verified_at, '') DESC, i.updated_at DESC, i.id ASC LIMIT ?"
    ).all(...params) as Array<{ id: string; content: string }>;

    const results: MemorySearchResult[] = [];
    for (const row of rows) {
      const memory = this.getMemory(principalId, row.id);
      if (!memory) continue;
      const reason = normalized.length === 0
        ? "structured"
        : row.content === normalized
          ? "exact"
          : matchReason;
      results.push({ memory, matchReason: reason });
    }
    return results;
  }

  rebuildSearchIndex(): number {
    this.deletionLedger.assertReady();
    const rebuild = this.database.transaction(() => {
      this.database.exec("DELETE FROM memory_fts");
      const result = this.database.prepare("INSERT INTO memory_fts (principal_id, memory_id, content) SELECT i.principal_id, i.id, v.content FROM memory_items i INNER JOIN memory_versions v ON v.principal_id = i.principal_id AND v.memory_id = i.id AND v.id = i.current_version_id WHERE i.status = 'active' AND i.sensitivity IN ('ordinary', 'personal') AND v.confirmation_state IN ('user_confirmed', 'explicit_remember_request', 'source_verified')").run();
      return result.changes;
    });
    return rebuild();
  }

  deleteMemory(
    principalId: string,
    memoryId: string,
    reasonCode: string,
    actorInput?: MemoryActor
  ): MemoryDeleteResult {
    this.deletionLedger.assertReady();
    validatePrincipalId(principalId);
    validateDeleteReasonCode(reasonCode);
    const actor = actorInput ?? { principalId, actorType: "system" as const, actorId: null };
    validateMemoryActor(actor, principalId, false);
    let ledgerApplied = false;
    const remove = (): MemoryDeleteResult => {
      this.database.exec("BEGIN IMMEDIATE");
      try {
        const result = (() => {
      const item = this.database.prepare(
        "SELECT id FROM memory_items WHERE principal_id = ? AND id = ?"
      ).get(principalId, memoryId) as { id: string } | undefined;
      if (!item) return { deleted: false, tombstoneCount: 0 };

      const sources = this.database.prepare(`
        SELECT source_type, source_ref, source_locator
        FROM memory_sources
        WHERE principal_id = ? AND memory_id = ?
      `).all(principalId, memoryId) as Array<{
        source_type: "dialogue_message" | "imported_document" | "public_url" | "core_event";
        source_ref: string;
        source_locator: string | null;
      }>;
      const uniqueSources = new Map<string, typeof sources[number]>();
      for (const source of sources) {
        uniqueSources.set(JSON.stringify([source.source_type, source.source_ref, source.source_locator]), source);
      }
      const now = new Date().toISOString();
      const tombstones = [...uniqueSources.values()].map(source => ({
        id: randomUUID(),
        principalId,
        sourceType: source.source_type,
        sourceRef: source.source_ref,
        sourceLocator: source.source_locator,
        deletedAt: now
      }));
      const growthLinks = this.database.prepare("SELECT growth_event_id FROM growth_event_memory_links WHERE principal_id = ? AND memory_id = ? AND status IN ('proposed', 'active', 'retracted')")
        .all(principalId, memoryId) as Array<{ growth_event_id: string }>;
      const invalidatedEvents = this.database.prepare(`
        SELECT event.id, link.memory_id AS linked_memory_id, link.status AS link_status
        FROM growth_events AS event
        LEFT JOIN growth_event_memory_links AS link
          ON link.principal_id = event.principal_id AND link.growth_event_id = event.id
        WHERE event.principal_id = ? AND event.evidence_kind = 'memory_event'
          AND event.evidence_ref IN (
            SELECT id FROM memory_events
            WHERE principal_id = ? AND memory_id = ? AND event_type = 'corrected'
          )
          AND event.verification_status IN ('user_confirmed', 'system_verified')
      `).all(principalId, principalId, memoryId) as Array<{
        id: string; linked_memory_id: string | null; link_status: string | null;
      }>;
      for (const growthEvent of invalidatedEvents) {
        this.database.prepare("UPDATE growth_events SET verification_status = 'unverified', verified_by = NULL, verified_at = NULL WHERE id = ? AND principal_id = ?")
          .run(growthEvent.id, principalId);
        this.database.prepare("INSERT INTO growth_event_audits (id, growth_event_id, principal_id, action, actor_type, actor_id, summary, recorded_at) VALUES (?, ?, ?, 'evidence_invalidated', ?, ?, ?, ?)")
          .run(randomUUID(), growthEvent.id, principalId, actor.actorType, actor.actorId,
            "原始记忆被删除，关联的纠正证据已解除；该成长事件不再可用于生成新记忆。", now);
        if (growthEvent.linked_memory_id && ["proposed", "active"].includes(growthEvent.link_status ?? "") &&
            growthEvent.linked_memory_id !== memoryId) {
          const linkedMemory = this.database.prepare("SELECT status FROM memory_items WHERE principal_id = ? AND id = ?")
            .get(principalId, growthEvent.linked_memory_id) as { status: string } | undefined;
          if (linkedMemory && (linkedMemory.status === "proposed" || linkedMemory.status === "active")) {
            this.database.prepare("UPDATE memory_items SET status = 'retracted', updated_at = ? WHERE principal_id = ? AND id = ?")
              .run(now, principalId, growthEvent.linked_memory_id);
            this.removeSearchIndex(principalId, growthEvent.linked_memory_id);
            this.database.prepare("INSERT INTO memory_events (id, principal_id, memory_id, event_type, actor_type, actor_id, reason_code, metadata_json, recorded_at) VALUES (?, ?, ?, 'retracted', 'system', 'growth-source-invalidation', 'GROWTH_SOURCE_EVIDENCE_INVALIDATED', ?, ?)")
              .run(randomUUID(), principalId, growthEvent.linked_memory_id, JSON.stringify({ growthEventId: growthEvent.id }), now);
          }
          const linkedEvents = this.database.prepare("SELECT growth_event_id FROM growth_event_memory_links WHERE principal_id = ? AND memory_id = ? AND status IN ('proposed', 'active')")
            .all(principalId, growthEvent.linked_memory_id) as Array<{ growth_event_id: string }>;
          this.database.prepare("UPDATE growth_event_memory_links SET status = 'retracted', updated_at = ? WHERE principal_id = ? AND memory_id = ? AND status IN ('proposed', 'active')")
            .run(now, principalId, growthEvent.linked_memory_id);
          for (const linkedEvent of linkedEvents) {
            this.database.prepare("INSERT INTO growth_event_audits (id, growth_event_id, principal_id, action, actor_type, actor_id, summary, recorded_at) VALUES (?, ?, ?, 'memory_retracted', 'system', 'growth-source-invalidation', ?, ?)")
              .run(randomUUID(), linkedEvent.growth_event_id, principalId, "原始证据失效，系统撤回依赖该组经历的成长记忆。", now);
          }
        }
      }
      this.deletionLedger.deleteMemory({
        principalId,
        memoryId,
        reasonCode,
        actorType: actor.actorType,
        actorId: actor.actorId,
        tombstones
      });
      if (growthLinks.length > 0) {
        this.database.prepare("UPDATE growth_event_memory_links SET status = 'deleted', updated_at = ? WHERE principal_id = ? AND memory_id = ? AND status IN ('proposed', 'active', 'retracted')")
          .run(now, principalId, memoryId);
        for (const link of growthLinks) {
          this.database.prepare("INSERT INTO growth_event_audits (id, growth_event_id, principal_id, action, actor_type, actor_id, summary, recorded_at) VALUES (?, ?, ?, 'memory_deleted', ?, ?, ?, ?)")
            .run(randomUUID(), link.growth_event_id, principalId, actor.actorType, actor.actorId,
              "由该经历参与形成的成长记忆已删除；删除抑制账本继续作为权威约束。", now);
        }
      }
      ledgerApplied = true;
      return { deleted: true, tombstoneCount: tombstones.length };
        })();
        this.database.exec("COMMIT");
        return result;
      } catch (error) {
        try { this.database.exec("ROLLBACK"); } catch { /* transaction already rolled back */ }
        throw error;
      }
    };
    try {
      return remove();
    } catch (error) {
      if (ledgerApplied) this.deletionLedger.markUnavailable();
      throw error;
    }
  }
}
