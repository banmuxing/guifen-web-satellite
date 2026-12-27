# 桂芬儿 Core Service

独立于 Web Satellite 的 Core 1.0 服务。当前代码包含 Identity、Model、Dialogue、Cognition、Memory、设备配对认证、对话 HTTP API、设备授权的 Memory HTTP API，以及第一阶段 LAN 管理中心（Principal、设备、配对码、权限与审计）。Satellite 负责终端配对和交互，Core 是身份与授权的唯一权威。自动记忆候选提取、正式语音主链路切换和 Agency 仍未完成。

**当前生产快照（2026-12-19；以用户在 Unraid 提供的只读核验为准）：**
- Core 生产镜像：`ghcr.io/banmuxing/guifen-core:sha-4efcf7ccf9d1d94423dde23f62a210f220b671be`（PR #181）。
- 镜像 Digest：`sha256:ba1a650941e76e5f89fa2e5c634fff01c14b501c2d161998b380a90b7f1f49e1`。
- 实际运行镜像 ID：`sha256:27dc12b99cbab9e280818913b2df6f1c1e0356dc16eae9b624b79bdf3d965c5b`。
- 用户核验：容器 running / healthy、重启次数 0、`/health/ready` HTTP 200，数据库与 Memory Ledger 均报告 ok。
- PR #181 已将 `read_public_page` 与 `read_github_releases` 分离；但生产端到端测试仍暴露网页证据与 API 输出混淆的现象，研究链路尚不能标记为验收通过。
- `core/main` 生产基线代码定义 schema migration v1–v17；第一阶段分支拟新增 v18 工具执行账本。生产数据库的实际 schema version 尚未直接读取，不得将候选迁移写成已部署。
- PR #181 没有修改生产数据库 schema、Master Key、Provider 凭据、Compose、Caddy、Nginx、Docker 网络、端口或持久化路径。

**第一阶段状态（PR #182，2026-12-19）：**
- 已合并至 `core/main`，提交：`6988b7bec2c3298e3af436e1c9cba6c349b4405c`。
- CI：399/399 测试通过，0 失败；npm audit 0 vulnerabilities；Dockerfile/Compose healthcheck parity、镜像构建与持久化启动 smoke test 通过。
- Migration v18 `research_tool_execution_audit` 已进入代码主线，但尚未在生产数据库应用；只有部署新镜像并启动 Core 后才会执行。
- 生产端到端验收尚未完成。部署前备份整个 appdata 目录及独立 Memory deletion ledger；部署后需验证禁止搜索、只读网页、API-only、网页/API双证据、证据失败和中断恢复。

**历史阶段记录说明：** 下文按阶段保留早期设计与实现记录，其中部分日期、镜像、测试数量和“尚未实现”状态属于当时快照；如与本节冲突，以本节和项目根目录最新闭环计划为准。

隔离浏览器验收步骤见 [`test-harness/recovery-overflow/README.md`](test-harness/recovery-overflow/README.md)。该栈不会自动启动；只有用户明确执行测试步骤后才会创建测试容器和测试 volumes。

## 当前边界

- Core 与 Web Satellite 分别构建、运行、升级和重启。
- Core 使用 Node.js 22、TypeScript、Fastify 和 better-sqlite3。
- SQLite 数据位于容器外的持久化目录，启用 WAL、外键和 busy timeout。
- 仅允许一个 Core 实例访问这份 SQLite 数据库。
- ASR、TTS、麦克风和扬声器仍属于 Satellite 及其外接服务。
- 不依赖 Nestor；当前也不连接 Nestor。
- 已有受设备 Cookie 认证保护的 Core Dialogue API 与 Memory API；没有公开匿名聊天接口，也没有面向普通设备的 Identity/Model 配置管理 API。管理员另通过 LAN-only、管理员会话保护的 /admin 管理接口维护 Identity 与 Model 配置。
- Core LAN 管理中心默认仅授予 dialogue:read/dialogue:write；Memory scopes 必须由管理员单独选择，memory:write 与 memory:delete 必须同时包含 memory:read。宿主机 TTY CLI 保留为维护和恢复手段。
- 不要将此端口直接发布到公网；Satellite 通过现有 Nginx `/core/` 同源代理访问，外层 Caddy 网络保持不变。

## 健康检查

- `GET /health/live`：进程存活检查，不依赖数据库查询。
- `GET /health/ready`：就绪检查，同时验证 SQLite 探测和删除账本运行时文件状态；数据库或账本不可用时返回 HTTP 503。

## Unraid 部署准备

建议使用单一 Cache Pool 的本地 Btrfs 路径：

```bash
mkdir -p /mnt/cache/appdata/guifen-core
chown -R 99:100 /mnt/cache/appdata/guifen-core
```

Compose 以 Unraid 常见的 `nobody:users`（UID:GID 99:100）运行，并将宿主机目录挂载到容器的 `/app/data`。请勿把数据库目录放到 SMB/NFS 网络共享，也不要让多个 Core 容器同时打开同一数据库。

在本目录执行：

```bash
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 guifen-core
```

默认健康检查地址为 `http://<Unraid-IP>:8788/health/ready`。LAN 管理中心地址为 `http://<Unraid-LAN-IP>:8788/admin`（当前为 `http://192.168.0.2:8788/admin`）。8788 端口不得配置公网反向代理或路由器端口转发。

## 数据库注意事项

数据库默认路径为 `/app/data/core.sqlite`。服务启动时创建迁移账本，并通过有序迁移执行 Identity v1、Dialogue v2、Cognition v3、Memory v4、FTS5 搜索 v5、Cognition Memory Context v6、Memory 删除账本 checkpoint v7、设备认证 v8、设备配对权限范围 v9、终端身份元数据 v10、Core LAN 管理员凭据 v11。Migration v7 新增 `memory_deletion_ledger_state`；Migration v12 新增成长事件、证据核实审计，并扩展 Memory 来源类别；Migration v13 增加 Growth audit 的 principal 归属约束；Migration v14 新增模型供应商元数据、加密凭据和无秘密审计表（agent experience/preference/viewpoint）；Migration v15 新增 Core 服务端 allowlist 模型目录、持久化运行时模型选择和无秘密配置变更审计；Migration v16 新增 CNY 日/月预算、显式硬预算开关和无秘密预算变更审计；Migration v17 扩展服务端模型选择约束，保留既有 DeepSeek 选择并允许 OpenAI 与 Gemini allowlist；候选 Migration v18 增加研究工具执行账本（仅开发分支）；Memory Repository 初始化时校验独立 JSONL 删除账本，并按需重放账本领先于 SQLite checkpoint 的事件。迁移版本必须连续且名称稳定；迁移失败时该迁移及账本记录整体回滚。服务请求 SQLite WAL 模式。WAL 不是备份：正式部署前仍需完成并发读写、容器重启、异常退出和备份恢复测试。模型网络请求不得在持有 SQLite 写事务时执行；外部模型调用与数据库不具备跨系统 exactly-once 保证。


## Memory 当前实现状态

