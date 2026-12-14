import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { buildApp } from "../src/app.js";
import { openDatabase } from "../src/database.js";

const temporaryDirectories: string[] = [];

function temporaryDatabasePath(): string {
  const directory = mkdtempSync(join(tmpdir(), "guifen-core-test-"));
  temporaryDirectories.push(directory);
  return join(directory, "core.sqlite");
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("Core service foundation", () => {
  it("reports liveness without exposing internal details", async () => {
    const app = buildApp({ databasePath: temporaryDatabasePath(), logger: false });
    const response = await app.inject({ method: "GET", url: "/health/live" });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), {
      status: "alive",
      service: "guifen-core"
    });

    await app.close();
  });

  it("reports readiness only after the database probe succeeds", async () => {
    const app = buildApp({ databasePath: temporaryDatabasePath(), logger: false });
    const response = await app.inject({ method: "GET", url: "/health/ready" });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), {
      status: "ready",
      service: "guifen-core",
      database: "ok"
    });

    await app.close();
  });

  it("initializes SQLite in WAL mode and creates the migration ledger", () => {
    const databasePath = temporaryDatabasePath();
    const database = openDatabase(databasePath);

    const journalMode = database.pragma("journal_mode", { simple: true });
    const migrationTable = database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get("schema_migrations");

    assert.equal(journalMode, "wal");
    assert.ok(migrationTable);

    database.close();
  });
});
