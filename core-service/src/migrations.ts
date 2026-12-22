import type { CoreDatabase } from "./database.js";

export interface CoreMigration {
  version: number;
  name: string;
  up(database: CoreDatabase): void;
}

export interface CoreMigrationPlan {
  currentVersion: number;
  latestVersion: number;
  applied: Array<{ version: number; name: string }>;
  pending: Array<{ version: number; name: string }>;
}

function orderAndValidateMigrations(migrations: CoreMigration[]): CoreMigration[] {
  const ordered = [...migrations].sort((a, b) => a.version - b.version);
  const seenVersions = new Set<number>();
  const seenNames = new Set<string>();

  for (const [index, migration] of ordered.entries()) {
    if (!Number.isInteger(migration.version) || migration.version < 1 ||
        typeof migration.name !== "string" || !migration.name.trim() ||
        typeof migration.up !== "function") {
      throw new Error("CORE_INVALID_MIGRATION_DEFINITION");
    }
    if (migration.version !== index + 1) {
      throw new Error("CORE_MIGRATION_SEQUENCE_INVALID");
    }
    if (seenVersions.has(migration.version) || seenNames.has(migration.name)) {
      throw new Error("CORE_DUPLICATE_MIGRATION_DEFINITION");
    }
    seenVersions.add(migration.version);
    seenNames.add(migration.name);
  }
  return ordered;
}

/** Read-only inspection. It never creates schema objects or applies migrations. */
export function inspectMigrationPlan(database: CoreDatabase, migrations: CoreMigration[]): CoreMigrationPlan {
  const ordered = orderAndValidateMigrations(migrations);
  const latestVersion = ordered.at(-1)?.version ?? 0;
  const rows = database.prepare(
    "SELECT version, name FROM schema_migrations ORDER BY version"
  ).all() as Array<{ version: number; name: string }>;
  const registered = new Map(ordered.map(migration => [migration.version, migration]));
  const applied: Array<{ version: number; name: string }> = [];

  for (const [index, row] of rows.entries()) {
    if (row.version !== index + 1) throw new Error("CORE_MIGRATION_HISTORY_GAP");
    if (row.version > latestVersion) throw new Error("CORE_DATABASE_SCHEMA_NEWER_THAN_CODE");
    const migration = registered.get(row.version);
    if (!migration) throw new Error("CORE_DATABASE_SCHEMA_NEWER_THAN_CODE");
    if (migration.name !== row.name) throw new Error("CORE_MIGRATION_NAME_MISMATCH");
    applied.push({ version: row.version, name: row.name });
  }

  const appliedVersions = new Set(applied.map(row => row.version));
  const pending = ordered
    .filter(migration => !appliedVersions.has(migration.version))
    .map(migration => ({ version: migration.version, name: migration.name }));

  return {
    currentVersion: applied.at(-1)?.version ?? 0,
    latestVersion,
    applied,
    pending
  };
}

export function runMigrations(database: CoreDatabase, migrations: CoreMigration[]): void {
  const ordered = orderAndValidateMigrations(migrations);
  const plan = inspectMigrationPlan(database, ordered);
  const byVersion = new Map(ordered.map(migration => [migration.version, migration]));

  for (const pending of plan.pending) {
    const migration = byVersion.get(pending.version);
    if (!migration) throw new Error("CORE_MIGRATION_PLAN_INVALID");
    const apply = database.transaction(() => {
      migration.up(database);
      database.prepare(
        "INSERT INTO schema_migrations (version, name) VALUES (?, ?)"
      ).run(migration.version, migration.name);
    });
    apply();
  }
}