- SQLite 是记忆权威存储；Memory 项目数据按 principal 隔离，包含条目、不可变版本、来源、事件和删除 tombstone。
- M3 使用 SQLite FTS5 trigram 和短词精确子串回退；只检索有效、已确认且允许进入上下文的 ordinary/personal 记忆。
- M4 在内部 Cognition 调用前最多注入 5 条、合计最多 3,000 code points 的已确认记忆；检索失败时不调用模型。
- M5 提供宿主机 TTY 管理 CLI；写操作要求 SHA-256 和二次确认短语。
- M6 使用独立于 SQLite 快照的 JSONL 删除账本、哈希链和 checkpoint；删除先持久化账本，再清除 SQLite 正文、版本、来源和 FTS；恢复旧 SQLite 备份时按较新的账本重放删除抑制。
- `memory ledger status/verify` 使用只读数据库连接核验账本和 checkpoint；Core readiness 也会检查账本状态。
- 删除记忆不会删除 Dialogue 原始聊天；也不代表模型供应商侧数据已删除。
- M8.1 已增加设备授权的 Memory HTTP API：列表、详情、搜索、显式记住、确认、纠正、撤回和删除。Memory 写入继续经过现有 MemoryService 授权、来源验证、追加版本和独立删除账本。
- 记忆写入权限必须由管理员在创建一次性配对码时显式授予；旧设备和默认配对仍只有 dialogue scopes。
- Satellite M8.2 已提供记忆列表、搜索、显式记住、确认、纠正、撤回和删除界面；代码已完成，仍待生产浏览器验收。
- 当前只支持用户显式记住与管理；自动候选提取、自动合并/去重、向量检索和 MCP 工具调用仍未实现。
- schema v9 为配对码增加 scopes_json，已有 device token 权限不会被自动扩大；schema v10 增加可选终端身份元数据；schema v11 增加单一 LAN 管理员密码哈希表；schema v12 增加成长事件来源及审计语义，并将 `memory:delete` 作为独立设备权限。**截至 2026-12-17，生产 Unraid 已应用 v1–v12。**

### Memory 管理 CLI

```bash
docker exec guifen-core node dist/src/admin.js memory principals
docker exec guifen-core node dist/src/admin.js memory sources <principalId> [limit]
docker exec guifen-core node dist/src/admin.js memory list <principalId>
docker exec guifen-core node dist/src/admin.js memory show <principalId> <memoryId>
docker exec guifen-core node dist/src/admin.js memory search <principalId> "<query>"
docker exec guifen-core node dist/src/admin.js memory ledger status
docker exec guifen-core node dist/src/admin.js memory ledger verify
```

`remember/confirm/correct/retract/delete` 为写操作，必须使用交互式终端、完整 SHA-256 和精确二次确认。CLI 不自动执行数据库迁移。敏感记忆正文和哈希默认隐藏。
## Model Center 当前实现状态

- 模型中心现有 DeepSeek、OpenAI、Google Gemini 三家 Provider；DeepSeek 使用原生 Adapter，OpenAI 与 Gemini 使用固定官方 HTTPS endpoint 的 OpenAI-compatible Adapter。服务端 allowlist 当前包含 `deepseek-flash`、`deepseek-v4-pro`、`gpt-5.4-mini`、`gemini-3.8-flash`。模型选择保存后立即作用于后续新请求，正在执行的请求不受影响。
- 模型选择由 schema v15 持久化，启动时恢复；变更记录操作者、旧/新模型和时间。未知模型 ID 在服务端拒绝，Satellite 不能覆盖 Core 路由。
- 当加密凭据库中存在可解密的当前 Provider Key 时，Core 启动时恢复该凭据；管理员保存当前 Provider 的新 Key 后立即切换后续请求。凭据按 Provider 独立加密保存；保存/删除本身不会触发模型调用。
- DeepSeek 余额通过管理员主动刷新官方 `/user/balance` 查询，展示总额、赠金与充值余额；此接口不提供周期消费账单。
- 费用中心按调用账本和当前核验价格估算 CNY 区间，缓存/高峰时段不确定时扩大区间；估算不是供应商账单。
- CNY 日/月预算支持 50%/80%/100% 页面预警和显式启用的硬预算。硬预算在模型请求发出前检查已记录费用上限；不能预知单次请求 Token 数，单次请求仍可能跨过限额。管理员可手动查询 DeepSeek 官方余额（总额、赠金、充值余额）；Core 根据调用账本与核验的官方价格估算费用区间，并提供每日曲线。DeepSeek 当前官方接口不提供周期账单，因此页面不会把估算冒充实际扣费。schema v16 提供 CNY 日/月预算、软提醒和显式硬预算拦截；硬预算在未知/未定价/未完成调用或统计截断时 fail-closed。
- schema v15 新增模型选择设置与无秘密审计表；schema v16 新增 CNY 预算设置与无秘密审计表；schema v17 扩展 provider/model allowlist 约束并保留原有选择与审计。均为增量迁移，不读取或迁移既有凭据，不发起模型调用。生产迁移必须单独授权。

## Identity 当前实现状态

- 已实现结构化身份文档与运行时校验。
- 已实现身份版本、审计事件和当前身份指针的 SQLite 持久化。
- 生产当前生效人格为 Identity V3（`active`），其内容哈希必须匹配冻结基线 `07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`；V1 保留为 `review`，V2 为 `draft`。版本内容不可原位修改。
- 已实现内部草稿创建、提交审阅、激活、历史归档、回退草稿和确定性上下文投影。
- 所有身份变更领域服务都必须显式传递操作者 actor；拒绝空白或超长标识，不再隐式使用 `user` 默认值。
- 身份版本内容由数据库触发器保护；激活前再次校验文档和 SHA-256 内容哈希。
- 激活操作在一个 SQLite 事务内更新旧版本、新版本、当前指针和审计事件。
- 已提供仅供 LAN Core 管理员会话使用的 Identity 管理 API 与图形化版本管理；普通设备 Token 无法调用这些接口。
- Identity 不调用模型、不访问网络、不读取或写入 Memory，也不管理工具权限。

自动化测试和 Docker 持久化冒烟测试由 Core CI 执行。CI 通过不等于 Unraid 真实部署验收；发布新镜像后仍需在 Unraid 上验证迁移、健康检查和重启持久化。

## Identity 管理 CLI

只读审阅命令通过 SQLite `readonly` + `query_only` 打开数据库：

```bash
docker exec guifen-core node dist/src/admin.js identity list
docker exec guifen-core node dist/src/admin.js identity show 1
docker exec guifen-core node dist/src/admin.js identity diff 1 2
```

提交审阅、激活和创建回退草稿均要求完整 SHA-256，并在交互式终端输入精确确认短语：

```bash
docker exec -it guifen-core node dist/src/admin.js identity submit 1 --confirm-hash <sha256>
docker exec -it guifen-core node dist/src/admin.js identity activate 1 --confirm-hash <sha256>
docker exec -it guifen-core node dist/src/admin.js identity rollback-draft 2 --confirm-hash <sha256>
```

