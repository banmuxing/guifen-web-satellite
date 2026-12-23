# P5.5 独立评测 Core（Unraid）

状态：隔离部署模板已准备；尚未在 Unraid 执行；不得连接生产 Core。

本目录只定义独立评测 Core 的容器边界，不会自动运行基准题或调用模型。P5.5 PR #275 仍为 Draft；只有代码合并并发布不可变镜像 digest 后，才能填入镜像变量。

## 安全边界

- 独立容器 guifen-core-p55-eval，独立 Compose 项目 guifen-p55-eval。
- 独立空数据库目录 /mnt/cache/appdata/guifen-p55-eval/data；禁止复制或挂载生产 /mnt/cache/appdata/guifen-core。
- 独立 32-byte credential master key；禁止复用生产 Master Key。
- Core 端口只绑定 127.0.0.1:18788；不经过 Caddy，不对 LAN 或公网发布。
- 不挂载生产 Compose、数据库、备份、密钥或 Satellite 数据；不接入生产 SearXNG。
- 不在 Compose、命令行或文件中写 Provider API Key。未来如获单独授权，通过隔离 Core 管理界面保存。
- 不使用 host network；Compose 项目使用独立 bridge network，允许 Core 向 Provider 发起出站 HTTPS，但不开放外部入站端口。
- Provider 侧消费上限必须在真实模型调用前单独设置并验证；Core 本地预算不能代替 Provider 硬限制。

## 当前阻塞

1. PR #275 尚未合并及发布包含 evidence API 的 Core 镜像。不要用生产镜像 tag 猜测替代。
2. journaled-runner 目前是受控执行库，不是完整的 Unraid CLI/Compose runner 服务。真实评测前还需要独立 runner 入口，负责受保护设备凭据、逐步骤执行、人工停止与安全退出；不能手工拼 HTTP 循环绕过 journal。
3. 权威 Provider 逐请求计费证据尚未接通。不能把 token usage 或公开单价换算成实际费用。

因此，此 Compose 当前只供审查，不要在 Unraid 执行。

## 一、创建空目录与独立密钥

仅在确认开始隔离环境部署后执行。命令只创建新目录和新密钥，不读取、复制、停止或修改生产 Core；目标路径已存在时拒绝覆盖。

```bash
set -euo pipefail
ROOT="/mnt/cache/appdata/guifen-p55-eval"
PROD="/mnt/cache/appdata/guifen-core"
if [ -e "$ROOT" ]; then echo "拒绝继续：目标目录已存在"; exit 1; fi
if [ ! -d "$PROD" ]; then echo "生产 Core 路径不存在，停止核对"; exit 1; fi
install -d -o 99 -g 100 -m 0700 "$ROOT/data" "$ROOT/secrets"
umask 077
openssl rand -hex 32 > "$ROOT/secrets/core-credential-master-key"
chown 99:100 "$ROOT/secrets/core-credential-master-key"
chmod 0400 "$ROOT/secrets/core-credential-master-key"
test "$(wc -c < "$ROOT/secrets/core-credential-master-key")" -eq 65
test "$(stat -c '%a' "$ROOT/secrets/core-credential-master-key")" = 400
test "$(stat -c '%u:%g' "$ROOT/secrets/core-credential-master-key")" = 99:100
test -z "$(find "$ROOT/data" -mindepth 1 -maxdepth 1 -print -quit)"
echo "隔离目录与独立密钥已创建；密钥内容不会显示。"
stat -c '%A %U:%G %n' "$ROOT" "$ROOT/data" "$ROOT/secrets" "$ROOT/secrets/core-credential-master-key"
```

不要把密钥内容发到聊天、截图、GitHub 或日志中。数据库与对应 Master Key 必须纳入同一套受保护备份流程。

## 二、发布后固定不可变镜像

PR #275 合并、CI 通过且 GHCR 发布完成后，获取完整镜像 digest。不要使用浮动 tag。把占位符替换为真实 tag 与 digest：

```bash
export GUIFEN_EVAL_CORE_IMAGE='ghcr.io/banmuxing/guifen-core:sha-<发布提交SHA>@sha256:<完整镜像digest>'
docker compose -p guifen-p55-eval -f compose.yaml config
```

先只渲染配置，不启动容器。检查输出只有 guifen-core-p55-eval；端口为 127.0.0.1:18788:8788；挂载仅位于 /mnt/cache/appdata/guifen-p55-eval；没有生产路径、host network、额外服务或 Provider Key。digest 未发布或展开结果异常时不得启动。

## 三、隔离 Core 启动验收

只有镜像 digest 固定、配置核对无误后才执行：

```bash
docker compose -p guifen-p55-eval -f compose.yaml pull
docker compose -p guifen-p55-eval -f compose.yaml up -d
docker compose -p guifen-p55-eval -f compose.yaml ps
docker inspect guifen-core-p55-eval --format '状态={{.State.Status}} 健康={{if .State.Health}}{{.State.Health.Status}}{{else}}无{{end}} 镜像={{.Config.Image}} 重启={{.RestartCount}}'
curl --fail --silent --show-error http://127.0.0.1:18788/health/ready
docker inspect guifen-core-p55-eval --format '{{json .Mounts}}'
docker inspect guifen-core-p55-eval --format '{{json .NetworkSettings.Networks}}'
docker port guifen-core-p55-eval
```

预期 ready 返回 HTTP 200，数据库和 memory ledger 均为 ok。确认没有生产目录挂载，端口只绑定 127.0.0.1，未挂载 Caddy 或生产容器卷。容器运行时不得复制或恢复生产数据库。

## 四、设备与 Provider 凭据

隔离 Core 数据库为空，必须创建全新的评测 principal 和设备身份。不能导入生产 principal、Cookie、device token 或对话。未来 runner 需要从隔离实例专用的受保护凭据文件读取设备 token；当前 runner 入口尚未完成，暂时不要手工创建 token 文件或启动评测。

Provider Key 必须是独立评测凭据。只有在预算、权威计费证据和 runner 入口全部验收后，才通过隔离 Core 管理界面配置。严禁放入 Compose、shell history、Git 或 README。

## 五、Provider 侧硬性消费上限

真实模型评测前，必须使用专门评测 API Key/项目，不与生产凭据共用；设置并验证真实硬性消费上限，而不是通知阈值；保存限额与重置周期证据。达到预算、计费证据缺失、状态不确定、连续失败或人工中止时，立即停止后续步骤。如果 Provider 只支持告警而不支持硬限制，真实评测继续阻塞。

## 六、停止与清理

停止容器但保留隔离数据：

```bash
docker compose -p guifen-p55-eval -f compose.yaml down
```

不要把 down -v 当作清理命令；本 Compose 使用 bind mount。只有确认不再需要评测数据、人工评分和审计记录，并另有安全备份后，才可单独决定删除目录。

## 验收记录

部署后记录发布镜像 tag + digest、Core commit、容器 ID、启动时间、health、挂载路径、端口绑定、独立 principal/device 标识（不记录 token）、Provider 项目/Key 标识（不记录 Key）、消费上限证据、账单证据来源和 runner 版本。秘密值不得进入记录。