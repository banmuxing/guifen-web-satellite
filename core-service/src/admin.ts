import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { coreMigrations, openDatabaseReadOnly, openExistingDatabaseForAdminWrite } from "./database.js";
import { inspectMigrationPlan, runMigrations } from "./migrations.js";
import { IdentityService } from "./identity/identity.service.js";
import { executeModelProbe, formatModelProbeResult } from "./model/model.probe.js";
import { loadModelRuntimeConfig } from "./model/runtime-config.js";
import { MemoryRepository } from "./memory/memory.repository.js";
import { MemoryDeletionLedger } from "./memory/memory.deletion-ledger.js";
import { MemoryService } from "./memory/memory.service.js";
import type { MemoryAggregate, MemoryAction, MemoryActor, MemoryAuthorizationPort, MemoryType } from "./memory/memory.types.js";
import type { IdentityVersionRecord } from "./identity/identity.types.js";
import { DeviceService, type DeviceScope } from "./device/device.service.js";

function assertDeviceSchemaV10(database: ReturnType<typeof openExistingDatabaseForAdminWrite>): void {
  const row = database.prepare("SELECT MAX(version) AS version FROM schema_migrations")
    .get() as { version: number | null } | undefined;
  const version = row?.version ?? 0;
  if (version < 10) {
    throw new Error("当前数据库 schema 版本为 " + version + "，设备管理要求 v10。此命令不会自动迁移数据库。");
  }
}

async function runDeviceAdmin(args: string[]): Promise<void> {
  const group = args[0];
  const action = args[1];
  const valid = group === "principal"
    ? new Set(["list", "create"])
    : group === "device"
      ? new Set(["list", "pair-code", "revoke"])
      : new Set<string>();
  if (!valid.has(action ?? "")) {
    process.stdout.write(usage() + "\n");
    process.exitCode = 2;
    return;
  }
  const write = (group === "principal" && action === "create") ||
    (group === "device" && (action === "pair-code" || action === "revoke"));
  if (write && (!stdin.isTTY || !stdout.isTTY)) {
    throw new Error("principal/device 写操作必须在交互式终端执行；非交互环境拒绝执行。");
  }
  const databasePath = process.env.CORE_DATABASE_PATH ?? "/app/data/core.sqlite";
  const database = write
    ? openExistingDatabaseForAdminWrite(databasePath)
    : openDatabaseReadOnly(databasePath);
  try {
    assertDeviceSchemaV10(database);
    const service = new DeviceService(database);
    const actor = { actorType: "user" as const, actorId: "host-admin" };

    if (group === "principal" && action === "list" && args.length === 2) {
      const rows = database.prepare("SELECT id, created_at FROM principals ORDER BY created_at, id")
        .all() as Array<{ id: string; created_at: string }>;
      if (rows.length === 0) process.stdout.write("没有 principal。\n");
      for (const row of rows) process.stdout.write(row.id + " | " + row.created_at + "\n");
      return;
    }

    if (group === "principal" && action === "create" && args.length === 2) {
      process.stdout.write("即将创建一个新的 Core principal。此操作不会激活人格，也不会创建设备 Token。\n");
      await requireInteractiveConfirmation("CREATE CORE PRINCIPAL");
      const principalId = service.provisionPrincipal(actor);
      process.stdout.write("Principal 已创建：" + principalId + "\n");
      return;
    }

    if (group === "device" && action === "list" && args.length === 3) {
      const devices = service.listDevices(args[2]!);
      if (devices.length === 0) process.stdout.write("该 principal 没有设备。\n");
      for (const device of devices) {
        process.stdout.write([
          device.id,
          device.deviceName,
          device.revokedAt ? "revoked" : Date.parse(device.expiresAt) <= Date.now() ? "expired" : "active",
          device.scopes.join(","),
          "created=" + device.createdAt,
          "lastUsed=" + (device.lastUsedAt ?? "never"),
          "expires=" + device.expiresAt
        ].join(" | ") + "\n");
      }
      return;
    }

    if (group === "device" && action === "pair-code" &&
        (args.length === 4 || (args.length === 5 && args[4] === "--memory"))) {
      const principalId = args[2]!;
      const deviceName = args[3]!;
      const scopes: DeviceScope[] = args[4] === "--memory"
        ? ["dialogue:read", "dialogue:write", "memory:read", "memory:write"]
        : ["dialogue:read", "dialogue:write"];
      process.stdout.write([
        "即将为 principal 创建一次性设备配对码。",
        "设备名称：" + deviceName,
        "有效期：5 分钟",
        "授权范围：" + scopes.join(", "),
        "配对码只显示一次；不要发送给其他人或写入日志。",
        ""
      ].join("\n"));
      await requireInteractiveConfirmation("CREATE DEVICE PAIRING CODE FOR " + principalId);
      const pairing = service.createPairingCode(principalId, deviceName, actor, scopes);
      process.stdout.write("一次性配对码：" + pairing.pairingCode + "\n");
      process.stdout.write("有效截止：" + pairing.expiresAt + "\n");
      return;
    }

    if (group === "device" && action === "revoke" && args.length === 4) {
      const principalId = args[2]!;
      const deviceId = args[3]!;
      const target = service.listDevices(principalId).find(device => device.id === deviceId);
      if (!target) throw new Error("DEVICE_NOT_FOUND_OR_ALREADY_REVOKED");
      process.stdout.write("即将撤销设备：" + target.deviceName + " (" + target.id + ")\n");
      await requireInteractiveConfirmation("REVOKE DEVICE " + deviceId);
      service.revokeDevice(principalId, deviceId, actor);
      process.stdout.write("设备凭据已撤销。\n");
      return;
    }

    process.stdout.write(usage() + "\n");
    process.exitCode = 2;
  } finally {
    database.close();
  }
}