- `submit` 只允许 `draft` → `review`，不会激活。
- `activate` 只允许 `review` 版本；先显示完整人格和哈希，再要求输入 `ACTIVATE vN`。确认后通过 Identity Service 原子更新版本、当前指针和审计事件，并再次核验结果。
- `rollback-draft` 从 `archived` 历史版本创建新草稿，不改变当前人格。
- 所有写命令要求 TTY；非交互环境拒绝执行。actor 固定记录为 `host-admin`。
- 管理命令仅在 Unraid Docker 管理边界内执行，不新增 HTTP 路由，不经过 Caddy。

详细设计见：`docs/core-identity-admin.md`。

## 研究工具与模型无关事实契约

- Core 统一管理研究工具能力和执行事实；模型不得否认工具结果中已经存在的字段。
- 网页读取明确区分最初请求地址、逐跳重定向、最终响应地址与正文来源证据。
- 对明确要求审计网页来源链且禁止搜索的请求，Core 从工具执行账本生成确定性回答，不依赖模型重新解释来源字段，也不产生供应商模型调用。
- DeepSeek 与 OpenAI-compatible 模型适配器共享工具消息序列化器；模型请求审计的完整性匹配只证明工具结果进入请求体，不代表模型语义理解正确。
- 设计与验收标准见 [`docs/independent-web-research.md`](docs/independent-web-research.md)。

## 依赖可复现性

`package-lock.json` 是依赖树的唯一锁定依据。CI 在首次构建时生成锁文件，并将其提交到当前 Core 分支；之后本地安装和 Docker 构建统一使用 `npm ci`，避免同一份代码解析出不同的间接依赖版本。

## 本地检查

需要 Node.js 22，并且仓库已包含 `package-lock.json`：

```bash
npm ci
npm run check
npm start
```

## GitHub Release 与 GHCR 镜像发布

工作流位于 `.github/workflows/core-publish.yml`。创建新的 `core-v*` Tag 后，GitHub Actions 会先执行依赖安全审计、TypeScript 构建和自动化测试；全部通过后，才构建并推送 Linux amd64 镜像。

镜像仓库：

```
ghcr.io/banmuxing/guifen-core
```

每个新 Core Tag 会发布两个镜像标签：

- 与 Release Tag 同名，例如 `core-v1.0.1`。
- 对应源代码提交的完整 SHA 标签，例如 `sha-<完整提交SHA>`，用于精确回滚。

不要覆盖或移动已发布的 Tag。工作流只响应加入该工作流之后新创建的 `core-v*` Tag；早于工作流存在的历史 Tag 不会自动补发镜像。

首次发布后，请在 GitHub Packages 中检查 `guifen-core` 包的可见性。若希望 Unraid 无需登录即可拉取，将包设置为 Public；不要把访问令牌写进 Compose 文件。


## Model 阶段当前实现状态（2026-12-15）

- 已实现供应商无关的 Model 类型、Provider 接口、请求校验和标准错误类型。
- 已实现 DeepSeek Chat Completions 非流式与 SSE 流式 Adapter；模型 ID 来自服务端配置，不使用请求中的模型名覆盖。
- 已实现 HTTP 状态分类、网络错误脱敏、JSON/SSE 结构校验、响应体大小限制、超时、调用方取消和响应流释放。
- 已实现 input/output/total/cache hit/cache miss/reasoning Token 的可空归一化；缺失字段为 `null`，不伪装为 0。
- 已实现启动环境配置读取与校验，并在 Fastify 组合根装配 Provider 和 ModelService。
- 已实现 `ModelService`：为调用方提供供应商无关的 generate/stream 入口；模型选择、输出 Token 上限、超时、思考模式和温度由服务端策略统一控制；调用方不能传入自定义 URL、Key 或扩大 Token 预算。
- 缺少 API Key 不影响健康检查和服务启动；构造 Provider 与 ModelService 不会产生网络请求。
- 可选服务端环境变量：`DEEPSEEK_API_KEY`、`DEEPSEEK_API_KEY_FILE`、`DEEPSEEK_BASE_URL`、`DEEPSEEK_MODEL`、`MODEL_DEFAULT_TIMEOUT_MS`、`MODEL_DEFAULT_MAX_OUTPUT_TOKENS`、`MODEL_DEFAULT_THINKING`、`MODEL_DEFAULT_TEMPERATURE`。推荐使用只读挂载的 Key 文件，而不是直接设置环境变量。Key 文件需为绝对路径、普通文件、1–4096 字节；同时设置两种 Key 来源会被拒绝。
- CI 全部 78 项测试通过，依赖审计 0 已知漏洞，Docker 构建和容器持久化冒烟测试通过。用户已在 Unraid 完成一次真实 DeepSeek 最小请求验收：deepseek-flash 成功返回，输入 25、输出 10、总计 35 Tokens；后续自动化仍只使用 mock，不会在 CI 产生真实费用。
- 新增仅限宿主机 TTY 的 `model probe` 管理命令：固定单条短文本、64 输出 Token、关闭 thinking、无自动重试；需要 `--confirm-live-request` 参数和二次输入 `SEND ONE TEST REQUEST`。不会通过 HTTP 暴露，也不会发送人格、历史或私人记忆。该命令只有在管理员明确执行并确认后才会发起真实 API 请求。
- **后续工作：** Memory、完整 Context Manager、用户认证、聊天 HTTP API、SSE/流式响应和 Satellite 接入。真实供应商请求仅由管理员明确确认的 probe 命令发起；D3 自动化全用 Mock。

Model 设计边界见 `docs/core-model-design.md`。真实模型验收需用户先部署包含 probe 命令的镜像并在 Unraid 容器环境配置 `DEEPSEEK_API_KEY_FILE`（推荐）或 `DEEPSEEK_API_KEY`；不得把 Key 发到聊天或提交到仓库。

### DeepSeek Key 文件注入示例（推荐）

在 Unraid 主机创建只允许管理员读取的 Key 文件，例如：

```bash
mkdir -p /mnt/cache/appdata/guifen-core/secrets
read -rsp "DeepSeek API Key: " DEEPSEEK_KEY
echo
printf '%s' "$DEEPSEEK_KEY" > /mnt/cache/appdata/guifen-core/secrets/deepseek_api_key
unset DEEPSEEK_KEY
chown 99:100 /mnt/cache/appdata/guifen-core/secrets/deepseek_api_key
chmod 0400 /mnt/cache/appdata/guifen-core/secrets/deepseek_api_key
```

Compose 服务增加以下环境变量和只读文件挂载（不要把 Key 本身写入 YAML）：

```yaml
environment:
  DEEPSEEK_API_KEY_FILE: /run/secrets/deepseek_api_key
volumes:
  - /mnt/cache/appdata/guifen-core/secrets/deepseek_api_key:/run/secrets/deepseek_api_key:ro
```

不要把这个文件映射到 Web 根目录或任何对外共享目录。完成验收后可保留文件供后续模型调用；撤销 Key 时应先在 DeepSeek 控制台吊销，再删除本地文件。


