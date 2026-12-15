import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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
      database: "ok",
      memoryLedger: "ok"
    });

    await app.close();
  });

  it("reports not-ready when the deletion ledger changes after startup", async () => {
    const databasePath = temporaryDatabasePath();
    const app = buildApp({ databasePath, logger: false });
    const ledgerPath = join(databasePath, "..", "memory-deletion-ledger.jsonl");
    writeFileSync(ledgerPath, readFileSync(ledgerPath, "utf8") + "tampered\\n");
    const response = await app.inject({ method: "GET", url: "/health/ready" });
    assert.equal(response.statusCode, 503);
    assert.equal(response.json().memoryLedger, "unavailable");
    await app.close();
  });


  it("marks readiness unavailable if the deletion ledger changes at runtime", async () => {
    const databasePath = temporaryDatabasePath();
    const app = buildApp({ databasePath, logger: false });
    const ledgerPath = join(dirname(databasePath), "memory-deletion-ledger.jsonl");
    const { appendFileSync } = await import("node:fs");
    appendFileSync(ledgerPath, "tampered\\n");
    const response = await app.inject({ method: "GET", url: "/health/ready" });
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.json(), {
      status: "not_ready",
      service: "guifen-core",
      database: "ok",
      memoryLedger: "unavailable"
    });
    await app.close();
  });

  it("composes the Model Provider and Model Service without exposing model routes", async () => {
    let called = false;
    const app = buildApp({
      databasePath: temporaryDatabasePath(),
      logger: false,
      modelConfig: {
        deepseekBaseUrl: "https://api.deepseek.com",
        deepseekModelId: "deepseek-flash",
        defaultTimeoutMs: 30_000,
        defaultMaxOutputTokens: 1024,
        defaultReasoning: "disabled"
      },
      modelFetch: async () => {
        called = true;
        throw new Error("provider must not be called during startup");
      }
    });

    assert.equal(app.hasDecorator("modelProvider"), true);
    assert.equal(app.hasDecorator("modelService"), true);
    assert.equal(app.hasDecorator("memoryService"), true);
    assert.equal(called, false);
    assert.equal((await app.inject({ method: "GET", url: "/health/ready" })).statusCode, 200);
    assert.equal((await app.inject({ method: "POST", url: "/chat" })).statusCode, 404);
    await app.close();
  });

  it("preserves committed data after closing and reopening the database", () => {
    const databasePath = temporaryDatabasePath();
    const first = openDatabase(databasePath);
    first.exec("CREATE TABLE persistence_probe (value TEXT NOT NULL)");
    first.prepare("INSERT INTO persistence_probe (value) VALUES (?)").run("桂芬儿 Core");
    first.close();

    const reopened = openDatabase(databasePath);
    const row = reopened
      .prepare("SELECT value FROM persistence_probe")
      .get() as { value: string } | undefined;

    assert.equal(row?.value, "桂芬儿 Core");
    reopened.close();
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