function usage(): string {
  return [
    "桂芬儿 Core 管理工具",
    "",
    "数据库迁移（先 plan 只读预检，再 apply 交互式执行）：",
    "  node dist/src/admin.js migration plan",
    "  node dist/src/admin.js migration apply",
    "",
    "模型连接验收（真实请求，必须明确确认）：",
    "  node dist/src/admin.js model probe --confirm-live-request",
    "  固定发送一条短文本；最多 64 输出 Token；关闭 thinking；不自动重试。",
    "",
    "本地主体与设备管理（要求 schema v10；不自动迁移）：",
    "  node dist/src/admin.js principal list",
    "  node dist/src/admin.js principal create",
    "  node dist/src/admin.js device list <principalId>",
    "  node dist/src/admin.js device pair-code <principalId> <deviceName> [--memory]",
    "  node dist/src/admin.js device revoke <principalId> <deviceId>",
    "",
    "只读命令：",
    "  node dist/src/admin.js identity list",
    "  node dist/src/admin.js identity show <version>",
    "  node dist/src/admin.js identity diff <from-version> <to-version>",
    "",
    "创建新人格草稿（需提供 JSON 文件、来源版本哈希和交互式确认）：",
    "  node dist/src/admin.js identity create-draft <source-version> <document-json-file> --summary \"<summary>\" --confirm-source-hash <sha256>",
    "",
    "需明确确认的管理命令：",
    "  node dist/src/admin.js identity submit <version> --confirm-hash <sha256>",
    "  node dist/src/admin.js identity activate <version> --confirm-hash <sha256>",
    "  node dist/src/admin.js identity rollback-draft <archived-version> --confirm-hash <sha256>",
    "",
    "激活仅允许 review 版本，并要求交互式终端二次确认。",
    "",
    "记忆管理（要求 schema v7；CLI 不会自动迁移数据库）：",
    "  node dist/src/admin.js memory principals",
    "  node dist/src/admin.js memory hash \"<text>\"",
    "  node dist/src/admin.js memory sources <principalId> [limit]",
    "  node dist/src/admin.js memory list <principalId>",
    "  node dist/src/admin.js memory show <principalId> <memoryId>",
    "  node dist/src/admin.js memory search <principalId> \"<query>\"",
    "  node dist/src/admin.js memory remember <principalId> <memoryType> --content \"<text>\" --source-message <messageId> --confirm-hash <sha256>",
    "  node dist/src/admin.js memory confirm <principalId> <memoryId> --confirm-hash <sha256>",
    "  node dist/src/admin.js memory correct <principalId> <memoryId> --content \"<text>\" --source-message <messageId> --confirm-hash <sha256>",
    "  node dist/src/admin.js memory retract <principalId> <memoryId> --confirm-hash <sha256>",
    "  node dist/src/admin.js memory delete <principalId> <memoryId> --confirm-hash <sha256>",
    "  node dist/src/admin.js memory ledger recovery-check",
    "  node dist/src/admin.js memory ledger-recover",
    "所有记忆写操作必须在交互式终端中输入二次确认短语。"
  ].join("\n");
}