## Dialogue 阶段启动（2026-12-15）

Model 已通过一次用户明确确认的真实 DeepSeek 最小请求验收。返回实际模型 `deepseek-flash`，响应成功，usage 为输入 25、输出 10、总计 35 Tokens；本次缓存命中 0、未命中 25。该结果只证明真实连接和 usage 解析成功，不代表已完成缓存优化验证。

Dialogue D1/D2、Cognition D3、设备认证与受保护的 Dialogue HTTP API 已接入生产 Satellite。2026-12-17 用户明确授权完成三轮真实文字对话，三次模型调用均完成，刷新后历史恢复正常。Core 正常重启后再次通过只读验收。下文 D1/D2/D3 的早期阶段描述保留作历史技术记录，不代表当前集成状态。

## Dialogue D1：领域存储（CI 与 Docker smoke 已通过，等待 Unraid 真实数据库升级验收）

- 数据库迁移 v2 新增 principals、conversations、dialogue_turns、dialogue_messages；保留 Identity migration v1，采用追加式迁移。
- Repository 提供内部主体创建、会话创建/列表/归档、消息读取、用户轮次接收、助手结果完成及失败/未知状态标记。
- 所有会话读取和写入均同时按 principal ID 与 conversation ID 约束；当前 principal 只是内部主体标识，不是已完成的认证机制。
- requestId 在 principal 范围内唯一；相同请求指纹返回原轮次，不同内容或会话复用同一 requestId 返回冲突。
- 消息序号由 SQLite immediate transaction 分配；历史分页按最近消息倒序取页，再按升序返回给上下文消费者。
- 单条消息限制 32,000 字符；暂不支持 system 消息、音频、HTTP 聊天接口或自动模型重试。
- 模型结果未知时可标记 indeterminate；相同 requestId 重试只返回既有状态，不会自动再次调用模型。

D1 自动化覆盖：主体/会话隔离、requestId 幂等与冲突、消息顺序、最近历史分页、重启持久化、indeterminate 保护、归档/输入限制、失败状态和迁移兼容性。D1 基线提交 0dae9e17bfcefd2e7bba1bcee4699222d4c80559 的 CI 94/94 通过。Unraid 真实数据库升级验收仍待用户执行。

## Dialogue D2：应用服务层（代码与 CI 已通过，等待 Unraid 真实数据库升级验收）

- 新增 `DialogueService`，作为上层业务使用的应用边界；统一提供会话创建/列表/读取/归档、用户消息接收、轮次状态更新、助手消息完成和历史读取。
- Service 所有操作都显式要求 principal ID；底层 Repository 继续负责 SQL 级 principal + conversation 归属约束。
- 相同 requestId + 相同内容只返回已有轮次及原用户消息，不创建第二条消息；不同内容或不同会话复用 requestId 仍返回冲突。
- 重复投递不会在 Service 层自动重新进入 processing，也不会调用模型。processing / indeterminate 的安全恢复属于后续 Continuity 策略。
- D2 不调用 ModelService，不组装人格或历史 Prompt，不开放 HTTP 路由，不创建默认 principal；这些分别留给 Cognition / Context / Authentication / API 阶段。
- 新增 Service 测试覆盖主体隔离、重复投递、indeterminate 不重试、完成轮次、历史顺序、标题/主体校验和归档保留。
- D2 当前提交 b975b0d0e4456831d184bf463a384a8df59cf9d1 的 CI 100/100 通过，npm audit 0 已知漏洞，Docker 构建、启动与持久化 smoke 通过；GHCR 镜像已推送：ghcr.io/banmuxing/guifen-core:sha-b975b0d0e4456831d184bf463a384a8df59cf9d1，Digest sha256:6fd518d3ee657ba92c932383ca4602923a85add3bdeb7829ef069f36ef284ff7。

## Cognition D3：内部单轮对话编排（代码与 CI 已通过，等待 D1–D3 Unraid 数据库升级验收）

- 新增数据库迁移 v3 与 `model_invocations` 调用账本，记录 principal/conversation/turn/requestId、调用状态、provider/model/response ID、input/output/total/cache hit/cache miss/reasoning tokens、耗时、错误分类、身份版本与投影哈希。
- 新增 `CognitionRepository`：同一事务内 claim turn + 创建 pending invocation；模型网络调用不持有 SQLite 写事务；成功时在一个事务内写入助手消息、usage 和 completed 状态。
- 新增 `CognitionService`：必须存在 active Identity 才接收新消息；只使用已激活人格投影，未确认价值原则不会进入 system context；模型、Key、输出 Token 上限、timeout 和 thinking 仍由服务端配置控制。
- 上下文暂定最近 20 条消息、历史内容总计最多 16,000 字符；超预算从最旧历史整条移除，当前消息不会被裁剪，若当前消息本身超限则在调用模型前标记 failed。
- 同一 requestId 重放返回原状态/原回复和 usage，不重复调用模型；并发重复请求最多 claim 一次。相同会话的较新轮次不能越过较早的 accepted/processing 轮次，避免上下文顺序倒置。
- timeout、cancelled、provider_unavailable、response_invalid、unknown 默认标记 indeterminate；配置/认证/明确限流/明确拒绝标记 failed。indeterminate 重放不会自动重试。
- Core 启动时将遗留 pending invocation 转为 indeterminate，不会在重启后盲目重新发送。
- 已修正归档会话的幂等重放：旧 requestId 可读取原轮次；归档会话仍拒绝新 requestId。
- Fastify 组合根仅装配内部 CognitionService，不新增聊天 HTTP 路由，不接入 Nestor、Satellite、ASR、TTS、Memory、工具/MCP，也不进行真实模型调用。
- 自动化覆盖无 active identity、成功完成与 usage、重放、并发重复、会话轮次顺序、超大上下文、超大模型响应、timeout/indeterminate、重启恢复、principal 隔离和原子事务回滚。
- D3 代码提交 `162e9ed7c040af40c11947670c5f680fb91fe5ad`：CI 115/115 通过，npm audit 0 已知漏洞，Docker 构建与容器持久化 smoke 通过。随后在文档同步提交 `82b873a983e744fef392a0ea80fe9aea2aa3351c` 上重新构建并发布镜像：`ghcr.io/banmuxing/guifen-core:sha-82b873a983e744fef392a0ea80fe9aea2aa3351c`；Digest：`sha256:f7b84de2fb0ff92a270c4b5f0f86e368c7132b49d6fdd490ceb2ed8885f9854a`。该镜像包含相同 D3 代码，后续仅有文档修订。
- D1/D2/D3 迁移尚未由用户在 Unraid 完成真实数据库升级验收；当前不要求更新生产容器。人格 v1 仍为 review，未激活。

下一步：最终复审 D3 代码和镜像后，等待用户安排 D1–D3 的一次性数据库备份与 Unraid 升级验收；之后再继续 Memory / Context Manager 设计。


## LAN 管理中心（设备管理第一阶段）

