# Core M7.4：历史 Unraid 迁移与验收手册

> **历史文档，不是当前部署指引。** 本手册记录 M7.4/schema v8 的早期迁移预案；截至 2026-12-15，M7.4 Core 已在 Unraid 运行 healthy，当前开发分支已推进到 M8.1/schema v9。后续联合部署请以 [Core M8.1 Memory API 部署说明](core-m8-memory-api-rollout.md) 为准，不要照搬本文件中的旧镜像或旧 schema 步骤。

> 当前状态：仅为预案，尚未在 Unraid 执行。
> 生产 Core 当前仍运行旧版本；本手册不代表已备份、已迁移或已验收。
> 未经用户明确确认，不执行生产停机、镜像替换、数据库迁移或人格激活。

## 1. 本次涉及的固定版本

### Core

- 镜像：`ghcr.io/banmuxing/guifen-core:sha-fe39bc012eacb4f6bd42160529bc226a7bc09908`
- Digest：`sha256:b0c55c4b0f3423d065a4783e031f802a7d05c0a9d68fc4ac29d6e035b7139e30`
- 包含 SQLite migration v8、设备配对、设备 Cookie、对话 HTTP API、requestId 状态恢复和未完成轮次列表。

### Web Satellite

- 镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-fe39bc0`
- Digest：`sha256:fbbb6236429c2754a4a932269a5409403d944a657f3bdcd982de9c57cb423dc3`
- 包含 `/core/` Nginx 代理、独立 Core 文本测试面板和 Core HTTP 适配器。
- 原 Nestor 主面板、ASR/TTS 和现有语音流程保持不变。
- Caddy 网络、端口、配置均不需要修改。

### 生产配置要求

Core Compose 需要增加或设置：

Core API 单条消息最大 16,000 字符，Core Fastify 与 Satellite Nginx `/core/` body limit 均为 64 KB，以容纳多字节中文 UTF-8 JSON。

```yaml
CORE_ALLOWED_ORIGIN: https://guifen.nidie.uk:9443
```

必须是精确 HTTPS Origin，不带路径、不带尾斜杠。不要覆盖用户现有 Compose 中的 DeepSeek Key、模型设置、卷映射或其他参数；只增加该环境变量并按计划更新镜像。

Core 数据目录和数据库路径：

- Unraid 数据目录：`/mnt/cache/appdata/guifen-core`
- 容器数据库：`/app/data/core.sqlite`
- 独立删除账本：`/app/data/memory-deletion-ledger.jsonl`

## 2. 为什么必须先备份两个文件

Core 的 SQLite 主数据库与删除账本是两个独立持久化对象。删除操作先写入独立账本，再清理 SQLite；恢复旧快照时，必须用账本重放快照之后的删除事件。

因此：
- 必须同时备份 `core.sqlite` 和 `memory-deletion-ledger.jsonl`。
- 如果旧版本尚未创建账本文件，应明确记录“备份时不存在”；v8 首次启动会初始化新账本。
- 不能只恢复 SQLite 而遗漏账本。
- 不能把 v8 数据库直接交给旧版 v3 镜像。回滚必须先恢复旧数据库快照，再启动旧镜像。
- 不要在 Core 运行时直接复制 SQLite 主文件；先正常停止容器，确保 SQLite 连接关闭。

## 3. 阶段 A：生产数据备份（尚未执行）

建议将备份放在 appdata 目录之外，例如 Unraid array 的独立备份目录。路径由用户确认后再使用。

示例命令（仅供计划，不要现在执行）：

```bash
set -euo pipefail

BACKUP_DIR="/mnt/user/backups/guifen-core-m7-20261215"
DATA_DIR="/mnt/cache/appdata/guifen-core"

# 防止误把备份放进正在迁移的生产数据目录。
case "$BACKUP_DIR/" in
  "$DATA_DIR/"*) echo "错误：备份目录不能位于生产数据目录内"; exit 1 ;;
esac

mkdir -p "$BACKUP_DIR"
if [ -n "$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -print -quit)" ]; then
  echo "错误：备份目录非空。请换一个全新的备份目录，避免覆盖旧备份。"
  exit 1
fi

# 本步骤只接受原本正在运行的生产容器，避免误改变用户原有状态。
if [ "$(docker inspect --format '{{.State.Running}}' guifen-core)" != "true" ]; then
  echo "错误：guifen-core 当前并非运行状态；请先确认生产状态，不自动启动它。"
  exit 1
fi

restart_core_if_needed() {
  local running
  running="$(docker inspect --format '{{.State.Running}}' guifen-core 2>/dev/null || true)"
  if [ "$running" = "false" ]; then
    docker start guifen-core >/dev/null
  fi
}
# 在停止容器之前安装保护；复制、校验或人工中断时都会尽力恢复原运行状态。
trap restart_core_if_needed EXIT
docker stop --time 30 guifen-core