function parseVersion(value: string | undefined): number {
  if (!value || !/^[1-9]\d*$/.test(value)) {
    throw new Error("版本号必须是正整数。");
  }
  const version = Number(value);
  if (!Number.isSafeInteger(version)) throw new Error("版本号超出安全整数范围。");
  return version;
}

function parseConfirmedHash(args: string[]): string {
  if (args.length !== 5 || args[3] !== "--confirm-hash" || !/^[a-f0-9]{64}$/.test(args[4] ?? "")) {
    throw new Error("必须提供 --confirm-hash 和完整的 64 位小写 SHA-256。");
  }
  return args[4]!;
}

async function requireInteractiveConfirmation(phrase: string): Promise<void> {
  if (!stdin.isTTY || !stdout.isTTY) {
    throw new Error("此操作必须在交互式终端中执行；非交互环境不会自动确认。");
  }

  const terminal = createInterface({ input: stdin, output: stdout });
  try {
    const answer = await terminal.question(`\n若确认，请准确输入「${phrase}」：`);
    if (answer.trim() !== phrase) {
      throw new Error("确认文本不匹配，操作已取消。");
    }
  } finally {
    terminal.close();
  }
}

function formatRecord(record: IdentityVersionRecord): string {
  return [
    `身份版本：v${record.version}`,
    `状态：${record.status}`,
    `变更摘要：${record.changeSummary}`,
    `来源：${record.source}`,
    `创建时间：${record.createdAt}`,
    `激活时间：${record.activatedAt ?? "尚未激活"}`,
    `内容 SHA-256：${record.contentHash}`,
    "",
    "完整人格文档：",
    JSON.stringify(record.document, null, 2)
  ].join("\n");
}

function collectDiff(from: unknown, to: unknown, path = ""): string[] {
  if (JSON.stringify(from) === JSON.stringify(to)) return [];

  const fromObject = typeof from === "object" && from !== null && !Array.isArray(from);
  const toObject = typeof to === "object" && to !== null && !Array.isArray(to);

  if (fromObject && toObject) {
    const left = from as Record<string, unknown>;
    const right = to as Record<string, unknown>;
    const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
    return keys.flatMap((key) => collectDiff(left[key], right[key], path ? `${path}.${key}` : key));
  }

  return [`${path || "(root)"}:\n  - ${JSON.stringify(from)}\n  + ${JSON.stringify(to)}`];
}

export function formatIdentityDiff(from: IdentityVersionRecord, to: IdentityVersionRecord): string {
  const changes = collectDiff(from.document, to.document);
  return [
    `人格差异：v${from.version} → v${to.version}`,
    `来源哈希：${from.contentHash}`,
    `目标哈希：${to.contentHash}`,
    "",
    ...(changes.length > 0 ? changes : ["人格文档内容完全一致。"])
  ].join("\n");
}

// Re-check both lifecycle state and the exact reviewed bytes immediately before requesting TTY confirmation.
export function validateActivationTarget(target: IdentityVersionRecord, confirmedHash: string): IdentityVersionRecord {
  if (target.status !== "review") throw new Error("只有 review 状态的版本可以激活。");
  if (!/^[a-f0-9]{64}$/.test(confirmedHash)) {
    throw new Error("必须提供完整的 64 位小写 SHA-256。");
  }
  if (target.contentHash !== confirmedHash) {
    throw new Error("SHA-256 不匹配；版本内容可能不是你刚刚审阅的内容。");
  }
  return target;
}



class HostAdminMemoryAuthorization implements MemoryAuthorizationPort {
  authorize(principalId: string, _action: MemoryAction): MemoryActor {
    return { principalId, actorType: "user", actorId: "host-admin" };
  }
}