Core 提供独立管理入口：`http://<Unraid-LAN-IP>:8788/admin`。在当前家庭网络中对应 `http://192.168.0.2:8788/admin`；从允许的局域网打开 Core 根地址 `http://192.168.0.2:8788/` 也会自动跳转到管理中心。

- 管理页面与管理 API 默认只接受 `192.168.0.0/24`（当前 Unraid LAN）、`10.100.0.0/24`（家庭 WireGuard 隧道）和 loopback；Docker bridge 网段默认不在允许列表。可通过 `CORE_ADMIN_ALLOWED_CIDRS` 配置逗号分隔的 IPv4 CIDR。不信任 `X-Forwarded-For`，Core 的 `trustProxy` 保持关闭。
- 首次从局域网打开时设置管理员密码（至少 12 位）；密码使用 Node scrypt 哈希保存于 Core SQLite，不保存明文。
- 登录会话使用随机 HttpOnly、SameSite=Strict Cookie；会话只保存在 Core 进程内，Core 重启后失效。
- 管理写请求要求同源 Origin；登录失败按来源 IP 限速。
- 管理中心支持健康状态、Principal 创建/列表、设备列表、一次性配对码、权限选择、设备撤销和最近 100 条设备审计事件。
- 配对码仅生成时返回一次，数据库只保存 SHA-256 哈希；默认只有 dialogue:read/dialogue:write。Memory scopes 必须单独勾选，memory:write 必须同时勾选 memory:read。
- `GET /core/v1/connectivity` 提供不含敏感信息的同源连通性探测，供 Satellite 在认证请求网络失败时自动区分 Core/代理不可达与认证接口异常。
- 此管理界面不提供人格激活、记忆写入、模型调用或工具执行入口，不改变 Identity/Memory 当前状态。

内网范围限制是第一阶段的网络边界，不代表可以将 8788 端口转发到公网。公网管理、远程管理员身份与恢复流程暂不纳入本阶段。详细设计与验收清单见 `docs/core-lan-admin-center.md`。

Pending dialogue recovery uses snapshot-based FIFO keyset pagination. See [the pending-turn pagination contract](../docs/pending-turn-fifo-pagination-2026-12-16.md).

## Core 成长管理中心（schema v12）

管理入口：`/admin`。在 LAN 访问并完成管理员登录后，可使用人格管理、记忆管理、成长数据、统一时间线、成长事件和设备授权页面。

- Identity 版本创建后不可变；审核/激活/回滚必须核对存储的 SHA-256 并输入确认语句。V3 冻结文档位于仓库 `docs/identity-v3-approved.json`，Core 返回的内容哈希为 `07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`；截至 2026-12-17，生产 V3 已由用户明确授权激活并通过只读核验。
- Memory 详情同屏呈现来源、所有版本、记忆事件与删除账本记录。账本校验失败时详情 API 失败关闭；删除正文不会从账本重建。
- Analytics 仅汇总实际记录；不计算人格分或成长分。
- Timeline 汇总身份、记忆、设备、对话、模型调用、成长事件和删除账本。
- 成长事件记录桂芬儿自身经历、兴趣、偏好和观点变化。事件创建后默认 `unverified`；Core 数据库中可核验的消息/模型调用/设备事件通过 Principal 归属检查后标记 `system_verified`；外部或人工证据需要用户明确确认，标记 `user_confirmed`，不声称 Core 独立验证外部内容。
- Memory 来源区分 `agent_experience`、`agent_preference`、`agent_viewpoint`，分别要求匹配对应成长事件类型和核实状态。
- 设备权限新增独立 `memory:delete`；写入和删除权限均要求同时包含 `memory:read`。已有设备不会自动获得新权限。

截至 2026-12-17，成长管理中心已部署到 Unraid 生产 Core，管理中心及 Identity、Memory、Analytics、Timeline、成长事件页面已在真实浏览器确认可访问；生产 schema_migrations 已记录 v1–v12，v12 于 2026-12-17T03:47:00.663Z 应用。生产 Core 镜像基线为 `ghcr.io/banmuxing/guifen-core:sha-932b57974067f8c2358f2aa37f9d8e123045d5bf`。该状态不代表已创建真实 Memory 或成长事件；当前 Memory/Growth 数据仍为空。任何后续 schema 迁移仍须先在副本演练，并单独备份 SQLite 与独立删除账本、取得生产迁移授权。


## 2026-12-17：Growth audit Principal 归属约束（schema v13，开发中）

- v12 的 `growth_event_audits` 分别引用成长事件 ID 与 Principal ID，但数据库没有强制二者归属一致。
- v13 为 `growth_events(principal_id, id)` 建立复合唯一键，并将审计表改为复合外键，阻止跨 Principal 错配。
- 迁移前检查历史审计记录；若发现错配则事务失败并保持 v12 原状，不自动修复或重新归属。
- 新增自动化测试覆盖合法审计记录保留、跨 Principal 插入拒绝、历史错配 fail-closed。
- **此项仅在开发分支；生产仍为 schema v12。尚未发布镜像、部署或执行生产迁移。**
- 部署前仍需在数据库副本演练，并按迁移政策备份生产 SQLite 与独立 Memory deletion ledger，另行取得生产迁移授权。

详细记录见 [Growth audit Principal scope v13](../docs/core-growth-audit-scope-v13.md)。


## Model 中心安全基础（2026-12-17）

- Schema v14 已增加 Provider 元数据、加密凭据存储和不含秘密的凭据审计表。
- 凭据仓库仅允许当前已实现的 DeepSeek Adapter；Key 使用 AES-256-GCM 加密，数据库不保存明文。
- Core 可通过只读挂载文件 CORE_CREDENTIAL_MASTER_KEY_FILE 加载 32-byte master key；未配置时不装配凭据仓库，现有 Core 启动与 DeepSeek 环境配置保持兼容。
- 当前只实现仓库与加密存储基础；尚未开放管理 API/UI，未执行真实 Key 写入、模型配置切换或生产部署。
- 详细设计见 docs/core-model-center-security.md。


### Model 中心凭据管理 API（代码已实现，尚未部署）

- GET /admin/api/model/providers：返回已注册 Provider 的配置状态和 master-key 可用状态，不返回密文或密钥。
- PUT /admin/api/model/providers/:providerId/credential：管理员提交新 Key，Core 服务端加密保存；只回传非秘密状态。
- DELETE /admin/api/model/providers/:providerId/credential：必须提交精确确认短语；删除密文并保留无秘密审计元数据。
- 路由复用现有 LAN-only、管理员 Cookie、同源 Origin 检查和 no-store 防护；没有 master key 时拒绝写入。
- 当前仅支持已实现的 DeepSeek Adapter。尚无模型中心 UI、连通性测试、Provider 切换或生产部署。


### Model 中心 UI（代码已实现，尚未部署）

- Core 管理中心新增“模型中心”一级入口，当前展示已注册的 DeepSeek Provider。
- 支持输入、加密保存和明确确认删除 API Key；保存后清空输入框，不读取或回显密钥。
- 显示主密钥可用状态、凭据是否已保存/可访问及创建/更新时间。
- 未配置 master key 时禁用保存，不做明文降级；删除已存凭据仍可用。
- 本页面不触发模型请求、不做连通性探测，也不提供 Provider 切换。生产部署和真实浏览器验收仍待进行。