if [ ! -s "$DATA_DIR/core.sqlite" ]; then
  echo "错误：生产 SQLite 数据库不存在或为空"
  exit 1
fi

cp -a "$DATA_DIR/core.sqlite" "$BACKUP_DIR/"

for name in core.sqlite-wal memory-deletion-ledger.jsonl; do
  if [ -f "$DATA_DIR/$name" ]; then
    cp -a "$DATA_DIR/$name" "$BACKUP_DIR/"
    echo "已备份：$name"
  else
    echo "备份时不存在：$name"
  fi
done

(
  cd "$BACKUP_DIR"
  find . -maxdepth 1 -type f ! -name SHA256SUMS -print0 |
    sort -z |
    xargs -0 -r sha256sum
) > "$BACKUP_DIR/SHA256SUMS"

ls -lah "$BACKUP_DIR"
cat "$BACKUP_DIR/SHA256SUMS"

docker start guifen-core
trap - EXIT
echo "Core 已重新启动。请等待 Docker health 状态恢复为 healthy。"
docker inspect --format '{{.State.Health.Status}}' guifen-core
```

验收要求：
- 主数据库备份文件存在且非空。
- 每个实际存在的 WAL 和删除账本文件均有备份；`core.sqlite-shm` 不作为恢复依据，SQLite 会在重新打开数据库时重建它。
- SHA-256 输出已保存。
- 原 Core 容器已重新启动并恢复 healthy。
- 备份目录不在 `/mnt/cache/appdata/guifen-core` 内，避免被容器卷和清理操作影响。

## 4. 阶段 B：在副本上演练 v8 迁移（推荐先做）

1. 将下面的 `BACKUP_DIR` 改成阶段 A 实际使用的备份目录；测试目录必须是全新空目录。
2. 在 Unraid 终端执行以下命令，先校验备份，再复制到独立测试目录。原生产容器保持运行，绝不把测试目录映射到生产目录：

```bash
BACKUP_DIR="/mnt/user/backups/guifen-core-m7-20261215"
REHEARSAL_DIR="/mnt/cache/appdata/guifen-core-m7-rehearsal"

(
  cd "$BACKUP_DIR"
  sha256sum -c SHA256SUMS
)

mkdir -p "$REHEARSAL_DIR"
if [ -n "$(find "$REHEARSAL_DIR" -mindepth 1 -maxdepth 1 -print -quit)" ]; then
  echo "错误：演练目录非空，请先确认并使用全新目录"
  exit 1
fi

cp -a "$BACKUP_DIR/core.sqlite" "$REHEARSAL_DIR/"
for name in core.sqlite-wal core.sqlite-shm memory-deletion-ledger.jsonl; do
  if [ -f "$BACKUP_DIR/$name" ]; then
    cp -a "$BACKUP_DIR/$name" "$REHEARSAL_DIR/"
  fi
done
chown -R 99:100 "$REHEARSAL_DIR"
ls -lah "$REHEARSAL_DIR"
```

3. 使用新 Core 镜像启动一个仅绑定本机回环地址的临时容器，端口 8789：

```bash
docker run --name guifen-core-m7-rehearsal --rm \
  --user 99:100 \
  --read-only \
  --tmpfs /tmp \
  --cap-drop ALL \
  --security-opt no-new-privileges:true \
  -p 127.0.0.1:8789:8788 \
  -e CORE_HOST=0.0.0.0 \
  -e CORE_PORT=8788 \
  -e CORE_DATABASE_PATH=/app/data/core.sqlite \
  -e CORE_ALLOWED_ORIGIN=https://guifen.nidie.uk:9443 \
  -v /mnt/cache/appdata/guifen-core-m7-rehearsal:/app/data:rw \
  ghcr.io/banmuxing/guifen-core:sha-fe39bc012eacb4f6bd42160529bc226a7bc09908@sha256:b0c55c4b0f3423d065a4783e031f802a7d05c0a9d68fc4ac29d6e035b7139e30
