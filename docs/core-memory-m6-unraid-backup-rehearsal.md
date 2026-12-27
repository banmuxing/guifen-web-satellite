# Core Memory M6：Unraid 备份与迁移演练手册

> <badge>历史演练文档，禁止直接作为当前生产升级手册</badge>
> **状态更新（2026-12-27）：** 本文记录的是 2026-12-17 左右 schema v3→v7 的历史演练基线，现已过时。当前 `core/main` 代码最新 schema 为 v34（Growth Memory v1 的 v33 + Growth Reflection v1 的 v34）；这只代表仓库代码版本，**不代表 Unraid 生产数据库已迁移**。生产当前 schema 本轮未核实。本文中的 v3/v7 版本号、迁移命令和验收结论不得直接用于当前生产部署。部署前必须按生产实际数据库检查结果重写/复核 runbook，并在完整数据副本上演练 v33、v34 及删除账本恢复。

> 当前用途：准备与验证步骤；不是生产迁移授权。
> **禁止直接用生产数据目录做演练。** 所有迁移演练必须使用独立副本目录和独立容器。
> 当前 Unraid Core 数据库此前记录为 schema v3；Memory migration v4–v7 尚未在生产库执行。

## 1. 本轮已验证的部署约定

来自 `core-service/compose.yaml`：

- 容器：`guifen-core`
- 容器数据目录：`/app/data`
- 默认宿主机目录：`/mnt/cache/appdata/guifen-core`
- SQLite：`/app/data/core.sqlite`
- 删除账本默认位置：`/app/data/memory-deletion-ledger.jsonl`
- 容器用户：UID:GID `99:100`
- 服务端口：8788
- 不需要修改 Caddy 网络；Core 端口不应暴露公网。

如 Compose 设置了自定义 `GUIFEN_CORE_DATA_DIR`，必须以实际容器 Mount Source 为准，不可直接照抄默认路径。

## 2. 迁移前备份生产数据库（只备份，不迁移）

先在 Unraid 终端确认挂载来源：

```bash
docker inspect guifen-core --format '{{range .Mounts}}{{println .Source "->" .Destination}}{{end}}'
```

确认数据库所在的宿主机目录确实映射到 `/app/data`。如果输出与预期不符，停止操作并先核对 Compose。

选择一个**独立、可靠且有足够空间**的备份目录。不要默认把唯一备份留在同一 Cache Pool：

```bash
DATA_DIR="/mnt/cache/appdata/guifen-core"
BACKUP_DIR="/mnt/user/backups/guifen-core/pre-memory-v7-$(date +%Y%m%d-%H%M%S)"

mkdir -p "$BACKUP_DIR"
docker stop guifen-core

for file in "$DATA_DIR"/core.sqlite* "$DATA_DIR"/memory-deletion-ledger.jsonl; do
  [ -e "$file" ] && cp -a "$file" "$BACKUP_DIR"/
done

cd "$BACKUP_DIR"
: > SHA256SUMS
for file in core.sqlite* memory-deletion-ledger.jsonl; do
  [ -f "$file" ] && sha256sum "$file" >> SHA256SUMS
done
cat SHA256SUMS

docker start guifen-core
```

注意：
- 如果你的实际数据目录不是默认路径，先替换 `DATA_DIR`。
- 当前 v3 数据库通常还没有 JSONL ledger；循环会跳过不存在的文件。
- 停止容器是为了让 SQLite 正常关闭并完成 WAL 收尾；不要在 Core 正在运行时只复制 `core.sqlite` 主文件。
- 备份目录应在独立的阵列 share 或其他可靠备份介质中。若备份目录不在该位置，请替换 `BACKUP_DIR`。
- 备份中不需要复制 DeepSeek Key 文件；请继续单独保护 secrets。
- 此步骤不升级数据库、不修改容器配置、不删除任何数据。

## 3. 在独立副本上演练迁移

先设置独立演练目录，并从备份复制数据库文件。不要把演练目录指向生产目录：

```bash
REHEARSAL_DIR="/mnt/cache/appdata/guifen-core-rehearsal"
mkdir -p "$REHEARSAL_DIR"
cp -a "$BACKUP_DIR"/core.sqlite* "$REHEARSAL_DIR"/
if [ -f "$BACKUP_DIR/memory-deletion-ledger.jsonl" ]; then
  cp -a "$BACKUP_DIR/memory-deletion-ledger.jsonl" "$REHEARSAL_DIR"/
fi
chown -R 99:100 "$REHEARSAL_DIR"
chmod 700 "$REHEARSAL_DIR"
```

拉取精确版本镜像（不会替换现有 `guifen-core` 容器）：

```bash
docker pull ghcr.io/banmuxing/guifen-core:sha-b6c3d9751f7324bc193acfd6480974f721b40487
```

使用独立容器和独立副本启动迁移演练：

```bash
docker run -d \
  --name guifen-core-rehearsal \
  --network none \
  --user 99:100 \
  --read-only \
  --tmpfs /tmp \
  --security-opt no-new-privileges \
  --cap-drop ALL \
  -e NODE_ENV=production \
  -e CORE_HOST=127.0.0.1 \
  -e CORE_PORT=8788 \
  -e CORE_DATABASE_PATH=/app/data/core.sqlite \
  -v "$REHEARSAL_DIR:/app/data" \
  ghcr.io/banmuxing/guifen-core:sha-b6c3d9751f7324bc193acfd6480974f721b40487
```

检查演练容器：

```bash
docker logs --tail=100 guifen-core-rehearsal
docker exec guifen-core-rehearsal node -e "fetch('http://127.0.0.1:8788/health/ready').then(async r => { console.log(r.status, await r.text()); process.exit(r.ok ? 0 : 1); }).catch(e => { console.error(e); process.exit(1); })"
docker exec guifen-core-rehearsal node dist/src/admin.js memory ledger verify
docker exec guifen-core-rehearsal node dist/src/admin.js memory ledger status
```

演练结束后清理的只是**独立演练容器和副本**：

```bash
docker rm -f guifen-core-rehearsal
rm -rf "$REHEARSAL_DIR"
```

删除前再次确认 `REHEARSAL_DIR` 的完整路径，不能把变量改成生产数据目录。

## 4. 恢复演练的范围

自动化测试已覆盖：
- 旧 SQLite + 新 ledger 的删除事件重放。
- 删除账本 fsync 成功但 SQLite 事务失败后的恢复。
- 未完成 release intent 重新施加删除抑制。
- 已提交 release commit 在旧备份上的重放。
- ledger 缺失、截断、内容篡改、checkpoint 超前时 fail closed。
- FTS 删除、审计脱离正文和重放后的幂等性。

Unraid 副本演练还需要确认：
- v3 数据库可在副本上顺利升级到 v7。
- v7 初始化会创建独立 ledger，权限允许 UID:GID 99:100 读写。
- readiness 返回 200，ledger verify/status 成功。
- 重启演练容器后数据库和 ledger 仍可读取。
- 演练没有连接模型、发送真实 API 请求或访问生产目录。

## 5. 生产迁移门槛

只有完成备份、独立副本迁移与恢复演练，并且用户明确确认后，才安排生产容器升级。生产迁移时必须再次备份 SQLite 与 ledger；不要把本手册中的演练容器命令改成直接挂载生产目录。

不修改 Caddy，不删除 Dialogue 原始聊天，不在此阶段激活 Identity，不发送真实模型请求。