export function memoryContentHash(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

export function validateMemoryContentHash(content: string, confirmedHash: string): void {
  if (!/^[a-f0-9]{64}$/.test(confirmedHash)) {
    throw new Error("必须提供完整的 64 位小写 SHA-256。");
  }
  if (memoryContentHash(content) !== confirmedHash) {
    throw new Error("SHA-256 不匹配；记忆内容可能不是你刚刚审阅的内容。");
  }
}

export function formatMemoryAggregate(memory: MemoryAggregate): string {
  const current = memory.currentVersion;
  const visibleContent = memory.item.sensitivity === "ordinary" || memory.item.sensitivity === "personal"
    ? current?.content ?? "（没有当前版本）"
    : "（敏感内容已隐藏）";
  return [
    "记忆 ID：" + memory.item.id,
    "Principal：" + memory.item.principalId,
    "类型：" + memory.item.memoryType,
    "状态：" + memory.item.status,
    "敏感级别：" + memory.item.sensitivity,
    "确认状态：" + (current?.confirmationState ?? "无"),
    "版本：" + (current ? String(current.versionNo) : "无"),
    "创建时间：" + memory.item.createdAt,
    "更新时间：" + memory.item.updatedAt,
    "当前版本 SHA-256：" + (current && (memory.item.sensitivity === "ordinary" || memory.item.sensitivity === "personal") ? memoryContentHash(current.content) : "敏感内容哈希已隐藏"),
    "来源：",
    ...memory.sources.map(source =>
      "  - " + source.sourceKind + " | " + source.sourceType + " | " + source.sourceRef +
      " | " + source.validationStatus
    ),
    "",
    "记忆正文：",
    visibleContent
  ].join("\n");
}

function assertMemorySchemaV7(database: ReturnType<typeof openExistingDatabaseForAdminWrite>): void {
  let version = 0;
  try {
    const row = database.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as { version: number | null } | undefined;
    version = row?.version ?? 0;
  } catch {
    throw new Error("数据库缺少迁移记录；Memory CLI 不会创建或升级数据库。");
  }
  if (version < 7) {
    throw new Error("当前数据库 schema 版本为 " + version + "，Memory CLI 要求 v7。此命令不会自动迁移；请先备份并单独完成数据库升级验收。");
  }
}

async function runMemoryAdmin(args: string[]): Promise<void> {
  const action = args[0];
  const writeActions = new Set(["remember", "confirm", "correct", "retract", "delete", "ledger-recover"]);
  const readActions = new Set(["principals", "hash", "sources", "list", "show", "search", "ledger"]);
  if (!writeActions.has(action ?? "") && !readActions.has(action ?? "")) {
    process.stdout.write(usage() + "\n");
    process.exitCode = 2;
    return;
  }
  if (action === "hash") {
    if (args.length !== 2) throw new Error("用法：memory hash \"<text>\"");
    process.stdout.write(memoryContentHash(args[1]!) + "\n");
    return;
  }
  if (action === "ledger") {
    if (args.length !== 2 || !["status", "verify", "recovery-check"].includes(args[1]!)) {
      throw new Error("用法：memory ledger status|verify|recovery-check");
    }
    const databasePath = process.env.CORE_DATABASE_PATH ?? "/app/data/core.sqlite";
    const database = openDatabaseReadOnly(databasePath);
    try {
      assertMemorySchemaV7(database);
      const ledgerPath = process.env.CORE_MEMORY_DELETION_LEDGER_PATH ?? join(dirname(databasePath), "memory-deletion-ledger.jsonl");
      const ledger = new MemoryDeletionLedger(database, ledgerPath);
      if (args[1] === "recovery-check") {
        process.stdout.write(JSON.stringify(ledger.assessMissingInitialLedgerRecovery(), null, 2) + "\n");
      } else {
        const result = ledger.verify();
        process.stdout.write(JSON.stringify({
          status: result.replayRequired ? "replay_required" : "verified",
          ledgerId: result.ledgerId,
          sequence: result.sequence,
          checkpointSequence: result.checkpointSequence,
          lastHash: result.lastHash,
          pendingReleaseIntents: result.pendingReleaseIntents
        }, null, 2) + "\n");
      }
    } finally {
      database.close();
    }
    return;
  }
  if (writeActions.has(action ?? "") && (!stdin.isTTY || !stdout.isTTY)) {
    throw new Error("Memory 写操作必须在交互式终端执行；非交互环境拒绝写入。");
  }

  const databasePath = process.env.CORE_DATABASE_PATH ?? "/app/data/core.sqlite";
  const database = openExistingDatabaseForAdminWrite(databasePath);

  try {
    if (action === "sources" && (args.length === 2 || args.length === 3)) {
      const limit = args[2] === undefined ? 20 : Number(args[2]);
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error("sources limit 必须是 1–50 的整数。");
      const rows = database.prepare("SELECT m.id, m.created_at, m.content FROM dialogue_messages m INNER JOIN conversations c ON c.id = m.conversation_id WHERE c.principal_id = ? AND m.role = 'user' ORDER BY m.created_at DESC, m.id DESC LIMIT ?")
        .all(args[1]!, limit) as Array<{ id: string; created_at: string; content: string }>;
      if (rows.length === 0) process.stdout.write("没有用户消息来源。\n");
      for (const row of rows) process.stdout.write(row.id + " | " + row.created_at + "\n" + row.content + "\n\n");
      return;
    }

    if (action === "principals") {
      if (args.length !== 1) throw new Error("用法：memory principals");
      const rows = database.prepare("SELECT id, created_at FROM principals ORDER BY created_at, id")
        .all() as Array<{ id: string; created_at: string }>;
      if (rows.length === 0) process.stdout.write("没有 principal。\n");
      for (const row of rows) process.stdout.write(row.id + " | " + row.created_at + "\n");
      return;
    }

    assertMemorySchemaV7(database);
    const ledgerPath = process.env.CORE_MEMORY_DELETION_LEDGER_PATH ?? join(dirname(databasePath), "memory-deletion-ledger.jsonl");
    const deletionLedger = new MemoryDeletionLedger(database, ledgerPath);
    if (action === "ledger-recover") {
      if (args.length !== 1) throw new Error("用法：memory ledger-recover");
      const assessment = deletionLedger.assessMissingInitialLedgerRecovery();
      process.stdout.write("缺失账本恢复预检：\n" + JSON.stringify(assessment, null, 2) + "\n");
      if (!assessment.eligible) throw new Error("当前数据库不满足安全恢复条件；未修改任何数据。");
      await requireInteractiveConfirmation("RECOVER MISSING INITIAL MEMORY LEDGER");
      const result = deletionLedger.recoverMissingInitialLedger();
      process.stdout.write("已创建新的可审计账本代次：\n" + JSON.stringify(result, null, 2) + "\n");
      return;
    }
    const service = new MemoryService(new MemoryRepository(database, deletionLedger), new HostAdminMemoryAuthorization());

    if (action === "list" && args.length === 2) {
      const records = service.listMemories(args[1]!, 50);
      if (records.length === 0) process.stdout.write("没有记忆记录。\n");
      for (const record of records) {
        process.stdout.write(
          record.id + " | " + record.memoryType + " | " + record.status +
          " | " + record.sensitivity + " | " + record.updatedAt + "\n"
        );
      }
      return;
    }

    if (action === "show" && args.length === 3) {
      const record = service.getMemory(args[1]!, args[2]!);
      if (!record) throw new Error("指定记忆不存在。");
      process.stdout.write(formatMemoryAggregate(record) + "\n");
      return;
    }

    if (action === "search" && args.length === 3) {
      const results = service.search(args[1]!, args[2]!, { limit: 10 });
      if (results.length === 0) process.stdout.write("没有匹配的已确认记忆。\n");
      for (const result of results) {
        process.stdout.write("匹配方式：" + result.matchReason + "\n");
        process.stdout.write(formatMemoryAggregate(result.memory) + "\n\n");
      }
      return;
    }

    if (action === "confirm" || action === "retract" || action === "delete") {
      if (args.length !== 5 || args[3] !== "--confirm-hash") {
        throw new Error("用法：memory " + action + " <principalId> <memoryId> --confirm-hash <sha256>");
      }
      const principalId = args[1]!;
      const memoryId = args[2]!;
      const target = service.getMemory(principalId, memoryId);
      if (!target?.currentVersion) throw new Error("指定记忆或当前版本不存在。");
      validateMemoryContentHash(target.currentVersion.content, args[4]!);
      process.stdout.write(formatMemoryAggregate(target) + "\n");
      const phrase = action.toUpperCase() + " MEMORY " + memoryId;
      await requireInteractiveConfirmation(phrase);
      if (action === "confirm") {
        const updated = service.confirm(principalId, memoryId);
        process.stdout.write("已确认记忆：\n" + formatMemoryAggregate(updated) + "\n");
      } else if (action === "retract") {
        const updated = service.retract(principalId, memoryId);
        process.stdout.write("已撤回记忆：" + updated.id + "，状态：" + updated.status + "\n");
      } else {
        const result = service.delete(principalId, memoryId, "USER_REQUESTED_DELETE");
        process.stdout.write("删除结果：" + JSON.stringify(result) + "\n");
      }
      return;
    }

    if (action === "remember" || action === "correct") {
      if (args.length !== 9 || args[3] !== "--content" || args[5] !== "--source-message" || args[7] !== "--confirm-hash") {
        throw new Error("用法：memory " + action + " <principalId> <memoryType|memoryId> --content <text> --source-message <messageId> --confirm-hash <sha256>");
      }
      const principalId = args[1]!;
      const targetIdOrType = args[2]!;
      const content = args[4]!;
      const sourceMessageId = args[6]!;
      validateMemoryContentHash(content, args[8]!);
      if (!content.trim() || !sourceMessageId.trim()) throw new Error("记忆正文和来源 messageId 不能为空。");
      if (action === "remember") {
        process.stdout.write("即将新增明确记住的记忆：\n类型：" + targetIdOrType + "\n正文：" + content + "\nSHA-256：" + args[8] + "\n来源 messageId：" + sourceMessageId + "\n");
        await requireInteractiveConfirmation("REMEMBER MEMORY " + principalId);
        const now = new Date().toISOString();
        const result = service.remember({
          principalId,
          memoryType: targetIdOrType as MemoryType,
          sensitivity: "ordinary",
          content,
          confidence: 1,
          importance: 50,
          changeReason: "Host administrator explicitly requested memory.",
          sources: [{
            sourceKind: "user_remember_request",
            sourceType: "dialogue_message",
            sourceRef: sourceMessageId,
            sourceCapturedAt: now,
            extractionMethod: "host-admin-explicit-remember"
          }]
        });
        process.stdout.write("已记住：\n" + formatMemoryAggregate(result) + "\n");
      } else {
        const target = service.getMemory(principalId, targetIdOrType);
        if (!target?.currentVersion) throw new Error("待纠正记忆或当前版本不存在。");
        process.stdout.write("原记忆：\n" + formatMemoryAggregate(target) + "\n\n拟写入新正文：" + content + "\nSHA-256：" + args[8] + "\n来源 messageId：" + sourceMessageId + "\n");
        await requireInteractiveConfirmation("CORRECT MEMORY " + targetIdOrType);
        const now = new Date().toISOString();
        const result = service.correct({
          principalId,
          memoryId: targetIdOrType,
          content,
          changeReason: "Host administrator explicitly corrected memory.",
          sources: [{
            sourceKind: "user_correction",
            sourceType: "dialogue_message",
            sourceRef: sourceMessageId,
            sourceCapturedAt: now,
            extractionMethod: "host-admin-explicit-correction"
          }]
        });
        process.stdout.write("已纠正：\n" + formatMemoryAggregate(result) + "\n");
      }
      return;
    }

    process.stdout.write(usage() + "\n");
    process.exitCode = 2;
  } finally {
    database.close();
  }
}

function assertMigrationDatabaseHealthy(database: ReturnType<typeof openDatabaseReadOnly>): void {
  const integrity = database.pragma("integrity_check") as Array<{ integrity_check: string }>;
  if (integrity.length !== 1 || integrity[0]?.integrity_check !== "ok") {
    throw new Error("CORE_MIGRATION_PREFLIGHT_INTEGRITY_FAILED");
  }
  const foreignKeyErrors = database.pragma("foreign_key_check") as unknown[];
  if (foreignKeyErrors.length > 0) {
    throw new Error("CORE_MIGRATION_PREFLIGHT_FOREIGN_KEY_FAILED");
  }
}

async function runMigrationAdmin(args: string[]): Promise<void> {
  const action = args[1];
  if ((action !== "plan" && action !== "apply") || args.length !== 2) {
    process.stdout.write(usage() + "\n");
    process.exitCode = 2;
    return;
  }
  if (action === "apply" && (!stdin.isTTY || !stdout.isTTY)) {
    throw new Error("数据库迁移必须在交互式终端执行；非交互环境拒绝写入。");
  }

  const databasePath = process.env.CORE_DATABASE_PATH ?? "/app/data/core.sqlite";
  const database = action === "apply"
    ? openExistingDatabaseForAdminWrite(databasePath)
    : openDatabaseReadOnly(databasePath);
  try {
    assertMigrationDatabaseHealthy(database);
    const plan = inspectMigrationPlan(database, coreMigrations);
    process.stdout.write(`当前 schema：v${plan.currentVersion}；代码登记最高版本：v${plan.latestVersion}\n`);
    if (plan.pending.length === 0) {
      process.stdout.write("没有待执行迁移。\n");
      return;
    }
    process.stdout.write("待执行迁移：\n");
    for (const migration of plan.pending) {
      process.stdout.write(`  v${migration.version} | ${migration.name}\n`);
    }
    if (action === "plan") {
      process.stdout.write("以上为只读预检结果；数据库未被修改。\n");
      return;
    }

    await requireInteractiveConfirmation(`APPLY CORE MIGRATIONS THROUGH v${plan.latestVersion}`);
    runMigrations(database, coreMigrations);
    const completed = inspectMigrationPlan(database, coreMigrations);
    if (completed.pending.length > 0) {
      throw new Error("CORE_MIGRATION_POSTCHECK_PENDING");
    }
    assertMigrationDatabaseHealthy(database);
    process.stdout.write(`迁移完成：schema v${completed.currentVersion}；完整性与外键预检通过。\n`);
  } finally {
    database.close();
  }
}

export async function runAdmin(args: string[]): Promise<void> {
  if (args[0] === "migration") {
    await runMigrationAdmin(args);
    return;
  }
  if (args[0] === "principal" || args[0] === "device") {
    await runDeviceAdmin(args);
    return;
  }
  if (args[0] === "memory") {
    await runMemoryAdmin(args.slice(1));
    return;
  }
  if (args[0] === "model" && args[1] === "probe") {
    if (args.length !== 3 || args[2] !== "--confirm-live-request") {
      throw new Error("真实模型请求必须显式提供 --confirm-live-request。");
    }
    if (!stdin.isTTY || !stdout.isTTY) {
      throw new Error("真实模型请求必须在交互式终端中执行；非交互环境拒绝发送。");
    }
    const config = loadModelRuntimeConfig();
    if (!config.deepseekApiKey) {
      throw new Error("DEEPSEEK_API_KEY 未配置；未发送任何网络请求。");
    }
    process.stdout.write([
      "即将发送一条真实 DeepSeek 请求：",
      `模型：${config.deepseekModelId}`,
      "内容：这是一条模型连接验收请求。请只回复：桂芬儿 Core 模型连接测试成功。",
      "输出上限：64 Tokens",
      "Thinking：disabled",
      "自动重试：关闭",
      "不会发送人格、历史对话或私人记忆。",
      ""
    ].join("\n"));
    await requireInteractiveConfirmation("SEND ONE TEST REQUEST");
    const result = await executeModelProbe(config);
    process.stdout.write(formatModelProbeResult(result) + "\n");
    return;
  }

  if (args[0] !== "identity") {
    process.stdout.write(usage() + "\n");
    process.exitCode = 2;
    return;
  }

  const action = args[1];
  const writeActions = new Set(["create-draft", "submit", "activate", "rollback-draft"]);
  const readActions = new Set(["list", "show", "diff"]);
  if (!writeActions.has(action ?? "") && !readActions.has(action ?? "")) {
    process.stdout.write(usage() + "\n");
    process.exitCode = 2;
    return;
  }

  const databasePath = process.env.CORE_DATABASE_PATH ?? "/app/data/core.sqlite";
  const database = writeActions.has(action ?? "")
    ? openExistingDatabaseForAdminWrite(databasePath)
    : openDatabaseReadOnly(databasePath);

  try {
    const service = new IdentityService(database);

    if (action === "list" && args.length === 2) {
      const current = service.getCurrent();
      const versions = service.listVersions();
      process.stdout.write(`当前生效版本：${current ? `v${current.version}` : "尚无（人格未激活）"}\n\n`);
      if (versions.length === 0) {
        process.stdout.write("没有身份版本。\n");
        return;
      }
      for (const version of versions) {
        process.stdout.write(
          `v${version.version} | ${version.status} | ${version.changeSummary} | ${version.createdAt}\n`
        );
      }
      return;
    }

    if (action === "show" && args.length === 3) {
      const record = service.getVersion(parseVersion(args[2]));
      if (!record) throw new Error("指定身份版本不存在。");
      process.stdout.write(formatRecord(record) + "\n");
      return;
    }

    if (action === "diff" && args.length === 4) {
      const from = service.getVersion(parseVersion(args[2]));
      const to = service.getVersion(parseVersion(args[3]));
      if (!from || !to) throw new Error("差异比较所需的身份版本不存在。");
      process.stdout.write(formatIdentityDiff(from, to) + "\n");
      return;
    }

    if (action === "create-draft") {
      if (args.length !== 8 || args[4] !== "--summary" || args[6] !== "--confirm-source-hash") {
        throw new Error("用法：identity create-draft <source-version> <document-json-file> --summary \"<summary>\" --confirm-source-hash <sha256>");
      }
      if (!stdin.isTTY || !stdout.isTTY) {
        throw new Error("创建人格草稿必须在交互式终端执行；非交互环境拒绝写入。");
      }
      const sourceVersion = parseVersion(args[2]);
      const source = service.getVersion(sourceVersion);
      if (!source) throw new Error("指定来源身份版本不存在。");
      const confirmedSourceHash = args[7]!;
      if (!/^[a-f0-9]{64}$/.test(confirmedSourceHash)) {
        throw new Error("必须提供完整的 64 位小写来源 SHA-256。");
      }
      if (source.contentHash !== confirmedSourceHash) {
        throw new Error("来源 SHA-256 不匹配；来源版本可能不是你刚刚审阅的内容。");
      }
      const summary = args[5]!;
      if (!summary.trim() || summary.length > 1000) {
        throw new Error("变更摘要必须为 1–1000 个字符。");
      }
      let document: unknown;
      try {
        document = JSON.parse(readFileSync(args[3]!, "utf8")) as unknown;
      } catch (error) {
        const detail = error instanceof Error ? error.message : "未知错误";
        throw new Error("无法读取或解析人格 JSON 文件：" + detail);
      }
      process.stdout.write("来源人格：v" + source.version + "\n来源 SHA-256：" + source.contentHash + "\n拟创建内容文件：" + args[3] + "\n变更摘要：" + summary + "\n\n");
      await requireInteractiveConfirmation("CREATE IDENTITY DRAFT FROM v" + sourceVersion);
      const draft = service.createDraft(document, summary, "user-reviewed-identity-draft", "host-admin");
      process.stdout.write("已创建人格草稿：v" + draft.version + "，状态：" + draft.status + "\n");
      process.stdout.write("新草稿 SHA-256：" + draft.contentHash + "\n");
      process.stdout.write("请使用 identity show " + draft.version + " 审阅；创建草稿不会提交或激活人格。\n");
      return;
    }

    if (action === "submit") {
      const version = parseVersion(args[2]);
      const confirmedHash = parseConfirmedHash(args);
      const target = service.getVersion(version);
      if (!target) throw new Error("指定身份版本不存在。");
      if (target.status !== "draft") throw new Error("只有 draft 状态的版本可以提交审阅。");
      if (target.contentHash !== confirmedHash) throw new Error("SHA-256 不匹配；版本内容可能不是你刚刚审阅的内容。");

      process.stdout.write(formatRecord(target) + "\n");
      await requireInteractiveConfirmation(`SUBMIT v${version}`);
      const reviewed = service.submitForReview(version, "host-admin");
      process.stdout.write(`已提交审阅：v${reviewed.version}，当前状态：${reviewed.status}\n`);
      return;
    }

    if (action === "activate") {
      const version = parseVersion(args[2]);
      const confirmedHash = parseConfirmedHash(args);
      const target = service.getVersion(version);
      if (!target) throw new Error("指定身份版本不存在。");
      validateActivationTarget(target, confirmedHash);

      process.stdout.write(formatRecord(target) + "\n");
      await requireInteractiveConfirmation(`ACTIVATE v${version}`);
      const activated = service.activate(version, "host-admin");
      const current = service.getCurrent();
      if (activated.status !== "active" || current?.version !== version || current.contentHash !== confirmedHash) {
        throw new Error("激活后状态核验失败；请使用 identity list 检查当前身份，不要重复盲目执行。");
      }
      process.stdout.write(`已激活身份：v${version}，当前状态：${activated.status}\n`);
      process.stdout.write(`当前生效身份：v${current.version}（SHA-256：${current.contentHash}）\n`);
      return;
    }

    if (action === "rollback-draft") {
      const sourceVersion = parseVersion(args[2]);
      const confirmedHash = parseConfirmedHash(args);
      const source = service.getVersion(sourceVersion);
      if (!source) throw new Error("指定历史身份版本不存在。");
      if (source.status !== "archived") throw new Error("回退来源必须是 archived 历史版本。");
      if (source.contentHash !== confirmedHash) throw new Error("SHA-256 不匹配；历史版本可能不是你刚刚审阅的内容。");

      process.stdout.write(formatRecord(source) + "\n");
      await requireInteractiveConfirmation(`ROLLBACK v${sourceVersion}`);
      const draft = service.createRollbackDraft(sourceVersion, "host-admin");
      process.stdout.write(`已创建回退草稿：v${draft.version}，状态：${draft.status}\n`);
      process.stdout.write(`新草稿 SHA-256：${draft.contentHash}\n`);
      return;
    }

    process.stdout.write(usage() + "\n");
    process.exitCode = 2;
  } finally {
    database.close();
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (invokedPath === import.meta.url) {
  runAdmin(process.argv.slice(2)).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "未知错误";
    process.stderr.write(`Core 管理命令失败：${message}\n`);
    process.exitCode = 1;
  });
}
