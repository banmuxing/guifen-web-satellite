import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, statSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import type { CoreDatabase } from "../database.js";

const ZERO_HASH = "0".repeat(64);
export interface MemorySuppressionReleaseIntent {
  intentId: string;
  principalId: string;
  tombstoneIds: string[];
  sequence: number;
  ledgerId: string;
  previousHash: string;
  entryHash: string;
}

export interface MemoryDeletionLedgerTombstone {
  id: string;
  principalId: string;
  sourceType: "dialogue_message" | "imported_document" | "public_url" | "core_event";
  sourceRef: string;
  sourceLocator: string | null;
  deletedAt: string;
  releasedAt?: string | null;
  releaseReasonCode?: string | null;
}
interface LedgerEntryBase {
  sequence: number;
  ledgerId: string;
  recordedAt: string;
  previousHash: string;
  entryHash: string;
}
interface InitializeEntry extends LedgerEntryBase { eventType: "initialize"; }
interface RecoveryEntry extends LedgerEntryBase {
  eventType: "recovery";
  recoveryType: "missing_initial_ledger";
  previousLedgerId: string;
  previousSequence: number;
  priorCheckpointHash: string;
  tombstoneCount: 0;
  deletedEventCount: 0;
  reasonCode: "MISSING_INITIAL_LEDGER_NO_DELETE_HISTORY";
}
interface BootstrapEntry extends LedgerEntryBase {
  eventType: "bootstrap";
  tombstones: MemoryDeletionLedgerTombstone[];
}
interface ReleaseIntentEntry extends LedgerEntryBase {
  eventType: "release_intent";
  intentId: string;
  principalId: string;
  tombstoneIds: string[];
}
interface ReleaseCommitEntry extends LedgerEntryBase {
  eventType: "release_commit";
  intentId: string;
  principalId: string;
  memoryId: string;
  tombstoneIds: string[];
  actorType: "user" | "system";
  actorId: string | null;
}
interface DeleteEntry extends LedgerEntryBase {
  eventType: "delete";
  principalId: string;
  memoryId: string;
  reasonCode: string;
  actorType: "user" | "system";
  actorId: string | null;
  tombstones: MemoryDeletionLedgerTombstone[];
}
type LedgerEntry = InitializeEntry | RecoveryEntry | BootstrapEntry | DeleteEntry | ReleaseIntentEntry | ReleaseCommitEntry;
interface LedgerStateRow {
  ledger_id: string;
  initialized: number;
  last_sequence: number;
  last_hash: string;
}
function hashEntry(entry: Omit<LedgerEntry, "entryHash">): string {
  return createHash("sha256").update(JSON.stringify(entry), "utf8").digest("hex");
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function validTombstone(value: unknown): value is MemoryDeletionLedgerTombstone {
  if (!isRecord(value)) return false;
  return typeof value.id === "string" && value.id.length > 0 &&
    typeof value.principalId === "string" && value.principalId.length > 0 &&
    ["dialogue_message", "imported_document", "public_url", "core_event"].includes(String(value.sourceType)) &&
    typeof value.sourceRef === "string" && value.sourceRef.length > 0 &&
    (value.sourceLocator === null || typeof value.sourceLocator === "string") &&
    typeof value.deletedAt === "string" && !Number.isNaN(Date.parse(value.deletedAt)) &&
    (value.releasedAt === undefined || value.releasedAt === null || (typeof value.releasedAt === "string" && !Number.isNaN(Date.parse(value.releasedAt)))) &&
    (value.releaseReasonCode === undefined || value.releaseReasonCode === null || (typeof value.releaseReasonCode === "string" && /^[A-Z0-9_]{1,80}$/.test(value.releaseReasonCode)));
}
function validEntry(value: unknown): value is LedgerEntry {
  if (!isRecord(value) || !Number.isSafeInteger(value.sequence) || Number(value.sequence) < 1 ||
      typeof value.ledgerId !== "string" || !value.ledgerId ||
      typeof value.recordedAt !== "string" || Number.isNaN(Date.parse(value.recordedAt)) ||
      typeof value.previousHash !== "string" || !/^[a-f0-9]{64}$/.test(value.previousHash) ||
      typeof value.entryHash !== "string" || !/^[a-f0-9]{64}$/.test(value.entryHash)) return false;
  if (value.eventType === "initialize") return value.sequence === 1 && value.previousHash === ZERO_HASH;
  if (value.eventType === "recovery") return value.sequence === 1 && value.previousHash === ZERO_HASH &&
    value.recoveryType === "missing_initial_ledger" && typeof value.previousLedgerId === "string" && value.previousLedgerId.length > 0 &&
    value.previousLedgerId !== value.ledgerId && value.previousLedgerId !== "pending-initialization" &&
    Number.isSafeInteger(value.previousSequence) && Number(value.previousSequence) === 1 &&
    typeof value.priorCheckpointHash === "string" && /^[a-f0-9]{64}$/.test(value.priorCheckpointHash) &&
    value.tombstoneCount === 0 && value.deletedEventCount === 0 &&
    value.reasonCode === "MISSING_INITIAL_LEDGER_NO_DELETE_HISTORY";
  if (value.eventType === "bootstrap") return value.sequence === 2 && Array.isArray(value.tombstones) && value.tombstones.every(validTombstone);
  if (value.eventType === "release_intent" || value.eventType === "release_commit") {
    if (typeof value.intentId !== "string" || !value.intentId ||
        typeof value.principalId !== "string" || !value.principalId ||
        !Array.isArray(value.tombstoneIds) || value.tombstoneIds.length === 0 ||
        !value.tombstoneIds.every(id => typeof id === "string" && id.length > 0)) return false;
    if (value.eventType === "release_commit") {
      return typeof value.memoryId === "string" && !!value.memoryId &&
        (value.actorType === "user" || value.actorType === "system") &&
        (value.actorId === null || typeof value.actorId === "string");
    }
    return true;
  }
  return value.eventType === "delete" &&
    typeof value.principalId === "string" && !!value.principalId &&
    typeof value.memoryId === "string" && !!value.memoryId &&
    typeof value.reasonCode === "string" && /^[A-Z0-9_]{1,80}$/.test(value.reasonCode) &&
    (value.actorType === "user" || value.actorType === "system") &&
    (value.actorId === null || typeof value.actorId === "string") &&
    Array.isArray(value.tombstones) && value.tombstones.every(validTombstone);
}

export class MemoryDeletionLedger {
  private blocked = false;
  private pendingReleaseIntent = false;
  private fileSignature: string | null = null;
  private readonly inMemoryEntries: LedgerEntry[] = [];
  constructor(private readonly database: CoreDatabase, private readonly ledgerPath: string) {}

  private readState(): LedgerStateRow {
    const row = this.database.prepare("SELECT ledger_id, initialized, last_sequence, last_hash FROM memory_deletion_ledger_state WHERE singleton_id = 1").get() as LedgerStateRow | undefined;
    if (!row) throw new Error("MEMORY_LEDGER_CHECKPOINT_MISSING");
    return row;
  }

  private readEntries(): LedgerEntry[] {
    if (this.ledgerPath === ":memory:") return [...this.inMemoryEntries];
    if (!existsSync(this.ledgerPath)) return [];
    const raw = readFileSync(this.ledgerPath, "utf8");
    if (!raw) return [];
    if (!raw.endsWith("\n")) throw new Error("MEMORY_LEDGER_TRUNCATED_FINAL_RECORD");
    const lines = raw.slice(0, -1).split("\n");
    const entries: LedgerEntry[] = [];
    let previousHash = ZERO_HASH;
    for (let index = 0; index < lines.length; index += 1) {
      let parsed: unknown;
      try { parsed = JSON.parse(lines[index]!); } catch { throw new Error("MEMORY_LEDGER_INVALID_JSON"); }
      if (!validEntry(parsed) || parsed.sequence !== index + 1 || parsed.previousHash !== previousHash) {
        throw new Error("MEMORY_LEDGER_CHAIN_INVALID");
      }
      const { entryHash, ...unsigned } = parsed;
      if (hashEntry(unsigned) !== entryHash) throw new Error("MEMORY_LEDGER_HASH_MISMATCH");
      if (index === 0 && parsed.eventType !== "initialize" && parsed.eventType !== "recovery") throw new Error("MEMORY_LEDGER_INITIALIZATION_MISSING");
      if (index > 0 && parsed.eventType === "recovery") throw new Error("MEMORY_LEDGER_DUPLICATE_RECOVERY");
      if (index === 1 && parsed.eventType === "bootstrap" && parsed.sequence !== 2) throw new Error("MEMORY_LEDGER_BOOTSTRAP_INVALID");
      if (index > 1 && parsed.eventType === "bootstrap") throw new Error("MEMORY_LEDGER_DUPLICATE_BOOTSTRAP");
      if (index > 0 && (parsed.eventType === "initialize" || parsed.ledgerId !== entries[0]!.ledgerId)) {
        throw new Error("MEMORY_LEDGER_ID_MISMATCH");
      }
      entries.push(parsed);
      previousHash = entryHash;
    }
    const intents = new Map<string, ReleaseIntentEntry>();
    const committed = new Set<string>();
    for (const entry of entries) {
      if (entry.eventType === "release_intent") {
        if (intents.has(entry.intentId)) throw new Error("MEMORY_LEDGER_DUPLICATE_RELEASE_INTENT");
        intents.set(entry.intentId, entry);
      } else if (entry.eventType === "release_commit") {
        const intent = intents.get(entry.intentId);
        if (!intent || intent.principalId !== entry.principalId ||
            JSON.stringify(intent.tombstoneIds) !== JSON.stringify(entry.tombstoneIds) ||
            committed.has(entry.intentId)) {
          throw new Error("MEMORY_LEDGER_RELEASE_COMMIT_INVALID");
        }
        committed.add(entry.intentId);
      }
    }
    return entries;
  }

  private assertSqliteTombstoneConsistency(
    entries: LedgerEntry[],
    checkpointSequence: number
  ): { active: number; released: number } {
    const expected = new Map<string, MemoryDeletionLedgerTombstone>();

    // Only replay entries already represented by the SQLite checkpoint. An
    // appended-but-uncommitted ledger suffix is intentionally reported as
    // replayRequired by verify() and must not be compared as committed state.
    for (const entry of entries.slice(0, checkpointSequence)) {
      if (entry.eventType === "bootstrap" || entry.eventType === "delete") {
        for (const tombstone of entry.tombstones) {
          if (expected.has(tombstone.id)) {
            throw new Error("MEMORY_LEDGER_SQLITE_TOMBSTONE_MISMATCH");
          }
          expected.set(tombstone.id, {
            ...tombstone,
            releasedAt: tombstone.releasedAt ?? null,
            releaseReasonCode: tombstone.releaseReasonCode ?? null
          });
        }
      } else if (entry.eventType === "release_commit") {
        for (const tombstoneId of entry.tombstoneIds) {
          const tombstone = expected.get(tombstoneId);
          if (!tombstone || tombstone.principalId !== entry.principalId || tombstone.releasedAt) {
            throw new Error("MEMORY_LEDGER_SQLITE_TOMBSTONE_MISMATCH");
          }
          expected.set(tombstoneId, {
            ...tombstone,
            releasedAt: entry.recordedAt,
            releaseReasonCode: "USER_EXPLICIT_REMEMBER"
          });
        }
      }
    }

    const rows = this.database.prepare(
      "SELECT id, principal_id, source_type, source_ref, source_locator, deleted_at, released_at, release_reason_code FROM memory_deletion_tombstones ORDER BY id"
    ).all() as Array<{
      id: string;
      principal_id: string;
      source_type: MemoryDeletionLedgerTombstone["sourceType"];
      source_ref: string;
      source_locator: string | null;
      deleted_at: string;
      released_at: string | null;
      release_reason_code: string | null;
    }>;

    if (rows.length !== expected.size) {
      throw new Error("MEMORY_LEDGER_SQLITE_TOMBSTONE_MISMATCH");
    }

    let active = 0;
    let released = 0;
    for (const row of rows) {
      const tombstone = expected.get(row.id);
      if (!tombstone ||
          tombstone.principalId !== row.principal_id ||
          tombstone.sourceType !== row.source_type ||
          tombstone.sourceRef !== row.source_ref ||
          tombstone.sourceLocator !== row.source_locator ||
          tombstone.deletedAt !== row.deleted_at ||
          (tombstone.releasedAt ?? null) !== row.released_at ||
          (tombstone.releaseReasonCode ?? null) !== row.release_reason_code) {
        throw new Error("MEMORY_LEDGER_SQLITE_TOMBSTONE_MISMATCH");
      }
      if (row.released_at === null) active += 1;
      else released += 1;
    }
    return { active, released };
  }

  private appendRecoveryEntryExclusive(entry: Omit<RecoveryEntry, "entryHash">): RecoveryEntry {
    if (this.ledgerPath === ":memory:") throw new Error("MEMORY_LEDGER_RECOVERY_PERSISTENT_PATH_REQUIRED");
    const complete = { ...entry, entryHash: hashEntry(entry) } as RecoveryEntry;
    const directory = dirname(this.ledgerPath);
    mkdirSync(directory, { recursive: true });
    // Exclusive creation closes the existsSync/openSync race: never append to a
    // ledger another process may have created after the recovery safety check.
    const descriptor = openSync(this.ledgerPath, "wx", 0o600);
    try {
      const bytes = Buffer.from(JSON.stringify(complete) + "\n", "utf8");
      let offset = 0;
      while (offset < bytes.length) offset += writeSync(descriptor, bytes, offset, bytes.length - offset);
      fsyncSync(descriptor);
    } finally { closeSync(descriptor); }
    const directoryDescriptor = openSync(directory, "r");
    try { fsyncSync(directoryDescriptor); } finally { closeSync(directoryDescriptor); }
    this.captureFileSignature();
    return complete;
  }

  private appendEntry<T extends Omit<LedgerEntry, "entryHash">>(entry: T): LedgerEntry {
    const complete = { ...entry, entryHash: hashEntry(entry) } as LedgerEntry;
    if (this.ledgerPath === ":memory:") { this.inMemoryEntries.push(complete); return complete; }
    const directory = dirname(this.ledgerPath);
    mkdirSync(directory, { recursive: true });
    const existed = existsSync(this.ledgerPath);
    const descriptor = openSync(this.ledgerPath, "a", 0o600);
    try {
      const bytes = Buffer.from(JSON.stringify(complete) + "\n", "utf8");
      let offset = 0;
      while (offset < bytes.length) offset += writeSync(descriptor, bytes, offset, bytes.length - offset);
      fsyncSync(descriptor);
    } finally { closeSync(descriptor); }
    if (!existed) {
      const directoryDescriptor = openSync(directory, "r");
      try { fsyncSync(directoryDescriptor); } finally { closeSync(directoryDescriptor); }
    }
    this.captureFileSignature();
    return complete;
  }

  private captureFileSignature(): void {
    if (this.ledgerPath === ":memory:") return;
    const stats = statSync(this.ledgerPath);
    this.fileSignature = [stats.dev, stats.ino, stats.size, stats.mtimeMs].join(":");
  }

  private applyBootstrap(entry: BootstrapEntry): void {
    const apply = this.database.transaction(() => {
      const findTombstone = this.database.prepare("SELECT principal_id, source_type, source_ref, source_locator, deleted_at, released_at, release_reason_code FROM memory_deletion_tombstones WHERE id = ?");
      const insertTombstone = this.database.prepare("INSERT INTO memory_deletion_tombstones (id, principal_id, source_type, source_ref, source_locator, deleted_at, released_at, release_reason_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
      const findMemories = this.database.prepare("SELECT DISTINCT memory_id FROM memory_sources WHERE principal_id = ? AND source_type = ? AND source_ref = ? AND (? IS NULL OR source_locator IS ?)");
      const removeFts = this.database.prepare("DELETE FROM memory_fts WHERE principal_id = ? AND memory_id = ?");
      const detachEvents = this.database.prepare("UPDATE memory_events SET memory_id = NULL WHERE principal_id = ? AND memory_id = ?");
      const detachSupersedes = this.database.prepare("UPDATE memory_items SET supersedes_memory_id = NULL WHERE principal_id = ? AND supersedes_memory_id = ?");
      const removeItem = this.database.prepare("DELETE FROM memory_items WHERE principal_id = ? AND id = ?");
      for (const t of entry.tombstones) {
        const existing = findTombstone.get(t.id) as {
          principal_id: string; source_type: string; source_ref: string; source_locator: string | null;
          deleted_at: string; released_at: string | null; release_reason_code: string | null;
        } | undefined;
        if (existing) {
          if (existing.principal_id !== t.principalId || existing.source_type !== t.sourceType ||
              existing.source_ref !== t.sourceRef || existing.source_locator !== t.sourceLocator ||
              existing.deleted_at !== t.deletedAt || existing.released_at !== (t.releasedAt ?? null) ||
              existing.release_reason_code !== (t.releaseReasonCode ?? null)) {
            throw new Error("MEMORY_LEDGER_BOOTSTRAP_TOMBSTONE_MISMATCH");
          }
        } else {
          insertTombstone.run(t.id, t.principalId, t.sourceType, t.sourceRef, t.sourceLocator,
            t.deletedAt, t.releasedAt ?? null, t.releaseReasonCode ?? null);
        }
        if ((t.releasedAt ?? null) !== null) continue;
        const memories = findMemories.all(t.principalId, t.sourceType, t.sourceRef,
          t.sourceLocator, t.sourceLocator) as Array<{ memory_id: string }>;
        for (const memory of memories) {
          removeFts.run(t.principalId, memory.memory_id);
          detachEvents.run(t.principalId, memory.memory_id);
          detachSupersedes.run(t.principalId, memory.memory_id);
          removeItem.run(t.principalId, memory.memory_id);
        }
      }
      this.database.prepare("UPDATE memory_deletion_ledger_state SET ledger_id = ?, initialized = 1, last_sequence = ?, last_hash = ?, updated_at = ? WHERE singleton_id = 1")
        .run(entry.ledgerId, entry.sequence, entry.entryHash, entry.recordedAt);
    });
    apply();
  }

  private applyDeleteWithinTransaction(entry: DeleteEntry): void {
      const insert = this.database.prepare("INSERT INTO memory_deletion_tombstones (id, principal_id, source_type, source_ref, source_locator, deleted_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING");
      for (const t of entry.tombstones) insert.run(t.id, t.principalId, t.sourceType, t.sourceRef, t.sourceLocator, t.deletedAt);

      const find = this.database.prepare("SELECT DISTINCT memory_id FROM memory_sources WHERE principal_id = ? AND source_type = ? AND source_ref = ? AND (? IS NULL OR source_locator IS ?)");
      const ids = new Set<string>([entry.memoryId]);
      for (const t of entry.tombstones) {
        const rows = find.all(t.principalId, t.sourceType, t.sourceRef, t.sourceLocator, t.sourceLocator) as Array<{ memory_id: string }>;
        for (const row of rows) ids.add(row.memory_id);
      }
      const removeFts = this.database.prepare("DELETE FROM memory_fts WHERE principal_id = ? AND memory_id = ?");
      const detachEvents = this.database.prepare("UPDATE memory_events SET memory_id = NULL WHERE principal_id = ? AND memory_id = ?");
      const detachSupersedes = this.database.prepare("UPDATE memory_items SET supersedes_memory_id = NULL WHERE principal_id = ? AND supersedes_memory_id = ?");
      const removeItem = this.database.prepare("DELETE FROM memory_items WHERE principal_id = ? AND id = ?");
      for (const id of ids) {
        removeFts.run(entry.principalId, id);
        detachEvents.run(entry.principalId, id);
        detachSupersedes.run(entry.principalId, id);
        removeItem.run(entry.principalId, id);
      }
      this.database.prepare("INSERT INTO memory_events (id, principal_id, memory_id, event_type, actor_type, actor_id, reason_code, metadata_json, recorded_at) VALUES (?, ?, NULL, 'deleted', ?, ?, ?, ?, ?)")
        .run(randomUUID(), entry.principalId, entry.actorType, entry.actorId, entry.reasonCode, JSON.stringify({ tombstoneIds: entry.tombstones.map(t => t.id) }), entry.recordedAt);
      this.database.prepare("UPDATE memory_deletion_ledger_state SET ledger_id = ?, initialized = 1, last_sequence = ?, last_hash = ?, updated_at = ? WHERE singleton_id = 1")
        .run(entry.ledgerId, entry.sequence, entry.entryHash, entry.recordedAt);
  }

  private applyDelete(entry: DeleteEntry): void {
    const apply = this.database.transaction(() => this.applyDeleteWithinTransaction(entry));
    apply();
  }

  private applyReleaseCommit(entry: ReleaseCommitEntry): void {
    const apply = this.database.transaction(() => {
      const update = this.database.prepare("UPDATE memory_deletion_tombstones SET released_at = ?, release_reason_code = 'USER_EXPLICIT_REMEMBER' WHERE id = ? AND principal_id = ?");
      const event = this.database.prepare("INSERT INTO memory_events (id, principal_id, memory_id, event_type, actor_type, actor_id, reason_code, metadata_json, recorded_at) VALUES (?, ?, ?, 'suppression_released', ?, ?, 'USER_EXPLICIT_REMEMBER', ?, ?)");
      const memoryExists = this.database.prepare("SELECT 1 FROM memory_items WHERE principal_id = ? AND id = ?");
      for (const tombstoneId of entry.tombstoneIds) {
        const updated = update.run(entry.recordedAt, tombstoneId, entry.principalId);
        if (updated.changes !== 1) throw new Error("MEMORY_LEDGER_RELEASE_TOMBSTONE_MISSING");
        const memoryId = memoryExists.get(entry.principalId, entry.memoryId) ? entry.memoryId : null;
        event.run(randomUUID(), entry.principalId, memoryId, entry.actorType, entry.actorId,
          JSON.stringify({ tombstoneId, intentId: entry.intentId }), entry.recordedAt);
      }
      this.database.prepare("UPDATE memory_deletion_ledger_state SET ledger_id = ?, initialized = 1, last_sequence = ?, last_hash = ?, updated_at = ? WHERE singleton_id = 1")
        .run(entry.ledgerId, entry.sequence, entry.entryHash, entry.recordedAt);
    });
    apply();
  }

  private reconcileIncompleteReleaseIntents(entries: LedgerEntry[]): void {
    const committed = new Set(entries.filter((entry): entry is ReleaseCommitEntry =>
      entry.eventType === "release_commit"
    ).map(entry => entry.intentId));
    const incomplete = entries.filter((entry): entry is ReleaseIntentEntry =>
      entry.eventType === "release_intent" && !committed.has(entry.intentId)
    );
    for (const intent of incomplete) {
      const recover = this.database.transaction(() => {
        const getTombstone = this.database.prepare("SELECT principal_id, source_type, source_ref, source_locator FROM memory_deletion_tombstones WHERE id = ?");
        const reactivate = this.database.prepare("UPDATE memory_deletion_tombstones SET released_at = NULL, release_reason_code = NULL WHERE id = ? AND principal_id = ?");
        const find = this.database.prepare("SELECT DISTINCT memory_id FROM memory_sources WHERE principal_id = ? AND source_type = ? AND source_ref = ? AND (? IS NULL OR source_locator IS ?)");
        const removeFts = this.database.prepare("DELETE FROM memory_fts WHERE principal_id = ? AND memory_id = ?");
        const detachEvents = this.database.prepare("UPDATE memory_events SET memory_id = NULL WHERE principal_id = ? AND memory_id = ?");
        const detachSupersedes = this.database.prepare("UPDATE memory_items SET supersedes_memory_id = NULL WHERE principal_id = ? AND supersedes_memory_id = ?");
        const removeItem = this.database.prepare("DELETE FROM memory_items WHERE principal_id = ? AND id = ?");
        for (const tombstoneId of intent.tombstoneIds) {
          const tombstone = getTombstone.get(tombstoneId) as {
            principal_id: string; source_type: string; source_ref: string; source_locator: string | null;
          } | undefined;
          if (!tombstone || tombstone.principal_id !== intent.principalId) {
            throw new Error("MEMORY_LEDGER_RELEASE_TOMBSTONE_MISSING");
          }
          reactivate.run(tombstoneId, intent.principalId);
          const memories = find.all(
            intent.principalId, tombstone.source_type, tombstone.source_ref,
            tombstone.source_locator, tombstone.source_locator
          ) as Array<{ memory_id: string }>;
          for (const memory of memories) {
            removeFts.run(intent.principalId, memory.memory_id);
            detachEvents.run(intent.principalId, memory.memory_id);
            detachSupersedes.run(intent.principalId, memory.memory_id);
            removeItem.run(intent.principalId, memory.memory_id);
          }
        }
      });
      recover();
    }
  }

  private applyEntry(entry: LedgerEntry): void {
    if (entry.eventType === "bootstrap") { this.applyBootstrap(entry); return; }
    if (entry.eventType === "delete") { this.applyDelete(entry); return; }
    if (entry.eventType === "release_commit") { this.applyReleaseCommit(entry); return; }
    const apply = this.database.transaction(() => {
      this.database.prepare("UPDATE memory_deletion_ledger_state SET ledger_id = ?, initialized = 1, last_sequence = ?, last_hash = ?, updated_at = ? WHERE singleton_id = 1")
        .run(entry.ledgerId, entry.sequence, entry.entryHash, entry.recordedAt);
    });
    apply();
  }

  initializeAndReplay(): void {
    if (this.blocked) throw new Error("MEMORY_LEDGER_UNAVAILABLE");
    try {
      let state = this.readState();
      let entries = this.readEntries();
      if (entries.length === 0) {
        if (state.initialized === 1) throw new Error("MEMORY_LEDGER_MISSING");
        const initial = this.appendEntry({
          sequence: 1, ledgerId: randomUUID(), eventType: "initialize",
          recordedAt: new Date().toISOString(), previousHash: ZERO_HASH
        }) as InitializeEntry;
        entries = [initial];
      }
      if (state.initialized === 0 && entries.length === 1 && entries[0]!.eventType === "initialize") {
        const legacyTombstones = this.database.prepare("SELECT id, principal_id, source_type, source_ref, source_locator, deleted_at, released_at, release_reason_code FROM memory_deletion_tombstones ORDER BY deleted_at, id")
          .all() as Array<{
            id: string; principal_id: string; source_type: MemoryDeletionLedgerTombstone["sourceType"];
            source_ref: string; source_locator: string | null; deleted_at: string;
            released_at: string | null; release_reason_code: string | null;
          }>;
        if (legacyTombstones.length > 0) {
          const previous = entries[0]!;
          const bootstrap = this.appendEntry({
            sequence: 2,
            ledgerId: previous.ledgerId,
            eventType: "bootstrap",
            tombstones: legacyTombstones.map(t => ({
              id: t.id, principalId: t.principal_id, sourceType: t.source_type,
              sourceRef: t.source_ref, sourceLocator: t.source_locator,
              deletedAt: t.deleted_at, releasedAt: t.released_at,
              releaseReasonCode: t.release_reason_code
            })),
            recordedAt: new Date().toISOString(),
            previousHash: previous.entryHash
          }) as BootstrapEntry;
          entries.push(bootstrap);
        }
      }
      if (state.initialized === 0 && entries.length > 1 && !entries.some(entry => entry.eventType === "bootstrap")) {
        const legacyCount = this.database.prepare("SELECT COUNT(*) AS count FROM memory_deletion_tombstones").get() as { count: number };
        if (legacyCount.count > 0) throw new Error("MEMORY_LEDGER_LEGACY_TOMBSTONES_UNACCOUNTED");
      }
      const firstEntry = entries[0]!;
      if (firstEntry.eventType === "recovery") {
        const recoveryAlreadyCommitted = state.initialized === 1 && state.ledger_id === firstEntry.ledgerId &&
          state.last_sequence === 1 && state.last_hash === firstEntry.entryHash;
        const recoveryNeedsCheckpointReplay = state.initialized === 1 &&
          state.ledger_id === firstEntry.previousLedgerId && state.last_sequence === firstEntry.previousSequence &&
          state.last_hash === firstEntry.priorCheckpointHash;
        if (recoveryNeedsCheckpointReplay) {
          this.applyEntry(firstEntry);
          state = this.readState();
        } else if (!recoveryAlreadyCommitted) {
          throw new Error("MEMORY_LEDGER_RECOVERY_CHECKPOINT_MISMATCH");
        }
      }
      const ledgerId = entries[0]!.ledgerId;
      if (state.initialized === 1 && state.ledger_id !== ledgerId) throw new Error("MEMORY_LEDGER_ID_MISMATCH");
      if (state.initialized === 1) {
        if (state.last_sequence > entries.length) throw new Error("MEMORY_LEDGER_CHECKPOINT_AHEAD");
        if (state.last_sequence > 0 && entries[state.last_sequence - 1]!.entryHash !== state.last_hash) {
          throw new Error("MEMORY_LEDGER_CHECKPOINT_HASH_MISMATCH");
        }
      } else if (state.last_sequence !== 0) throw new Error("MEMORY_LEDGER_UNINITIALIZED_CHECKPOINT_INVALID");
      for (const entry of entries) if (entry.sequence > state.last_sequence) this.applyEntry(entry);
      this.reconcileIncompleteReleaseIntents(entries);
      const finalState = this.readState();
      if (finalState.initialized !== 1 || finalState.ledger_id !== ledgerId ||
          finalState.last_sequence !== entries.length || finalState.last_hash !== entries.at(-1)!.entryHash) {
        throw new Error("MEMORY_LEDGER_REPLAY_INCOMPLETE");
      }
      this.captureFileSignature();
    } catch (error) { this.blocked = true; throw error; }
  }

  assessMissingInitialLedgerRecovery(): {
    eligible: boolean;
    reason: string;
    previousLedgerId: string;
    previousSequence: number;
    previousHash: string;
    tombstoneCount: number;
    deletedEventCount: number;
  } {
    const state = this.readState();
    const tombstoneCount = (this.database.prepare("SELECT COUNT(*) AS count FROM memory_deletion_tombstones")
      .get() as { count: number }).count;
    const deletedEventCount = (this.database.prepare("SELECT COUNT(*) AS count FROM memory_events WHERE event_type = 'deleted'")
      .get() as { count: number }).count;
    let reason = "eligible";
    if (this.ledgerPath === ":memory:") reason = "persistent_ledger_required";
    else if (existsSync(this.ledgerPath)) reason = "ledger_file_exists";
    else if (state.initialized !== 1) reason = "checkpoint_not_initialized";
    else if (!state.ledger_id || state.ledger_id === "pending-initialization" || !/^[a-f0-9]{64}$/.test(state.last_hash)) reason = "checkpoint_invalid";
    else if (state.last_sequence !== 1) reason = "checkpoint_not_initial_only";
    else if (tombstoneCount !== 0) reason = "deletion_tombstones_exist";
    else if (deletedEventCount !== 0) reason = "deleted_memory_events_exist";
    return {
      eligible: reason === "eligible",
      reason,
      previousLedgerId: state.ledger_id,
      previousSequence: state.last_sequence,
      previousHash: state.last_hash,
      tombstoneCount,
      deletedEventCount
    };
  }

  recoverMissingInitialLedger(): { ledgerId: string; sequence: number; entryHash: string } {
    const assessment = this.assessMissingInitialLedgerRecovery();
    if (!assessment.eligible) throw new Error("MEMORY_LEDGER_RECOVERY_NOT_SAFE:" + assessment.reason);
    const recordedAt = new Date().toISOString();
    const recover = this.database.transaction(() => {
      const latest = this.readState();
      if (latest.initialized !== 1 || latest.ledger_id !== assessment.previousLedgerId ||
          latest.last_sequence !== assessment.previousSequence || latest.last_hash !== assessment.previousHash) {
        throw new Error("MEMORY_LEDGER_RECOVERY_CHECKPOINT_CHANGED");
      }
      const tombstoneCount = (this.database.prepare("SELECT COUNT(*) AS count FROM memory_deletion_tombstones")
        .get() as { count: number }).count;
      const deletedEventCount = (this.database.prepare("SELECT COUNT(*) AS count FROM memory_events WHERE event_type = 'deleted'")
        .get() as { count: number }).count;
      if (existsSync(this.ledgerPath) || tombstoneCount !== 0 || deletedEventCount !== 0) {
        throw new Error("MEMORY_LEDGER_RECOVERY_SAFETY_GATE_CHANGED");
      }
      const recovery = this.appendRecoveryEntryExclusive({
        sequence: 1,
        ledgerId: randomUUID(),
        eventType: "recovery",
        recoveryType: "missing_initial_ledger",
        previousLedgerId: assessment.previousLedgerId,
        previousSequence: 1,
        priorCheckpointHash: assessment.previousHash,
        tombstoneCount: 0,
        deletedEventCount: 0,
        reasonCode: "MISSING_INITIAL_LEDGER_NO_DELETE_HISTORY",
        recordedAt,
        previousHash: ZERO_HASH
      }) as RecoveryEntry;
      this.database.prepare("UPDATE memory_deletion_ledger_state SET ledger_id = ?, initialized = 1, last_sequence = 1, last_hash = ?, updated_at = ? WHERE singleton_id = 1")
        .run(recovery.ledgerId, recovery.entryHash, recovery.recordedAt);
      return recovery;
    });
    let recovery: RecoveryEntry;
    try { recovery = recover.immediate(); } catch (error) { this.blocked = true; throw error; }
    this.blocked = false;
    this.captureFileSignature();
    return { ledgerId: recovery.ledgerId, sequence: recovery.sequence, entryHash: recovery.entryHash };
  }

  verify(): {
    ledgerId: string;
    sequence: number;
    checkpointSequence: number;
    lastHash: string;
    replayRequired: boolean;
    pendingReleaseIntents: number;
    activeTombstones: number;
    releasedTombstones: number;
  } {
    const state = this.readState();
    const entries = this.readEntries();
    if (entries.length === 0) throw new Error("MEMORY_LEDGER_MISSING");
    const ledgerId = entries[0]!.ledgerId;
    if (state.initialized === 1 && state.ledger_id !== ledgerId) throw new Error("MEMORY_LEDGER_ID_MISMATCH");
    if (state.initialized === 0 && state.ledger_id !== "pending-initialization") throw new Error("MEMORY_LEDGER_UNINITIALIZED_CHECKPOINT_INVALID");
    if (state.initialized !== 1 && state.initialized !== 0) throw new Error("MEMORY_LEDGER_INITIALIZATION_STATE_INVALID");
    if (state.initialized === 1) {
      if (state.last_sequence < 1) throw new Error("MEMORY_LEDGER_CHECKPOINT_INVALID");
      if (state.last_sequence > entries.length) throw new Error("MEMORY_LEDGER_CHECKPOINT_AHEAD");
      if (state.last_sequence > 0 && entries[state.last_sequence - 1]!.entryHash !== state.last_hash) {
        throw new Error("MEMORY_LEDGER_CHECKPOINT_HASH_MISMATCH");
      }
    } else if (state.last_sequence !== 0) {
      throw new Error("MEMORY_LEDGER_UNINITIALIZED_CHECKPOINT_INVALID");
    }
    const counts = state.initialized === 1 && entries.length === state.last_sequence
      ? this.assertSqliteTombstoneConsistency(entries, state.last_sequence)
      : this.database.prepare("SELECT SUM(CASE WHEN released_at IS NULL THEN 1 ELSE 0 END) AS active, SUM(CASE WHEN released_at IS NOT NULL THEN 1 ELSE 0 END) AS released FROM memory_deletion_tombstones")
        .get() as { active: number | null; released: number | null };
    const intents = new Set<string>();
    const committed = new Set<string>();
    for (const entry of entries) {
      if (entry.eventType === "release_intent") intents.add(entry.intentId);
      if (entry.eventType === "release_commit") committed.add(entry.intentId);
    }
    return {
      ledgerId,
      sequence: entries.length,
      checkpointSequence: state.last_sequence,
      lastHash: entries.at(-1)!.entryHash,
      replayRequired: state.initialized === 0 || entries.length > state.last_sequence,
      pendingReleaseIntents: [...intents].filter(id => !committed.has(id)).length,
      activeTombstones: counts.active ?? 0,
      releasedTombstones: counts.released ?? 0
    };
  }

  assertReady(): void {
    if (this.blocked) throw new Error("MEMORY_LEDGER_UNAVAILABLE");
    if (this.ledgerPath !== ":memory:") {
      try {
        const stats = statSync(this.ledgerPath);
        const signature = [stats.dev, stats.ino, stats.size, stats.mtimeMs].join(":");
        if (!this.fileSignature || signature !== this.fileSignature) throw new Error("MEMORY_LEDGER_RUNTIME_FILE_CHANGED");
      } catch {
        this.blocked = true;
        throw new Error("MEMORY_LEDGER_UNAVAILABLE");
      }
    }
  }

  getStatus(): {
    ledgerId: string;
    sequence: number;
    lastHash: string;
    totalEntries: number;
    activeTombstones: number;
    releasedTombstones: number;
  } {
    this.assertReady();
    const state = this.readState();
    const entries = this.readEntries();
    if (state.initialized !== 1 || entries.length !== state.last_sequence ||
        entries.at(-1)?.entryHash !== state.last_hash) {
      this.blocked = true;
      throw new Error("MEMORY_LEDGER_CHECKPOINT_MISMATCH");
    }
    const counts = this.assertSqliteTombstoneConsistency(entries, state.last_sequence);
    return {
      ledgerId: state.ledger_id,
      sequence: state.last_sequence,
      lastHash: state.last_hash,
      totalEntries: entries.length,
      activeTombstones: counts.active ?? 0,
      releasedTombstones: counts.released ?? 0
    };
  }

  markUnavailable(): void {
    this.blocked = true;
  }

  beginSuppressionRelease(principalId: string, tombstoneIds: string[]): MemorySuppressionReleaseIntent {
    this.assertReady();
    if (!principalId || tombstoneIds.length === 0 || new Set(tombstoneIds).size !== tombstoneIds.length) {
      throw new Error("MEMORY_LEDGER_RELEASE_INPUT_INVALID");
    }
    const state = this.readState();
    const entries = this.readEntries();
    if (state.initialized !== 1 || entries.length !== state.last_sequence ||
        entries.at(-1)?.entryHash !== state.last_hash) {
      this.blocked = true;
      throw new Error("MEMORY_LEDGER_CHANGED_OR_CHECKPOINT_MISMATCH");
    }
    const intentId = randomUUID();
    try {
      const entry = this.appendEntry({
        sequence: state.last_sequence + 1,
        ledgerId: state.ledger_id,
        eventType: "release_intent",
        intentId,
        principalId,
        tombstoneIds,
        recordedAt: new Date().toISOString(),
        previousHash: state.last_hash
      }) as ReleaseIntentEntry;
      this.pendingReleaseIntent = true;
      return {
        intentId: entry.intentId,
        principalId: entry.principalId,
        tombstoneIds: [...entry.tombstoneIds],
        sequence: entry.sequence,
        ledgerId: entry.ledgerId,
        previousHash: entry.previousHash,
        entryHash: entry.entryHash
      };
    } catch (error) {
      this.blocked = true;
      throw error;
    }
  }

  stageSuppressionRelease(intent: MemorySuppressionReleaseIntent, releasedAt: string): void {
    this.assertReady();
    if (!this.pendingReleaseIntent) throw new Error("MEMORY_LEDGER_RELEASE_INTENT_NOT_PENDING");
    const update = this.database.prepare("UPDATE memory_deletion_tombstones SET released_at = ?, release_reason_code = 'USER_EXPLICIT_REMEMBER' WHERE id = ? AND principal_id = ? AND released_at IS NULL");
    let updated = 0;
    for (const id of intent.tombstoneIds) updated += update.run(releasedAt, id, intent.principalId).changes;
    if (updated !== intent.tombstoneIds.length) throw new Error("MEMORY_LEDGER_RELEASE_TOMBSTONE_MISMATCH");
  }

  commitSuppressionRelease(
    intent: MemorySuppressionReleaseIntent,
    memoryId: string,
    actor: { actorType: "user" | "system"; actorId: string | null },
    recordedAt: string
  ): void {
    if (!this.pendingReleaseIntent) throw new Error("MEMORY_LEDGER_RELEASE_INTENT_NOT_PENDING");
    const state = this.readState();
    const entries = this.readEntries();
    const latest = entries.at(-1);
    if (state.initialized !== 1 || latest?.eventType !== "release_intent" ||
        latest.intentId !== intent.intentId || latest.entryHash !== intent.entryHash ||
        latest.sequence !== state.last_sequence + 1 || latest.ledgerId !== state.ledger_id) {
      this.blocked = true;
      throw new Error("MEMORY_LEDGER_RELEASE_INTENT_MISMATCH");
    }
    try {
      const commit = this.appendEntry({
        sequence: latest.sequence + 1,
        ledgerId: latest.ledgerId,
        eventType: "release_commit",
        intentId: intent.intentId,
        principalId: intent.principalId,
        memoryId,
        tombstoneIds: intent.tombstoneIds,
        actorType: actor.actorType,
        actorId: actor.actorId,
        recordedAt,
        previousHash: latest.entryHash
      }) as ReleaseCommitEntry;
      const apply = this.database.transaction(() => {
        const event = this.database.prepare("INSERT INTO memory_events (id, principal_id, memory_id, event_type, actor_type, actor_id, reason_code, metadata_json, recorded_at) VALUES (?, ?, ?, 'suppression_released', ?, ?, 'USER_EXPLICIT_REMEMBER', ?, ?)");
        for (const tombstoneId of intent.tombstoneIds) {
          const tombstone = this.database.prepare("SELECT released_at, release_reason_code FROM memory_deletion_tombstones WHERE id = ? AND principal_id = ?")
            .get(tombstoneId, intent.principalId) as { released_at: string | null; release_reason_code: string | null } | undefined;
          if (!tombstone || !tombstone.released_at || tombstone.release_reason_code !== "USER_EXPLICIT_REMEMBER") {
            throw new Error("MEMORY_LEDGER_RELEASE_TOMBSTONE_MISMATCH");
          }
          event.run(randomUUID(), intent.principalId, memoryId, actor.actorType, actor.actorId,
            JSON.stringify({ tombstoneId, intentId: intent.intentId }), recordedAt);
        }
        this.database.prepare("UPDATE memory_deletion_ledger_state SET ledger_id = ?, initialized = 1, last_sequence = ?, last_hash = ?, updated_at = ? WHERE singleton_id = 1")
          .run(commit.ledgerId, commit.sequence, commit.entryHash, commit.recordedAt);
      });
      apply();
      this.pendingReleaseIntent = false;
    } catch (error) {
      this.blocked = true;
      throw error;
    }
  }

  listRecentAudit(limit = 100): Array<{
    sequence: number;
    principalId: string;
    memoryId: string;
    eventType: "delete" | "release_commit";
    recordedAt: string;
    reasonCode: string;
    actorType: "user" | "system";
    actorId: string | null;
    tombstoneCount: number;
    entryHash: string;
  }> {
    this.assertReady();
    const state = this.readState();
    const entries = this.readEntries();
    if (state.initialized !== 1 || entries.length !== state.last_sequence ||
        entries.at(-1)?.entryHash !== state.last_hash) {
      this.blocked = true;
      throw new Error("MEMORY_LEDGER_CHECKPOINT_MISMATCH");
    }
    type AuditRow = {
      sequence: number; principalId: string; memoryId: string;
      eventType: "delete" | "release_commit"; recordedAt: string;
      reasonCode: string; actorType: "user" | "system"; actorId: string | null;
      tombstoneCount: number; entryHash: string;
    };
    const rows: AuditRow[] = [];
    for (const entry of entries) {
      if (entry.eventType === "delete") {
        rows.push({
          sequence: entry.sequence, principalId: entry.principalId, memoryId: entry.memoryId,
          eventType: "delete", recordedAt: entry.recordedAt, reasonCode: entry.reasonCode,
          actorType: entry.actorType, actorId: entry.actorId,
          tombstoneCount: entry.tombstones.length, entryHash: entry.entryHash
        });
      } else if (entry.eventType === "release_commit") {
        rows.push({
          sequence: entry.sequence, principalId: entry.principalId, memoryId: entry.memoryId,
          eventType: "release_commit", recordedAt: entry.recordedAt,
          reasonCode: "USER_EXPLICIT_REMEMBER", actorType: entry.actorType, actorId: entry.actorId,
          tombstoneCount: entry.tombstoneIds.length, entryHash: entry.entryHash
        });
      }
    }
    const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 500));
    return rows.slice(-safeLimit).reverse();
  }

  listMemoryAudit(principalId: string, memoryId: string): Array<{
    sequence: number;
    eventType: "delete" | "release_commit";
    recordedAt: string;
    reasonCode: string;
    actorType: "user" | "system";
    actorId: string | null;
    tombstoneCount: number;
    sourceReferences: Array<{ sourceType: string; sourceRef: string; sourceLocator: string | null }>;
    entryHash: string;
  }> {
    this.assertReady();
    const state = this.readState();
    const entries = this.readEntries();
    if (state.initialized !== 1 || entries.length !== state.last_sequence ||
        entries.at(-1)?.entryHash !== state.last_hash) {
      this.blocked = true;
      throw new Error("MEMORY_LEDGER_CHECKPOINT_MISMATCH");
    }
    type MemoryAuditRow = {
      sequence: number; eventType: "delete" | "release_commit"; recordedAt: string;
      reasonCode: string; actorType: "user" | "system"; actorId: string | null;
      tombstoneCount: number;
      sourceReferences: Array<{ sourceType: string; sourceRef: string; sourceLocator: string | null }>;
      entryHash: string;
    };
    const rows: MemoryAuditRow[] = [];
    for (const entry of entries) {
      if (!("principalId" in entry) || !("memoryId" in entry)) continue;
      if (entry.principalId !== principalId || entry.memoryId !== memoryId) continue;
      if (entry.eventType === "delete") {
        rows.push({
          sequence: entry.sequence, eventType: "delete", recordedAt: entry.recordedAt,
          reasonCode: entry.reasonCode, actorType: entry.actorType, actorId: entry.actorId,
          tombstoneCount: entry.tombstones.length,
          sourceReferences: entry.tombstones.map(item => ({
            sourceType: item.sourceType, sourceRef: item.sourceRef, sourceLocator: item.sourceLocator
          })),
          entryHash: entry.entryHash
        });
      } else if (entry.eventType === "release_commit") {
        rows.push({
          sequence: entry.sequence, eventType: "release_commit", recordedAt: entry.recordedAt,
          reasonCode: "USER_EXPLICIT_REMEMBER", actorType: entry.actorType, actorId: entry.actorId,
          tombstoneCount: entry.tombstoneIds.length, sourceReferences: [], entryHash: entry.entryHash
        });
      }
    }
    return rows;
  }

  deleteMemory(input: {
    principalId: string; memoryId: string; reasonCode: string;
    actorType: "user" | "system"; actorId: string | null;
    tombstones: MemoryDeletionLedgerTombstone[];
  }): void {
    this.assertReady();
    let appended = false;
    const commit = this.database.transaction(() => {
      const state = this.readState();
      if (state.initialized !== 1) throw new Error("MEMORY_LEDGER_NOT_INITIALIZED");
      const entries = this.readEntries();
      if (entries.length !== state.last_sequence || entries.at(-1)?.entryHash !== state.last_hash) {
        throw new Error("MEMORY_LEDGER_CHANGED_OR_CHECKPOINT_MISMATCH");
      }
      const entry = this.appendEntry({
        sequence: state.last_sequence + 1, ledgerId: state.ledger_id, eventType: "delete",
        principalId: input.principalId, memoryId: input.memoryId, reasonCode: input.reasonCode,
        actorType: input.actorType, actorId: input.actorId,
        tombstones: input.tombstones, recordedAt: new Date().toISOString(), previousHash: state.last_hash
      }) as DeleteEntry;
      appended = true;
      this.applyDeleteWithinTransaction(entry);
    });
    try { commit(); } catch (error) { if (appended) this.blocked = true; throw error; }
  }
}
