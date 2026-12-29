# P5.5 独立评测 Core（Unraid）

状态：P5.5 代码已合并至 `core/main`，隔离部署模板与零费用 Runner/聚合账单结算 CLI 已发布；**尚未在 Unraid 部署验收，也未执行真实模型评测**。本环境只允许独立隔离部署，严禁连接生产 Core。

发布依据：PR [#275](https://github.com/banmuxing/guifen-web-satellite/pull/275) 已合并，合并提交 `a8d83cd3fca93ae0e556c08ef0227cdfdc2ae949`，CI 与 GHCR 发布成功。后续 `core/main` 的 P0 研究真实性测试已由 PR #346 合并（运行逻辑测试提交 `0aab69f68047e871ef322a7f55c222415bc920aa`）。随后 README 与架构文档提交 `8f398f52efc2971eae3b85f071b7c712801cf34b`、`8e57332dc8a2306ae29c3422623d3dc3d62234c8` 通过 CI，并触发了文档版本镜像发布。当前 `core/main` 对应的不可变镜像为：

`ghcr.io/banmuxing/guifen-core:sha-8e57332dc8a2306ae29c3422623d3dc3d62234c8@sha256:2eefbd63fac22a6c164463602256db4a1121a693f0f61a29b1714c21d71bf094`

**镜像说明：** `8e57332...` 是文档提交；该镜像包含此前已合并的 P0 代码，但这次构建本身没有新增运行逻辑。镜像发布与隔离部署验收是两个独立状态。

本目录只定义独立评测 Core 的容器边界，不会自动运行基准题或调用模型。镜像已发布不代表隔离环境已部署，更不代表已获准运行真实模型评测。

## 与 P0 三层验证的关系

本目录的 P5.5 Runner 是后续可选的模型能力评测设施，不是 P0 研究工具真实性验收的前置条件。P0 的前两层应先通过 Core 内部自动化测试与隔离 API 集成测试完成；这两层不需要 Provider Key，也不需要 Runner `execute`。生产 Core + Satellite 的第三层仅在前两层通过后走正常业务流程，且只读核验生产账本，不做故障注入。不要为了接入隔离 Core 而修改 Caddy、生产 TLS 或生产配对配置。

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

1. **隔离部署尚未验收。** 必须先验证独立 Core、独立空数据库、独立 Master Key、独立设备身份、私有配置文件权限、镜像 digest、loopback 端口和全部挂载路径。
2. **Provider 侧真实硬性消费上限尚未验证。** 如果 DeepSeek 项目限额只是告警而非硬限制，禁止真实调用。
3. **真实费用结算仍需人工证据。** 必须使用专用且独占的评测 Key，取得官方 usage CSV 与官方盖章账单，由操作者核验并显式批准。账单未到、Key 非独占、金额超过预留或证据变化时，运行保持未结算。
4. **100 条基线尚未真实运行和评分。** CI 的合成测试只证明 Runner 与安全边界，不代表模型能力得分。

因此，当前可以开始的仅是**零模型调用的隔离 Core 部署与拓扑验收**。不得配置 Provider Key 或运行 Runner `execute`，除非隔离部署、硬预算上限及真实评测预算均经过单独核验和授权。

## 一、创建空目录与独立密钥

仅在确认开始隔离环境部署后执行。命令只创建新目录和新密钥，不读取、复制、停止或修改生产 Core；目标路径已存在时拒绝覆盖。

```bash
set -euo pipefail
ROOT="/mnt/cache/appdata/guifen-p55-eval"
PROD="/mnt/cache/appdata/guifen-core"
if [ -e "$ROOT" ]; then echo "拒绝继续：目标目录已存在"; exit 1; fi
if [ ! -d "$PROD" ]; then echo "生产 Core 路径不存在，停止核对"; exit 1; fi
install -d -o 99 -g 100 -m 0700 "$ROOT/data" "$ROOT/secrets" "$ROOT/runner" "$ROOT/runner/artifacts" "$ROOT/runner/runs" "$ROOT/billing"
umask 077
openssl rand -hex 32 > "$ROOT/secrets/core-credential-master-key"
chown 99:100 "$ROOT/secrets/core-credential-master-key"
chmod 0400 "$ROOT/secrets/core-credential-master-key"
test "$(wc -c < "$ROOT/secrets/core-credential-master-key")" -eq 65
test "$(stat -c '%a' "$ROOT/secrets/core-credential-master-key")" = 400
test "$(stat -c '%u:%g' "$ROOT/secrets/core-credential-master-key")" = 99:100
test -z "$(find "$ROOT/data" -mindepth 1 -maxdepth 1 -print -quit)"
install -o 99 -g 100 -m 0400 /dev/null "$ROOT/secrets/runner-config.json"
echo "隔离目录与独立密钥已创建；密钥内容不会显示。"
stat -c '%A %U:%G %n' "$ROOT" "$ROOT/data" "$ROOT/secrets" "$ROOT/runner" "$ROOT/runner/artifacts" "$ROOT/runner/runs" "$ROOT/billing" "$ROOT/secrets/core-credential-master-key" "$ROOT/secrets/runner-config.json"
```

不要把密钥内容发到聊天、截图、GitHub 或日志中。数据库与对应 Master Key 必须纳入同一套受保护备份流程。

## 二、固定不可变镜像

使用已发布并经过 CI 的 `core/main` 镜像，固定完整 tag 与 digest；不要使用 `edge` 或其他浮动 tag：

```bash
export GUIFEN_EVAL_CORE_IMAGE='ghcr.io/banmuxing/guifen-core:sha-6fccbdd5d6e6379f2a81f36b43a50d7a79b122f1@sha256:6fb70a75ec8bf3eb700fa464e60fe9865d36d228858c38eab3bcb7c4edfbe8ae'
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

隔离 Core 数据库为空，必须创建全新的评测 principal 和设备身份。不能导入生产 principal、Cookie、device token 或对话。Runner 只从独立挂载的只读配置文件读取设备 token；该文件必须由 UID 99/GID 100 拥有且权限为 0400，不能放进 Git、Compose 环境变量或命令参数。

配置文件结构如下，所有值必须替换为隔离实例的真实信息；示例 token 不是可用凭据：

```json
{
  "baseUrl": "http://127.0.0.1:8788",
  "allowedHostnames": ["127.0.0.1"],
  "deviceToken": "REPLACE_WITH_EVALUATION_DEVICE_TOKEN",
  "allowedOrigin": "http://127.0.0.1:18788",
  "artifactDirectory": "/evaluation/artifacts"
}
```

Runner CLI 在 Core 容器内以独立 Node 进程运行，连接 127.0.0.1:8788，不增加对外端口。它为每个 benchmark case 创建独立 conversation，并将每一步的 request ID、状态、prompt hash、预留金额与私有答案路径持久化到 /evaluation/runs。若 Core evidence API 缺失、provider/model 与 run plan 不一致或 evidence 无法验证，Runner 会停止并保留 reservation，不会伪造完成状态。

Provider Key 必须是独立评测凭据。只有在预算、Provider 硬限额和隔离环境验收全部通过后，才通过隔离 Core 管理界面配置。严禁放入 Compose、shell history、Runner 配置文件、Git 或 README。

Runner 命令入口（只有在单独获批后才能执行）：

- 在隔离 Core 容器内运行 `/nodejs/bin/node /app/dist/src/evaluation/cli.js prepare|execute|billing-capture|billing-review`。
- Runner 配置文件在宿主机 `/mnt/cache/appdata/guifen-p55-eval/secrets/runner-config.json`，容器内为只读 `/run/evaluation/runner-config.json`；只保存隔离设备 token，不保存 Provider Key。
- 运行目录与答案 artifacts 位于 `/evaluation/runs`、`/evaluation/artifacts`；官方账单源文件放在宿主机 `/mnt/cache/appdata/guifen-p55-eval/billing`，容器内只读映射为 `/provider-billing`。
- `execute` 在每步 dispatch 前持久化预留；completed/failed step 不会填写逐步实际费用，全部步骤终态后才允许整轮账单审核。
- `billing-capture` 只计算账单文件及记录摘要，不会自动证明官方真实性；`billing-review` 要求操作者显式确认 run ID、复核证据文件未变化，并把整轮实际金额写入 journal。金额高于保留预留时拒绝结算。


## Runner 命令参考（仅在未来获批后执行）

在隔离 Core 容器内运行 CLI；以下命令只是模板，不代表已获准调用模型。先创建 run plan：

```bash
RUN_ID="p55-run-001"
docker exec guifen-core-p55-eval /nodejs/bin/node /app/dist/src/evaluation/cli.js prepare \
  --out-dir "/evaluation/runs/$RUN_ID" \
  --core-commit-sha "<40位Core提交SHA>" \
  --deployment-state "isolated-unraid" \
  --provider "deepseek" \
  --model-id "<隔离Core实际模型ID>" \
  --prompt-policy-version "<提示词策略版本>" \
  --tools-mocked "false"
```

完成独立设备身份后，将隔离设备 token 写入只读配置文件（不要把 token 放入命令参数、shell history 或聊天）。随后执行可恢复 Runner：

```bash
docker exec guifen-core-p55-eval /nodejs/bin/node /app/dist/src/evaluation/cli.js execute \
  --dir "/evaluation/runs/$RUN_ID" \
  --config "/run/evaluation/runner-config.json" \
  --currency "USD" \
  --budget-limit-micros "<已审批预算微单位整数>" \
  --per-step-reservation-micros "<每步骤最大预留微单位整数>"
```

`execute` 会拒绝恢复时改变 currency/budget/reservation 配置；它不会重发已 dispatch 的请求。所有步骤终态后，从专用 Key 导出官方 CSV 与盖章账单，放入 `/provider-billing`。再运行 `billing-capture` 记录原始文件 hash 与操作者提供的金额，最后人工核对并运行 `billing-review --approve-run-id "$RUN_ID"`。capture 不是官方签名验证；review 是显式人工批准，不是自动解析账单。任何金额超过已保留预算、证据文件发生变化或账单无法唯一归属时都不能结算。 `execute` 同时会把最终答案/trace引用与 token 用量同步到 `responses.json`。账单通过 review 后，人工填写 `review.json` 的评分，再运行 `finalize --dir "/evaluation/runs/$RUN_ID"`；如果存在 step journal 但整轮账单尚未 settled，finalize 会拒绝生成 run record。

## 五、DeepSeek 官方计费证据路径（聚合结算）

DeepSeek 官方 FAQ 说明：

- Usage 页面可以按时间范围与 API Key 筛选用量，并导出 ZIP；其中 amount CSV 包含按 Key 的用量明细。
- Usage 页面支持导出带官方印章的用量账单，并选择账单时区。
- Projects 页面支持按项目管理 API Key，并设置项目级月度消费限额；当前 FAQ 描述的限额周期为月度。
- 公开的 Get User Balance API 仅返回账户余额信息，不是逐请求扣费流水。
- 模型 API 响应中的 usage 是官方计费 Token 用量；公开价格表说明计费规则，但不能把本地估算结果冒充平台实际扣费账单。

官方入口：
- FAQ：https://api-docs.deepseek.com/faq/
- Pricing：https://api-docs.deepseek.com/quick_start/pricing/
- Balance API：https://api-docs.deepseek.com/api/get-user-balance

因此，当前可行的候选方案不是逐请求实时结算，而是**专用项目 + 专用 API Key + 单次评测运行 + 官方按 Key 导出的实际用量账单**：

1. 为评测新建独立 DeepSeek Project，并在该项目内新建唯一评测 API Key；不要复用 Default Project、生产 Key 或其他用途 Key。
2. 设置并验证项目级月度消费限额。该项目在同一计费周期内不得有其他调用；如果平台界面不能确认限额是硬限制，停止评测。
3. 一个计费周期只运行一轮评测，记录开始/结束时间、时区、项目与 Key 标识；不得把其他测试或人工调用混进同一个 Key。
4. 运行后从 Usage 页面导出按 Key 的 amount CSV，并导出官方盖章用量账单。保留原始文件、导出时间、账单时区与 SHA-256。
5. 将专用 Key 在评测时间窗内的实际账单金额作为该 run 的聚合权威费用证据；不能据此伪造每个 case/step 的独立实际费用。

Runner 已改为整轮聚合结算：逐步骤只保留最大费用预留，不写逐步骤实际费用；所有步骤进入 completed/failed 终态后，操作者再导入官方按 Key 账单、核对专用 Key 与时间窗，并显式批准整轮实际金额。金额超过预留总额或预算、账单文件被修改、run 未完整终态时拒绝结算。不得用 Token 数乘公开单价替代实际账单。

## 六、Provider 侧硬性消费上限

真实模型评测前，必须使用专门评测 API Key/项目，不与生产凭据共用；设置并验证真实硬性消费上限，而不是通知阈值；保存限额与重置周期证据。达到预算、计费证据缺失、状态不确定、连续失败或人工中止时，立即停止后续步骤。如果 Provider 只支持告警而不支持硬限制，真实评测继续阻塞。

## 七、停止与清理

停止容器但保留隔离数据：

```bash
docker compose -p guifen-p55-eval -f compose.yaml down
```

不要把 down -v 当作清理命令；本 Compose 使用 bind mount。只有确认不再需要评测数据、人工评分和审计记录，并另有安全备份后，才可单独决定删除目录。

## 验收记录

部署后记录发布镜像 tag + digest、Core commit、容器 ID、启动时间、health、挂载路径、端口绑定、独立 principal/device 标识（不记录 token）、Provider 项目/Key 标识（不记录 Key）、消费上限证据、账单证据来源和 runner 版本。秘密值不得进入记录。