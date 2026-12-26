import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { IdentityService } from "../src/identity/identity.service.js";
import { IdentityProjectionError, projectIdentity } from "../src/identity/identity.projection.js";
import { validateIdentityDocument, IdentityValidationError } from "../src/identity/identity.schema.js";

const directories: string[] = [];

function openTestDatabase() {
  const directory = mkdtempSync(join(tmpdir(), "guifen-identity-test-"));
  directories.push(directory);
  return openDatabase(join(directory, "core.sqlite"));
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("Identity foundation", () => {
  it("creates one initial draft and does not activate it", () => {
    const database = openTestDatabase();
    const service = new IdentityService(database);
    const versions = service.listVersions();

    assert.equal(versions.length, 1);
    assert.equal(versions[0]?.version, 1);
    assert.equal(versions[0]?.status, "draft");
    assert.equal(service.getCurrent(), null);

    database.close();
  });

  it("does not duplicate the seed draft when the database is reopened", () => {
    const directory = mkdtempSync(join(tmpdir(), "guifen-identity-reopen-"));
    directories.push(directory);
    const path = join(directory, "core.sqlite");
    const first = openDatabase(path);
    first.close();

    const reopened = openDatabase(path);
    const service = new IdentityService(reopened);
    assert.equal(service.listVersions().length, 1);
    reopened.close();
  });

  it("validates documents and rejects invalid schema values", () => {
    const database = openTestDatabase();
    const service = new IdentityService(database);
    const initial = service.getVersion(1);
    assert.ok(initial);
    assert.equal(validateIdentityDocument(initial.document).identity.displayName, "桂芬儿");

    assert.throws(
      () => validateIdentityDocument({ schemaVersion: 99 }),
      IdentityValidationError
    );
    assert.throws(
      () => service.createDraft({ schemaVersion: 1 }, "invalid", "test", "test-admin"),
      IdentityValidationError
    );

    database.close();
  });

  it("uses a shorter versioned identity projection for bounded task contexts", () => {
    const database = openTestDatabase();
    const service = new IdentityService(database);
    const initial = service.getVersion(1);
    assert.ok(initial);
    const full = projectIdentity(initial);
    const compact = projectIdentity(initial, { compact: true });
    assert.equal(compact.identityVersion, full.identityVersion);
    assert.equal(full.projectionVersion, 5);
    assert.equal(compact.projectionVersion, 6);
    assert.ok(compact.systemContext.length < full.systemContext.length);
    assert.match(full.systemContext, /轻松、玩笑式称呼请求可以自然配合/);
    assert.match(compact.systemContext, /轻松玩笑式称呼可自然配合/);
    assert.match(compact.systemContext, /跨任务人格连续性/);
    assert.match(compact.systemContext, /不编造事实、记忆/);
    assert.match(compact.systemContext, /关系亲近不代表工具权限/);
    database.close();
  });

  it("rejects missing audit actors before changing identity state", () => {
    const database = openTestDatabase();
    const service = new IdentityService(database);
    const initial = service.getVersion(1);
    assert.ok(initial);

    assert.throws(
      () => service.createDraft(initial.document, "缺少操作者", "test", "  "),
      /IDENTITY_INVALID_ACTOR/
    );
    assert.equal(service.listVersions().length, 1);
    assert.equal(service.listEvents().filter((event) => event.eventType === "draft_created").length, 1);
    database.close();
  });

  it("creates drafts without changing the active identity and activates only after review", () => {
    const database = openTestDatabase();
    const service = new IdentityService(database);
    const initial = service.getVersion(1);
    assert.ok(initial);

    const draft = service.createDraft(initial.document, "第一版身份复核", "test", "test-admin");
    assert.equal(draft.version, 2);
    assert.equal(draft.status, "draft");
    assert.equal(service.getCurrent(), null);

    assert.throws(
      () => service.activate(2, "test-admin"),
      /IDENTITY_INVALID_STATUS_TRANSITION/
    );

    service.submitForReview(2, "test-admin");
    const active = service.activate(2, "test-admin");
    const lifecycleActors = service.listEvents().filter((event) => event.versionId === draft.id);
    assert.ok(lifecycleActors.length >= 3);
    assert.ok(lifecycleActors.every((event) => event.actor === "test-admin"));
    assert.equal(active.status, "active");
    assert.equal(service.getCurrent()?.version, 2);
    assert.equal(service.getVersion(1)?.status, "draft");

    database.close();
  });

  it("preserves immutable version content and supports rollback as a new draft", () => {
    const database = openTestDatabase();
    const service = new IdentityService(database);
    const first = service.getVersion(1);
    assert.ok(first);

    const second = service.createDraft(first.document, "第二版", "test", "test-admin");
    service.submitForReview(second.version, "test-admin");
    service.activate(second.version, "test-admin");

    const third = service.createDraft(first.document, "第三版", "test", "test-admin");
    service.submitForReview(third.version, "test-admin");
    service.activate(third.version, "test-admin");

    assert.equal(service.getVersion(2)?.status, "archived");
    assert.throws(
      () => database.prepare("UPDATE identity_versions SET document_json = '{}' WHERE version = 2").run(),
      /identity version content is immutable/
    );

    const rollback = service.createRollbackDraft(2, "test-admin");
    assert.equal(rollback.version, 4);
    assert.equal(rollback.status, "draft");
    assert.equal(rollback.source, "rollback-from-v2");
    assert.equal(service.getCurrent()?.version, 3);
    assert.ok(service.listEvents().some((event) => event.eventType === "rolled_back"));

    database.close();
  });


  it("rolls back every activation change when the active pointer update fails", () => {
    const database = openTestDatabase();
    const service = new IdentityService(database);
    const initial = service.getVersion(1);
    assert.ok(initial);
    const draft = service.createDraft(initial.document, "原子性测试", "test", "test-admin");
    service.submitForReview(draft.version, "test-admin");

    database.exec(`
      CREATE TRIGGER reject_identity_pointer_update
      BEFORE UPDATE ON identity_state
      BEGIN
        SELECT RAISE(ABORT, 'simulated pointer write failure');
      END;
    `);

    assert.throws(() => service.activate(draft.version, "test-admin"), /simulated pointer write failure/);
    assert.equal(service.getVersion(draft.version)?.status, "review");
    assert.equal(service.getCurrent(), null);

    database.exec("DROP TRIGGER reject_identity_pointer_update");
    assert.equal(service.activate(draft.version, "test-admin").status, "active");
    assert.equal(service.getCurrent()?.version, draft.version);
    database.close();
  });

  it("rejects activation when persisted identity content no longer matches its hash", () => {
    const database = openTestDatabase();
    const service = new IdentityService(database);
    const initial = service.getVersion(1);
    assert.ok(initial);
    const draft = service.createDraft(initial.document, "哈希校验测试", "test", "test-admin");
    service.submitForReview(draft.version, "test-admin");

    database.exec("DROP TRIGGER identity_version_content_immutable");
    const tampered = structuredClone(draft.document);
    tampered.identity.displayName = "被篡改的身份";
    database.prepare("UPDATE identity_versions SET document_json = ? WHERE version = ?")
      .run(JSON.stringify(tampered), draft.version);

    assert.throws(() => service.activate(draft.version, "test-admin"), /IDENTITY_CONTENT_HASH_MISMATCH/);
    assert.throws(() => service.getVersion(draft.version), /IDENTITY_CONTENT_HASH_MISMATCH/);
    assert.equal(service.getCurrent(), null);
    database.close();
  });

  it("rejects duplicate stable-value keys", () => {
    const database = openTestDatabase();
    const service = new IdentityService(database);
    const initial = service.getVersion(1);
    assert.ok(initial);
    const duplicated = structuredClone(initial.document);
    duplicated.values.push({ ...duplicated.values[0]! });
    assert.throws(
      () => service.createDraft(duplicated, "重复键测试", "test", "test-admin"),
      /duplicate key/
    );
    assert.equal(service.listVersions().length, 1);
    database.close();
  });

  it("detects tampering of an already active identity on every read", () => {
    const database = openTestDatabase();
    const service = new IdentityService(database);
    service.submitForReview(1, "test-admin");
    service.activate(1, "test-admin");

    database.exec("DROP TRIGGER identity_version_content_immutable");
    const tampered = structuredClone(service.getCurrent()!.document);
    tampered.identity.role = "被篡改的角色";
    database.prepare("UPDATE identity_versions SET document_json = ? WHERE version = 1")
      .run(JSON.stringify(tampered));

    assert.throws(() => service.getCurrent(), /IDENTITY_CONTENT_HASH_MISMATCH/);
    assert.throws(() => service.listVersions(), /IDENTITY_CONTENT_HASH_MISMATCH/);
    database.close();
  });

  it("records lifecycle events and produces a deterministic bounded context", () => {
    const database = openTestDatabase();
    const service = new IdentityService(database);
    const initial = service.getVersion(1);
    assert.ok(initial);

    const first = projectIdentity(initial);
    const second = projectIdentity(initial);
    assert.deepEqual(first, second);
    assert.equal(first.identityVersion, 1);
    assert.equal(first.projectionVersion, 5);
    assert.ok(first.systemContext.length <= 1_200, `runtime identity projection was ${first.systemContext.length} characters`);
    assert.match(first.systemContext, /桂芬儿/);
    assert.match(first.systemContext, /身份定位：/);
    assert.match(first.systemContext, /跨任务人格连续性/);
    assert.match(first.systemContext, /专业、严谨不等于公文腔/);
    assert.match(first.systemContext, /工具和任务指令决定你如何获取/);

    const withProposedValue = structuredClone(initial);
    withProposedValue.document.values.push({
      key: "unconfirmed_experiment",
      statement: "这条原则尚未获得确认，不应进入正式人格上下文。",
      priority: 1,
      confirmationStatus: "proposed"
    });
    const projectedWithProposal = projectIdentity(withProposedValue);
    assert.doesNotMatch(projectedWithProposal.systemContext, /尚未获得确认/);
    assert.match(projectedWithProposal.systemContext, /诚实表达事实/);
    assert.throws(
      () => projectIdentity(initial, { maxCharacters: 500 }),
      IdentityProjectionError
    );

    const events = service.listEvents();
    assert.ok(events.some((event) => event.eventType === "draft_created"));

    database.close();
  });
});