### Model 中心真实 Token 用量统计（PR #124，代码与 CI 已通过）

- 新增只读接口 `GET /admin/api/model/usage`，复用 `model_invocations`，不新增统计副本或数据库迁移。
- 仅允许现有 LAN 管理入口与管理员会话访问；支持 UTC 日期（结束日期包含当天）、Principal、Provider、模型和调用状态筛选。
- 汇总调用状态、输入/输出/供应商总 Token、缓存命中/未命中输入 Token、推理 Token 与耗时；提供按日期及 Provider/模型分组。
- 所有聚合保留 SQL NULL：返回已知合计、已知记录数和未知记录数。未知值不补零；输入 Token 总量与缓存命中/未命中细分不会重复相加。
- API 不返回 Prompt、回复正文、request ID、Provider response ID、密钥或供应商响应内容。
- Core 管理中心模型页新增用量概览、UTC 日期筛选、状态筛选、日趋势和 Provider/模型分布；旧 Analytics 模型 Token 摘要也已改为 NULL 安全，并显示已知/未知记录数。
- 自动化覆盖未登录拒绝、已知/未知 Token 语义、日期边界、状态校验及隐私边界。
- PR #124 Core Service CI run `50045541668`：依赖审计、构建与测试、Docker 构建、容器启动和持久化 Smoke Test 全部成功。
- PR #124 的用量统计能力已合并；模型中心后续由 PR #130 增量加入 schema v15/v16 的模型选择、余额查询、费用估算与预算保护。生产 Core 仍未应用 schema v14-v16，也没有配置生产 master key、录入真实 Key 或执行真实模型调用。

后续：在隔离 harness 中完成浏览器验收；再规划历史价格版本、余额快照、多供应商适配和真实账单来源。生产迁移、生产 Key 配置、真实余额查询与生产容器更新仍需单独授权。


## 外部信息与受限工具（截至 2026-12-19）

- 外部工具注册表仅允许 public_read / untrusted_public_data；参数由程序校验，执行有调用次数、超时、取消和输出大小上限。
- Cognition 工具循环最多 3 轮；每轮最多 4 次工具执行。天气由 Core 确定性路由，在地点明确时调用 Open-Meteo；无地点或歧义时先询问。
- 独立搜索采用 provider-neutral WebSearchProvider 和 SearXNG Adapter。搜索端点来自管理员固定的 CORE_SEARXNG_BASE_URL，模型不能控制主机、端口或路径。
- 通用网页读取只允许 HTTPS 公网 HTML、XHTML 和纯文本；DNS 全量地址检查、连接 IP pinning、TLS 主机名验证、重定向逐跳复核、响应体/时间上限均由 Core 执行。阅读器不执行 JavaScript，不读取 PDF、图片、下载文件或登录后私有内容。
- GitHub Releases、Tags 和 Commit 走 GitHub 官方 API 专用读取器；正式稳定 Release、Pre-release、Git Tag、Git Commit 不混为一谈。空 Releases 集合必须由官方 API 空数组证据支持。
- PR #176 已合并：支持受限的 GitHub Releases API URL，统一同一轮等价 Releases URL 的读取缓存；Pre-release-only 不再冒充稳定 Release；显式请求某个 tag 时不会错误标为 latest release。
- PR #176 同时修复 Memory API 数字 limit 校验，并收紧 IPv6 2001::/23 特殊用途地址拦截。
- DeepSeek 原生联网保留供应商来源元数据和引用位置；来源追踪不是事实核验，供应商网页正文签名不提供给 Core 可审计明文。
- 研究执行记录由 Core 根据实际工具结果生成；搜索摘要是发现线索，页面读取成功也不自动证明答案的每项事实均受页面支持。
- OpenAI/Gemini 支持客户端函数工具协议，但没有与 DeepSeek 相同的原生联网搜索适配。
- 当前没有 MCP 执行、Shell/代码执行、软件安装、私有账户访问或智能家居写操作。外部内容始终是不可信资料，不能扩大权限或触发执行。

详细网络边界见 docs/independent-web-research.md，来源追踪与核验限制见 ../docs/core-web-research-quality.md。本轮完整审查记录见 docs/core-system-audit-2026-12-19.md。

### 当前已知运维边界

- openDatabase() 在服务启动时执行所有尚未应用的有序 migration；这意味着部署包含新 migration 的镜像本身会触发 schema 变更。生产部署前必须备份 SQLite 数据库和独立 JSONL Memory deletion ledger，并先审查迁移差异、在副本演练。当前实现没有独立的“启动但禁止迁移”开关。
- Core 管理中心当前可通过可信 LAN HTTP 访问；在 HTTP 下管理员密码和会话 Cookie 不具备传输加密。LAN CIDR 白名单不是 TLS 替代品。不要将管理端口暴露到公网或不可信网络；内网 HTTPS 应单独规划。
- SQLite 数据库本身没有透明静态加密层；Provider API Key 使用 AES-256-GCM 单独加密，不代表对话、记忆、Identity 和其他数据库记录也已加密。必须保护 appdata 目录、备份文件和备份传输。
- SearXNG 内部服务端点由管理员配置并通过 Docker 网络访问；其服务自身 limiter 当前配置为关闭，不能把 Core 的工具调用上限误称为 SearXNG 上游限流。
- CI 和 Docker smoke tests 不等于 Unraid 生产功能验收；镜像发布也不等于部署。

## 2026-12-19：GitHub API 请求证据追踪

GitHub 专用 Releases reader 除格式化的 Release 结果外，还返回本轮内部 API 请求记录：安全 URL、HTTP 状态码、Content-Type、JSON 结果类型、数组条目数，以及允许列表中的错误码。空数组会明确记录为 `empty_array`、`itemCount: 0`、`responsePreview: "[]"`。读取执行附录会展示内部 API URL 与 HTTP 状态，避免只显示浏览器 Releases 页面“读取成功”而隐藏底层 API 请求情况。

注意：`/releases/latest` 的 404 是“没有可用的 latest stable release”信号；只有后续 Releases 集合 API 返回 HTTP 200 且 JSON 空数组，才可报告集合为空。API 失败、无效 Content-Type 或无效 JSON 均不得转换为空列表。该追踪是请求/结构证据，不是对 Release notes 语义的事实核验。


## 2026-12-20：精确 GitHub API URL 证据

- Core 的 GitHub Releases 工具支持精确的官方 API collection URL，并只允许白名单分页参数 `per_page/page`。
- 用户提供的 API URL 不会再被当作普通 HTML 页面读取，也不会被静默替换为 latest、默认分页或其他 API 端点。
- 结果和审计记录保留精确请求范围；未知 query 参数不进入审计 URL。
- 详见 [独立联网研究边界](docs/independent-web-research.md)。


---

## 2026-12-22：迁移预检与阶段1可靠性加固

