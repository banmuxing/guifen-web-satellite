import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { openDatabaseReadOnly } from "./database.js";
import { IdentityService } from "./identity/identity.service.js";
import type { IdentityVersionRecord } from "./identity/identity.types.js";

function usage(): string {
  return [
    "桂芬儿 Core Identity 管理工具（只读阶段）",
    "",
    "用法：",
    "  node dist/src/admin.js identity list",
    "  node dist/src/admin.js identity show <version>",
    "  node dist/src/admin.js identity diff <from-version> <to-version>",
    "",
    "当前版本仅提供只读审阅操作；身份变更命令尚未开放。"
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

export async function runAdmin(args: string[]): Promise<void> {
  if (args[0] !== "identity") {
    process.stdout.write(usage() + "\n");
    process.exitCode = 2;
    return;
  }

  const databasePath = process.env.CORE_DATABASE_PATH ?? "/app/data/core.sqlite";
  const database = openDatabaseReadOnly(databasePath);

  try {
    const service = new IdentityService(database);
    const action = args[1];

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
    process.stderr.write(`Identity 管理命令失败：${message}\n`);
    process.exitCode = 1;
  });
}