```

该演练不需要 DeepSeek Key，因为不发送模型请求；不要运行 model probe。

检查：

```bash
curl -i http://127.0.0.1:8789/health/ready
curl -i http://127.0.0.1:8789/core/v1/me
docker exec guifen-core-m7-rehearsal node dist/src/admin.js identity list
docker exec guifen-core-m7-rehearsal node dist/src/admin.js principal list
docker exec guifen-core-m7-rehearsal node dist/src/admin.js memory ledger verify
```

预期：
- `/health/ready` 返回 200，数据库和 memory ledger 均为 ok。
- 未配对的 `/core/v1/me` 返回 401，这是正常的安全默认行为。
- v1 人格仍是 `review`，不能因为迁移而自动激活。
- 原 principal、会话和身份记录仍存在。
- `memory ledger verify` 完整性通过；如果旧版本没有账本文件，v8 首次初始化后应有有效账本。
- 不发送任何真实模型请求。

演练结束后：

```bash
docker stop guifen-core-m7-rehearsal
```

保留测试目录和日志，直到用户确认演练结果。不要覆盖生产目录。

## 5. 阶段 C：生产迁移（必须另行明确确认）

只有阶段 A 备份和阶段 B 副本演练都通过，并且用户明确同意后，才安排：

1. 再次停止生产 `guifen-core`。
2. 创建一份迁移前的最终 SQLite + deletion ledger 双文件备份，并保存 SHA-256。
3. 仅将 Core 镜像更新为上面的固定 SHA 镜像。
4. 保留现有 DeepSeek Key、模型参数、数据卷和安全选项。
5. 新增 `CORE_ALLOWED_ORIGIN=https://guifen.nidie.uk:9443`。
6. 启动 Core，等待 Docker healthcheck healthy。
7. 检查 `/health/ready`、`identity list`、`principal list`、`memory ledger verify`。
8. 确认 v1 仍为 review；不要激活人格，不要发送模型 probe。
9. 只有 Core 稳定后，才将 Satellite 镜像更新为 `ghcr.io/banmuxing/guifen-web-satellite:sha-fe39bc0`（Digest：`sha256:fbbb6236429c2754a4a932269a5409403d944a657f3bdcd982de9c57cb423dc3`）。
10. 不改 Caddy；Satellite Nginx 会将同源 `/core/` 代理到 Unraid 主机 8788。

## 6. 阶段 D：配对与浏览器验收

生产迁移完成后再做：

1. 打开现有 HTTPS 地址 `https://guifen.nidie.uk:9443`。
2. Core 测试面板应显示未配对；如果显示 Core API 不可用，先检查 Satellite Nginx 的 `/core/` 代理和 Core healthy 状态。
3. 在 Unraid 交互式终端查看 principal：

```bash
docker exec -it guifen-core node dist/src/admin.js principal list
```

4. 如果没有 principal，才创建一个；创建需要 TTY 二次确认：

```bash
docker exec -it guifen-core node dist/src/admin.js principal create
```

5. 为现有 principal 创建一次性配对码（有效期 5 分钟，只显示一次）：

```bash
docker exec -it guifen-core node dist/src/admin.js device pair-code <principalId> "桂芬儿 Web Satellite"
```

按 CLI 提示输入精确确认短语。不要把配对码写入聊天记录、日志或截图。
6. 将配对码输入网页 Core 面板；成功后浏览器仅持有 Secure、HttpOnly、SameSite=Strict Cookie。
7. 刷新页面，确认设备仍已配对、会话和历史可以恢复。
8. 发送/登出/撤销等验收按后续清单逐项进行。

### 人格激活门槛

当前 Identity v1 仍处于 `review`。因此，即使设备配对成功，发送聊天消息也会得到 `IDENTITY_NOT_ACTIVE`，且不会写入用户消息或发送模型请求。这是预期的安全保护。

只有用户明确决定激活，并在交互式 TTY 中完成身份哈希核对和二次确认后，Core 聊天才会放行。任何迁移、配对或浏览器测试都不能自动激活人格。

## 7. 回滚规则

如果 v8 演练或生产迁移失败：

1. 停止新 Core 容器。
2. 不要只切回旧镜像。
3. 从迁移前备份恢复 `core.sqlite` 和当时存在的 `memory-deletion-ledger.jsonl`。
4. 若备份时不存在删除账本，则按备份清单确认后移除新版本生成的账本文件；若备份存在账本，必须恢复原账本。
5. 清理或恢复迁移期间产生的 SQLite WAL/SHM sidecar，确保它们与恢复的主数据库属于同一快照。
6. 将 Core 镜像恢复到原先固定版本：`ghcr.io/banmuxing/guifen-core:sha-82b873a983e744fef392a0ea80fe9aea2aa3351c`。
7. 启动旧容器，检查 health、Identity 和原会话数据。

绝不能让旧版 v3 镜像直接打开已迁移到 v8 的生产数据库。

## 8. 当前未执行事项

- 没有停止或重启 Unraid 生产 Core。
- 没有备份或复制生产数据库。
- 没有执行 v8 生产迁移。
- 没有更改生产 Core 或 Satellite 镜像。
- 没有修改 Caddy。
- 没有创建真实设备配对码或配对浏览器。
- 没有激活 Identity v1。
- 没有发送新的真实 DeepSeek 请求。