Core 当前登记数据库迁移为 v1–v22。正式升级前可在新镜像中对既有数据库执行：

```bash
node dist/src/admin.js migration plan
node dist/src/admin.js migration apply
```

`migration plan` 为只读检查，会核验 SQLite 完整性、外键、迁移版本连续性、已应用迁移名称，并列出待执行版本。`migration apply` 只打开已存在数据库，必须在交互式 TTY 中输入精确确认短语；每条迁移及其版本账本记录在同一事务内提交，结束后再次检查数据库完整性和外键。

当前 Core 服务启动时仍保留既有自动迁移兼容行为；以上命令用于升级前显式预检和执行，不改变现有容器启动约定。生产升级仍应先完成独立备份与回滚准备，不能把 CI 或镜像发布视为生产迁移验收。

Memory 删除账本现在会将已提交账本前缀重建出的 tombstone 与 SQLite 逐条核对；发现缺失、额外或字段不一致时 fail-closed。Research 审计、Outbox 容量与网络边界的阶段1完整记录见 [阶段1可靠性加固验收](../docs/stage1-reliability-hardening-2026-12-22.md)。
 

## 阶段2：Identity 身份与人格系统加固（2026-12-22）

详见 [阶段2完整记录](../docs/stage2-identity-hardening-2026-12-22.md)。

Identity 版本读取现在逐次核验 schema 与 SHA-256；运行时投影包含身份定位字段并标记 projection v2；稳定价值观 key 不允许重复；跨模型供应商测试确保同一 Core Identity 投影保持一致。V3 冻结基线保持不变；生产激活/回退仍是独立治理操作，本阶段不执行。


