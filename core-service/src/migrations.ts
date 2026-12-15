import type { CoreDatabase } from "./database.js";

export interface CoreMigration {
  version: number;
  name: string;
  up(database: CoreDatabase): void;
}

export function runMigrations(database: CoreDatabase, migrations: CoreMigration[]): void {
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

  const latestRegistered = ordered.at(-1)?.version ?? 0;
  const latestApplied = database.prepare(
    "SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations"
  ).get() as { version: number };

  if (latestApplied.version > latestRegistered) {
    throw new Error("CORE_DATABASE_SCHEMA_NEWER_THAN_CODE");
  }

  for (const migration of ordered) {
    const applied = database.prepare(
      "SELECT name FROM schema_migrations WHERE version = ?"
    ).get(migration.version) as { name: string } | undefined;

    if (applied) {
      if (applied.name !== migration.name) {
        throw new Error("CORE_MIGRATION_NAME_MISMATCH");
      }
      continue;
    }

    const apply = database.transaction(() => {
      migration.up(database);
      database.prepare(
        "INSERT INTO schema_migrations (version, name) VALUES (?, ?)"
      ).run(migration.version, migration.name);
    });
    apply();
  }
}