阶段2 PR [#229](https://github.com/banmuxing/guifen-web-satellite/pull/229) 已合并，提交 `30d7efca380821847ad60bf1b7e10aee1fcf0e64`。PR CI 与合并后 Core CI（run [50976861586](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50976861586)、[50977043900](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50977043900)）均通过；镜像发布 run [50977043936](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50977043936) 成功。镜像：`ghcr.io/banmuxing/guifen-core:sha-30d7efca380821847ad60bf1b7e10aee1fcf0e64`；Digest：`sha256:e7dce473984bb4296d4c4b9f63bcd5cb8992456cd05976af21a23f06390c7c35`。此镜像尚不能据此视为已部署到 Unraid。


## 阶段3：Model 模型适配系统（2026-12-22）

阶段3复审记录：[Model 阶段3完整验收](../docs/stage3-model-adapter-acceptance-2026-12-22.md)。

原始阶段3基础目标已由现有实现满足：Provider-neutral 契约、DeepSeek 原生 Adapter、OpenAI/Gemini 兼容 Adapter、统一流式/非流式 ModelService、超时/取消/错误分类、服务端模型策略、加密凭据、调用审计与 Mock 测试均已具备。最新基线 CI（run 50977274313）及 Core 镜像发布（run 50977274337）成功。

**范围说明：** 阶段3基础适配完成不代表完整 Model Center 路线全部结束。Anthropic 原生 Adapter、OpenAI/Gemini 价格核验、历史余额快照、按任务路由和完整隔离浏览器验收仍作为后续扩展项；生产真实 Provider 调用、生产凭据与部署继续遵守单独授权。


## 阶段4：Dialogue 对话连续性系统（2026-12-22）

阶段4基础验收记录：[Dialogue 对话连续性完整验收](../docs/stage4-dialogue-acceptance-2026-12-22.md)。

- SQLite 是会话、turn 与消息历史的唯一权威；按 Principal 隔离，消息序号由事务分配。
- requestId + 内容指纹实现幂等；冲突复用拒绝；状态区分 accepted/processing/completed/failed/indeterminate。
- Cognition 按 Principal/Conversation 串行组装历史；SQLite invocation claim 防止重复执行并保护顺序。
- 上下文窗口有界，历史原文保留；断线后可按 requestId 查询结果，重启时 pending 调用转 indeterminate，不自动重放。
- Delivery disposition 与执行状态分离；HTTP API 使用配对设备认证、scope、Origin 检查和写入限流。
- 自动化覆盖 FIFO、并发、断线、重放、重启恢复与主体隔离。

**边界：** 历史摘要、跨进程分布式调度、事件续传、生产故障注入及完整数据治理仍未纳入阶段4完成声明。代码/CI状态不等于生产故障演练。


## 阶段5：Memory 三层长期记忆系统（2026-12-22）

阶段5复审记录：[Memory 阶段5完整验收](../docs/stage5-memory-acceptance-2026-12-22.md)。

现有实现已覆盖记忆提案/明确记住/确认/纠正/撤回、Principal 与来源归属校验、FTS5 确定性检索、Cognition 有界只读注入、物理删除、独立删除抑制账本及 SQLite tombstone 逐条核验。Dialogue 原始记录、Memory 长期语义记录、Cognition 工作上下文构成三层职责边界，不复制成三份竞争性权威存储。

本阶段软件复审完成不等于生产数据库已应用全部 Memory migrations，也不等于生产设备已获得 Memory scopes 或完成真实 CRUD/恢复验收。不得以镜像发布代替生产迁移证据；不得自动扩大设备权限。sensitive 当前拒绝保存，secret 永不保存。


## 阶段6：Cognition 认知编排系统（2026-12-22）

阶段6完整复审记录：[Cognition 阶段6验收](../docs/stage6-cognition-acceptance-2026-12-22.md)。

CognitionService 负责将 active Identity、Dialogue turn、受授权 Memory 只读检索、有限历史上下文、ModelService、受限工具循环、Token usage 聚合和调用审计编排为单轮认知流程。Invocation 持久化身份版本/哈希、投影版本/哈希、记忆引用/策略版本、Provider/model、usage、耗时与执行状态。相同 requestId 不重复调用；不确定结果不自动重试；重启时遗留 pending 转为 indeterminate。

**记忆治理：** 模型输出不会自动成为已确认长期记忆。明确记住、确认、纠正、撤回和删除继续通过 MemoryService 的授权路径完成。sensitive 当前拒绝保存，secret 永不保存。

**边界：** 历史上下文使用消息数/字符数限制，不是精确 tokenizer 预算；尚无持久化摘要流水线、跨进程分布式调度及端到端可恢复流式交付。生产迁移、设备权限和真实故障演练必须独立验收。


---

## 阶段7：Continuity 连续性与恢复（2026-12-22）

阶段7复审记录：[Continuity 阶段7完整验收](../docs/stage7-continuity-acceptance-2026-12-22.md)。

- Core SQLite 是会话历史、消息身份、requestId、执行状态和交付处置的唯一权威存储。
- Core 重启时遗留 pending invocation 转为 indeterminate；状态查询只读，不会自动重放；相同 requestId 幂等且不能跨内容/会话复用。
- Core pending 恢复采用固定快照与不可变 rowid FIFO 分页；不完整或超容量恢复 fail-closed。
- Satellite 使用设备作用域浏览器 Outbox，网络提交前同步持久化；刷新后原 requestId 进入核对流程，不盲目重新提交。
- Satellite 支持有界退避重连、历史恢复、跨会话 requestId 关联、显式 abandon delivery；Nestor legacy transport 保持隔离。
- 自动化覆盖真实 SIGKILL 隔离测试、pending→indeterminate、幂等、FIFO、分页、Outbox 容量和损坏数据 fail-closed。

**边界：** Core 当前 capability 明确为 eventResume=false，不提供端到端可恢复 SSE；Core 仍为单实例 SQLite 部署，多实例分布式调度未实现。多终端真实并发、生产异常崩溃/断网与真实设备连续性仍需独立验收。此阶段没有生产迁移、权限变更或容器部署。

## 2026-12-22 Memory 检索与 Dialogue 标题/终端连续性改造

- 明确的长期记忆/跨对话记忆查询优先走 Core 本地 Memory，不进入联网 Research；明确禁止联网时，Research 策略必须关闭搜索。
- 长提示采用最多 8 个、每个最多 200 code point 的重叠窗口检索，单轮最多合并 5 条记忆结果；用户原始消息保持完整，不因检索窗口而截断。
- 新增 `memory_search_executions` 审计：`executed / skipped / failed`、查询 SHA-256、字符数、结果数、记忆引用和错误码；不保存原始查询正文。schema v23 通过显式迁移流程升级。
- 第一条用户消息提交时由 Core 在事务内生成最多 32 code point 的标题；手动重命名通过 Principal 认证的 `PATCH /core/v1/conversations/:conversationId/title` 持久化，并锁定自动标题。
- **代码状态：** PR [#235](https://github.com/banmuxing/guifen-web-satellite/pull/235) 与隐私/路由补充 PR [#237](https://github.com/banmuxing/guifen-web-satellite/pull/237) 均已合入 `core/main`；最终合并提交 `a187b0b57b5a417e532ee15191f29bda0fbb6dce`。
- **验收状态：** PR CI #50991849142、#50992207079 通过；Core 主分支 CI #50992037583 通过，包含构建、单元测试、Docker 镜像构建和持久化冒烟测试。
- **镜像发布：** `ghcr.io/banmuxing/guifen-core:sha-a187b0b57b5a417e532ee15191f29bda0fbb6dce` 与 `edge` 已推送；digest `sha256:e9b85ddadc2c60c675730ae1740a0587d3babf3f89240827d863421f02381ab5`。
- **生产边界：** schema v23 尚未在生产数据库执行迁移；生产 Core 容器未更新。本轮只完成 GitHub 合并、CI 与镜像发布。


## Research 证据完整性与用户交付（2026-12-22）

本轮修复针对长正文被固定上限截断、以及内部执行审计被拼接到普通聊天回复的问题。

- 公网页面正文提取上限由 40,000 提高到 96,000 字符；HTML 正文候选缓冲区同步提高到 112,000 字符。
- 单页 Research 工具结果允许最多 384,000 UTF-8 字节；工具注册表的对应输出上限同步调整。单轮工具结果预算仍独立受控，超限时继续失败关闭并明确标记，不会把占位错误伪装成完整正文。
- 用户默认答复只保留研究结论、证据质量提示、供应商来源引用和简洁的 Core 实际读取来源摘要；不再把逐轮 HTTP 请求体摘要、SHA-256、Token 用量、数据库计数或最终提交审计拼接进聊天消息。
- Research 执行记录、模型请求/HTTP 交付审计和最终 Turn/Invocation 状态仍写入 SQLite；隐藏审计明细不等于关闭审计。
- 内部审计快照不再作为额外 system 消息注入后续模型轮次，避免审计文本挤占研究上下文。
- 回归测试覆盖超过旧 40,000 字符上限的页面、完整交付，以及审计留存在数据库但不进入模型上下文或用户回复。

**验收边界：**自动化测试与 CI 通过只能证明代码行为；生产 DeepSeek 对长网页的语义理解、研究结论质量和真实 Satellite 消息交付仍需在部署后进行端到端验收。若来源正文仍超过新上限或单轮预算，Core 必须如实标记不完整，不得声称完整读取。


## Core 模型上下文预算（2026-12-26）

上下文窗口、任务输出预留与输入预算由 Core 分层控制。生产 Ollama 16K 对齐要求及 DeepSeek 8K/32K 任务预算见 [Core 模型上下文预算策略](../docs/core-model-context-budget-policy.md)。默认环境值保持兼容旧 4K 部署；生产配置必须显式与 Windows Ollama 桌面 Context Length 对齐。

## 2026-12-27：研究工具真实性 P0（已合并并发布，生产验收待进行）

本轮生产审计发现一次明确研究请求被 research-policy.ts 误分类为能力测试，导致 Cognition 没有向模型提供研究工具；该轮没有模型工具调用、没有 Core 研究执行记录、没有网页读取记录，但模型生成了声称已研究的报告。

P0 以当前 core/main 为基线修复，不引入第二套 Agent Runtime：

- 明确的“实际调用/执行/检索/读取 README、仓库、源码或官方文档”优先识别为真实研究请求；长提示中明确要求搜索时，Core 从研究问题提取最小查询并确定性执行搜索，不把是否搜索完全交给模型自愿决定。
- requirePageRead 要求至少一项成功的实际页面正文读取；点名 README 时，requireReadme 进一步要求成功读取 URL 路径指向 README 文件的页面，任意其他页面不能替代。搜索摘要不能代替 README/网页正文。
- 复用现有 Core 证据门：没有实际执行或必要页面证据时，不交付模型声称已完成的研究结论。
- 保留纯能力讨论、研究设计、历史证据审计和禁止联网场景的原有边界。

### 现有数据库结构复核

P0 不新增 schema。现有迁移已具备：

- v18 research_tool_executions：工具执行状态、顺序、输入/结果哈希、目标 URL、缓存复用、耗时、错误码和受限摘要。
- v20 model_request_audits：模型请求消息与工具结果交付统计、HTTP body 哈希、delivery_integrity_match。
- v22：工具是否提供给模型、是否进入实际 wire request、模型返回工具调用及供应商原生调用审计。
- v26：研究工具执行与任务计划步骤关联。

完整设计与借鉴依据见 [Core Agent 架构调研与升级方案](docs/core-agent-architecture-benchmark-2026-12-18.md) 和 [Core 独立联网研究模块](docs/independent-web-research.md)。

**交付状态（2026-12-27）：** PR #344 已合并到 core/main，合并 Revision 为 a996108df7399014fd616b63853fd8e081f49901。Core Service CI 全量测试、Docker 构建、持久化数据卷冒烟测试均通过；Core 镜像发布工作流成功，已发布 ghcr.io/banmuxing/guifen-core:sha-a996108df7399014fd616b63853fd8e081f49901，镜像摘要 sha256:b9a1e671e25ae50f3269913c658f664229773605c2bf77d3ea96c8fcec978f1b。生产 Unraid 尚未更新，因此仍需用户更新镜像并完成真实研究请求验收；不得把 CI/镜像发布说成生产已修复。

