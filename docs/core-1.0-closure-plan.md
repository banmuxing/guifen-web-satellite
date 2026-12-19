# Core 1.0：独立主体与日常交流闭环计划

> 状态：当前执行基准；2026-12-15 建立。
> 所属分支：`core/main`
> 目标：不新增庞大框架，不重写已有能力，把已实现的身份、对话、记忆、设备认证和 Satellite 接口真正连成可用闭环。

### 2026-12-19 当前状态补充

- Core 生产镜像已由用户更新至 ghcr.io/banmuxing/guifen-core:sha-ad1e76bf64d8d8032860977e791041424d4c0751。
- 用户提供的生产检查：容器 running / healthy、重启 0、/health/ready HTTP 200；实际镜像 ID 为 sha256:989148c7fab73e84d79ad26a857e53ce09215be9ded673652ebe65628786e574。
- 这次检查没有直接读取生产 schema_migrations、Identity、Memory 或 Growth 数据；旧章节中的生产状态均为历史快照，不应覆盖本轮实际证据。
- PR #175 GitHub Releases 空列表修复已部署；页面读取成功，但同轮额外 API URL 读取返回 HTTP 415。PR #176 已合并修复 GitHub Releases API URL 路由、同资源去重、Pre-release 分类、Memory API limit 校验和 IPv6 特殊用途地址拦截。PR #176 镜像已发布（sha-8fb03a7d4b2a1b51543892adf2b064e44cae2897，Digest sha256:9cc97698130b265dcbe2be0a0f2d5c502cfc4346cf119f9422be6592bcdd15ae）；生产容器仍为 PR #175 版本，需另行更新并验收。
- Core 1.0 的真实对话、Memory CRUD 和完整故障恢复验收仍须按既定授权与验收步骤执行；容器健康不等于这些闭环已通过。

## 1. 本阶段完成定义

Core 1.0 不是“API 已经存在”，而是用户能通过一个真实终端与桂芬儿持续交流，桂芬儿以经用户审阅并明确激活的人格运行，能按需使用经授权的长期记忆；Core 重启、终端刷新、网络中断、重复请求和模型失败均有可理解、可恢复且不重复执行的行为。

通过条件：

- [ ] 生产镜像、schema、健康状态、允许的 HTTPS Origin 和持久化数据卷已完整复核；本轮只确认管理中心可访问，精确运行镜像/schema 尚未核实。
- [ ] 当前人格草稿（项目记录为 v3）完整审阅；只有用户明确发起并完成哈希核验和二次确认后才可激活。
- [x] 至少一个真实 Web Satellite 测试设备完成配对；Core 管理中心显示设备有效且只授予 `dialogue:read`、`dialogue:write`，刷新后连接恢复。设备撤销尚未做真实设备验收。
- [ ] 真实设备通过 Core API 完成多轮文字对话；目前首次消息未被接受，正式对话尚未验收。
- [x] 代码与自动化测试覆盖 requestId 幂等、不确定结果不自动重发；真实设备端到端行为仍待验证。
- [ ] 页面刷新后 pending turn 恢复、终端重连及 Core 容器重启后的请求恢复尚未完成真实设备验收。
- [ ] Memory API/UI 真实验收：列表、搜索、显式记住、确认、纠正、撤回、删除；来源归属、principal 隔离和 deletion ledger 均验证。
- [ ] Token/模型调用/缓存用量/延迟/失败状态有记录；模型失败有明确反馈。
- [ ] Satellite 主链路切换采用可替换 BackendAdapter；保留 Nestor 回退，不双发、不静默切换。
- [ ] 先完成 Core 文字主链路验收，再接入现有语音能力；ASR/KWS/VAD/TTS/设备生命周期继续留在终端。
- [ ] 终端与模型无关、与 Core 内部实现无关；协议版本、设备能力声明、消息关联和错误恢复有契约测试。

## 2. 历史生产基线（2026-12-16；不代表当前状态）

截至 2026-12-16，本节区分历史生产基线、当前用户设备证据与尚未复核的运行数据：

- 用户已实际访问 Core 局域网管理中心，并确认设备“书房”状态为有效，授权为 `dialogue:read`、`dialogue:write`。
- 对应 Satellite 终端 ID：`guifen-web-abc6e6a8-f30c-4dac-954d-dddaed27bf0e`；用户确认测试容器运行 `ghcr.io/banmuxing/guifen-web-satellite:sha-b17fa40`，配对后刷新仍显示已连接。
- Core 当前运行镜像 Tag/Digest、schema、容器 health、数据卷和 `CORE_ALLOWED_ORIGIN` 本轮未重新读取；`sha-85fad...` 与 schema v9 是旧的 2026-12-15 基线，不可直接当作当前状态。
- Core 当前 `core/main` 审查提交为 `0a0e6a5d0bd791f380176fbbd2fffc897aa401ef`；Core CI run `49728351335` 和镜像发布 run `49728351380` 均成功。这是开发/发布证据，不等于已确认生产容器运行该镜像。
- 项目记录 Identity v3 为 `draft`、v2 为 `draft`、v1 为 `review`；没有激活版本。生产数据库当前人格版本仍应在未来只读核验，不为验收而激活。
- deletion ledger 最近已知历史核验为 `verified`，sequence=1、checkpointSequence=1、pendingReleaseIntents=0；当前值本轮未重新读取。
- Memory 尚未进行真实设备/API/UI 验收；“书房”没有 Memory scopes。当前真实条目数和来源数本轮未重新读取。
- 用户此前完成真实 DeepSeek 短请求验收并成功（35 Tokens）；本轮未发起新模型请求。

每次实际部署或设备验收后更新本节。开发分支 SHA 不代表生产镜像 SHA；不得仅因分支领先就盲目升级。

每次实际部署或设备验收后更新本节。开发分支 SHA 不代表生产镜像 SHA；不得仅因分支领先就盲目升级。

## 3. 执行顺序

### 0. 生产基线复核（部分完成，仍需精确核对）

已确认 Core 管理中心可以使用，设备列表显示“书房”有效；但当前运行镜像 Tag/Digest、health、schema、principal、Identity、deletion ledger、`CORE_ALLOWED_ORIGIN` 和数据卷仍需在未来只读核实。不得自动迁移数据库、激活人格或扩大权限。配对已完成，不重复生成配对码。

### 1. Identity v3 用户审阅

使用只读 CLI 展示 v3 版本列表、完整人格文档、内容哈希和变更摘要。用户已逐项确认自然兴趣、主动交流、观点演化、稳定核心价值、情绪表达、关系边界和独立判断等设计原则；v3 草稿已按这些原则创建并完成内容核对。下一步仍需用户明确授权提交审核；审核通过后还需用户另行明确授权激活。不得把“继续开发”解释为提交或激活授权。

### 2. 首台测试终端配对（已通过设备配对与刷新恢复）

Core 管理中心显示设备“书房”有效，权限为 `dialogue:read`、`dialogue:write`；Satellite 终端 ID 为 `guifen-web-abc6e6a8-f30c-4dac-954d-dddaed27bf0e`。用户确认配对后刷新页面仍保持连接。设备撤销、凭证失效和重启后恢复尚未做真实设备验收。不要重复配对，不要给该设备增加 Memory scopes。

### 3. Core 文字对话闭环（尚未通过真实对话验收）

Core 设备配对入口、Core HTTP adapter、统一后台会话和 App 显式后端选择已进入 Satellite 主线。文字输入与 finalized ASR 语音轮次均进入当前选择的后台。当前采用 Core REST + requestId 状态查询，不支持 event resume；代码接入不等于真实设备验收。用户首次发送“在么”时，页面显示未被后台接受。Core 源码在 Identity 未激活时会于用户消息持久化和模型调用之前拒绝，并映射为 `409 IDENTITY_NOT_ACTIVE`；Satellite Adapter 会将其标记为 `not-executed`、不可重试。该解释与代码高度吻合，但本次未保存原始 HTTP 响应/requestId，故不宣称已捕获该次运行时错误码。当前不激活 Identity、不重发消息、不启动正式对话。待用户未来单独决定是否激活后，再验收多轮、历史、requestId 重放、模型失败及 Core 重启恢复。

### 4. Memory 真实闭环

通过具备对应 Scope 的设备完成显式记住、列表、搜索、确认、纠正、撤回和删除。验证每条记忆来源必须是本人真实持久化 user message；检查 principal 隔离、敏感信息限制、删除 ledger 与重启持久化。自动候选提取不属于本切片，不允许未经确认把模型推测写成事实。

### 5. Satellite 主链路迁移

当前代码审计确认：`CoreBackendAdapter`、`CoreApiClient`、`BackendSessionController` 和 `App.vue` 已完成 Core/Nestor 显式选择；文字和 finalized ASR 语音轮次走同一所选会话。Core 声明 requestId 幂等与 statusQuery=true、eventResume=false；当前不是完整事件流协议。pending turns 启动发现、页面重载后原 requestId 重建、`accepted` 安全续接以及 `processing/indeterminate` 只查询不重发，均已进入主线并通过 CI；Core 重启/SQLite 重开已有自动化测试，但真实设备故障恢复仍待验收。

### 6. 语音与严格消息交付

复用现有 ASR/KWS/VAD/TTS、打断与设备资源管理，不把音频采集移入 Core。重新审查语音轮次/FIFO 实际代码，逐项验收连续多条指令、ASR 乱序、超时、背压、取消、断线恢复和不确定结果。legacy Nestor 的纯文本回调不具备严格 requestId 关联；严格关联必须由双方真实协议支持并通过契约测试。

### 7. 发布与验收封存

每个切片记录代码 SHA、CI、Docker Smoke Test、镜像 Tag/Digest、生产健康状态、真实设备范围、已知限制和回滚方式。CI 通过、镜像发布、生产部署和设备验收分别记录，不相互替代。

### 2026-12-16 只读审查补充

- `CoreBackendAdapter.initialize()` 在设备认证、权限检查后，如果没有 active conversation，会自动创建一个空 conversation。它不发送用户消息、不调用模型，但设备连接阶段仍产生会话记录；应在后续修正为首次用户主动发送时再创建。
- Core API 有 `getMessages()` 历史读取接口，但当前 Satellite Adapter 启动时只读取会话列表和 pending turns，没有读取历史；`App.vue` 消息数组刷新后为空。因此“刷新后仍连接”不能等同“历史恢复已完成”，需要补上历史加载、分页、去重和与 pending requests 的合并验收。
- Pending turns 恢复存在顺序/容量风险：Core `listPendingTurns()` 按 `updated_at DESC, id DESC`（新请求优先）返回；Satellite 只请求 8 条并按返回顺序恢复 FIFO，可能新请求先于旧请求且遗漏更早请求。应按原始消息序号/创建顺序恢复，并明确分页和超过本地容量时的处理，增加 2+ 条与超过 8 条的回归测试。
- Satellite 当前对 `IDENTITY_NOT_ACTIVE` 的代码处理正确，但主页面失败提示只展示通用“未被后台接受”，没有把 `failure.code/message` 清晰展示给用户；需要补充 UI 和 Adapter 回归测试。
- 进一步审查 `CoreBackendAdapter.submit()` 发现：当前仅对 `409 IDENTITY_NOT_ACTIVE` 发出确定的 `request.failed`；其他提交阶段 `401/403` 会断开连接但未先终结当前 requestId，`422` 等非瞬态 4xx 只报告错误，可能使已明确拒绝的消息被误标为 `uncertain` 并持续阻塞 FIFO。提交阶段 404 与状态恢复阶段 404 也必须区分：前者可能是明确拒绝，后者仍为 unknown。下一切片需按操作阶段/错误码分类并补齐回归测试。
- Core 管理员 IP 默认白名单为 `192.168.0.0/24`、`10.100.0.0/24`（WireGuard）和 loopback；`trustProxy=false`。项目宪章应同步记录该范围。
- Core 管理中心当前使用 `http://192.168.0.2:8788/admin` 局域网 HTTP 入口；管理员 Cookie 只有在 HTTPS 请求时才带 `Secure`，因此当前 HTTP 管理密码与会话 Cookie 在普通 LAN 链路上不加密。IP 白名单限制访问范围但不提供传输加密；应保持可信 LAN/VPN 使用，不经公网或不可信 Wi‑Fi 暴露，后续可单独规划内网 HTTPS。
- Core 启动路径 `buildApp() → openDatabase() → runMigrations()` 会自动应用未执行的 schema migration；这与本计划“不得自动迁移生产数据库”的操作约束冲突。迁移有顺序/名称校验且逐条事务执行，但并不等同于备份与人工批准。Core 启动还会执行 `MemoryDeletionLedger.initializeAndReplay()`，可能初始化账本或回放既有删除记录。需要单独制定迁移闸门与账本启动变更策略；本次只读审查未触发任何生产操作。

## 4. 不在本阶段抢跑的能力

- 自动记忆候选提取和后台 Dreaming。
- 声纹识别、视觉、多模态环境理解。
- MCP 大规模接入、电脑/代码/系统操作。
- 兴趣日程、长期自主目标与主动学习。
- Android/ESP32 实际终端开发、机器人硬件与运动控制。

但上述能力必须继续遵守本项目模型无关、终端无关、传输无关的架构约束。未来新增 Android/ESP32 终端，应只需实现设备认证、能力声明、统一消息/事件契约和本地能力适配，不应重写 Core 身份、记忆、认知领域逻辑，也不得把模型供应商 SDK 带入终端。

## 5. 安全与操作约束

- 不擅自激活人格，不擅自授予 Memory 或工具权限。
- 不自动迁移生产数据库；先确认镜像和 schema 兼容性。
- 不自动重试结果不确定的模型/工具请求。
- 不修改用户 Caddy 网络与现有反向代理拓扑。
- 不因历史 PR 已关闭而假设其代码已进入主线。
- 不为了版本号或代码量提前拆分微服务、引入新的 Agent Runtime 或数据库。


## 6.1 历史合拢审计记录（已被后续主线进度取代）

> 本节保留早期集成阶段的历史判断。其“Satellite adapter 尚未进入主链路”“真实配对仍待验收”等内容已被 2026-12-16 后续 PR #38–#44、当前 `satellite/main` 和用户真实设备验收取代。当前状态以本文件前面的“2026-12-16 只读审查补充”和 Satellite README 为准：Core Adapter 已进入主链路，设备“书房”配对与刷新恢复已通过，正式消息/多轮对话尚未验收。

### 已确认事实

- Core 对话 REST API：
  - `POST /core/v1/conversations` 创建会话。
  - `GET /core/v1/conversations` 列出会话。
  - `GET /core/v1/conversations/:conversationId/messages` 读取历史。
  - `POST /core/v1/conversations/:conversationId/messages` 以 `requestId` 幂等提交用户消息。
  - `GET /core/v1/requests/:requestId` 查询请求状态和已完成回复。
  - `GET /core/v1/turns` 查询未完成/不确定轮次。
- Core 写请求需要允许的 Origin、已配对设备 Cookie/Token 认证及 `dialogue:write` scope；读请求需要 `dialogue:read`。
- Core POST 当前等待 Cognition 调用并返回 completed/failed/indeterminate 等状态；这不是协议 v1 的事件推送实现。
- Core 已新增受 `dialogue:read` scope 保护的 `GET /core/v1/capabilities`，声明 requestId 幂等与状态查询，明确 `eventResume: false`；仍没有持久化的 `eventId`、`streamCursor`、delta 序列和事件续传接口。
- Satellite 已合并 `CoreApiClient` 与折叠式 `CoreTextPanel`，可进行独立配对、会话、文字提交和状态查询；`src/App.vue` 的原语音主链路仍使用 Nestor adapter，尚无真实 Core correlated adapter 接入主链路。
- Nestor 0.7.0 仍是 legacy uncorrelated，不能作为严格关联的替代品。

### 下一切片

1. Core：能力声明接口已合并并通过 CI；当前只声明 requestId 幂等和状态查询，不支持事件续传。
2. Satellite：Core REST client 与独立 Core 文字面板已合并并通过 CI；下一步实现真正的 correlated HTTP adapter，并验证状态查询恢复语义。
3. Satellite：Core 设备配对 UI 已实现，依赖 Core HttpOnly Secure SameSite Cookie；仍需真实设备配对验收。配对码不得写入聊天、日志或源码。
4. 接入 App 时采用显式后端选择，默认行为在用户验收前不改变；不双发、不静默回退。
5. 对 indeterminate/404/网络超时保持 uncertain；不得把状态查询暂时未找到直接解释为未执行，也不得自动重发。
6. 先完成真实设备文字验收，再将同一 Core adapter 接入语音 FIFO；不移动 ASR/KWS/VAD/TTS 到 Core。

### 暂不承诺

- 当前 REST API 不提供真正的流式 delta；可先将完整 assistantMessage 映射为单个完整输出事件。
- 事件续传与全局 stream cursor 尚未实现。
- 当前不能宣称完整 Backend Protocol v1 conformance。
- 真实设备验收仍需在 Identity 由用户单独提交并激活、设备配对且用户允许真实模型调用后进行。


---

## 2026-12-17 A1 状态校准（当前执行基准，覆盖前文过时快照）

本节以当前三条主线、用户提供的生产只读结果和已合并 PR 为准。前文 2026-12-15/16 的生产基线、待办与审查结论保留为历史记录；若与本节冲突，以本节为当前状态。

### 当前代码与生产基线

- `main`：仅维护项目宪章 README，不承载应用代码。
- `core/main` 代码基线：`f54531f81d550baaf82fbfc179f9d8480cc15e5c`。PR #57 已完成成长管理中心；PR #58 只增加 Identity 激活 API 路由测试，CI 通过；后续为文档同步提交。
- `satellite/main` 代码基线：`0705c6928718b3231c6f32e1937a4e5796a4aa17`；后续为文档同步提交。
- Core Unraid 生产镜像：`ghcr.io/banmuxing/guifen-core:sha-2bd9654668d7d82f8bccc6279d1a0156825b0b72`，Digest `sha256:694e63229785f2000550ae1d8b735ea405f612eb57118288ec18ba4020b2704e`；容器 running/healthy，`/health/ready` 为 ready。
- Core 生产 schema v1–v12 已应用；成长管理中心已部署，管理 UI 与主要管理 API 已通过 HTTP 200 验收。
- Satellite 最新发布镜像为 `ghcr.io/banmuxing/guifen-web-satellite:sha-0705c69`，Digest `sha256:a19b104d8912e94d804651ef13fa9e6bce3528c3455ce7331068414978f260a0`；**Unraid 当前 Satellite 容器 Tag/Digest 尚未只读核实**。

### 当前生产数据状态（只读）

- Identity v1=review、v2=draft、v3=draft；active identity 数量为 0。V3 SHA-256 与冻结基线一致。不得将继续开发解释为提交审阅或激活授权。
- 正式设备“书房”有效，仅有 `dialogue:read`、`dialogue:write`。
- 正式对话 turns/messages/model invocations 均为 0；Memory items/versions/sources 与 growth events/audits 均为 0。
- SQLite integrity check 为 ok，外键检查无异常；删除账本 sequence/checkpoint=1，pending release intents=0，tombstone 数量为 0。
- 临时设备 A/B 的 Memory scope 隔离测试已通过并撤销：`memory:write` 不允许 DELETE，`memory:delete` 不允许 POST 写入；正式设备权限未扩大。
- 上述空数据是当前未启动正式对话和真实记忆写入的预期状态，不应创建虚假记忆或成长事件。

### FIFO 修复状态更正

此前 2026-12-16 审查记录指出 FIFO 顺序和分页容量风险；该问题已由 Core PR #48 与 Satellite PR #49/#50 修复并合并。当前实现使用固定快照与 Keyset 分页，Satellite 完整读取页面、按 requestId 去重，并在异常或本地容量不足时整批 fail-closed。Core 当前本地 pending 容量仍为 8，超过容量时暂停恢复；真实设备压力与重启恢复仍待验收。旧审查记录保留作问题发现过程，不再作为当前待修复结论。

### A1 后确认的 A2 代码缺口

1. Satellite 初始化时若没有 active conversation，会自动创建空 conversation；应延迟到用户首次主动发送。
2. Satellite 刷新后不加载 Core 已保存的可见聊天历史；需分页加载、去重，并与 pending requests 合并。
3. 提交阶段 401/403、422 等错误分类和 requestId 终结语义需补齐；提交阶段 404 与恢复阶段 404 必须区分。
4. 主页面需显示具体 failure code/message，不能只显示通用拒绝提示。
5. Core 本地 pending 容量 8 的边界需要压力验收；不应静默截断或部分恢复。

### A1 结论与下一步

A1 阶段的原始计划（历史记录）：当时安排下一步进入 A2 只读审查与代码修复；该计划已由下方 2026-12-17 A2 进度更新。A3 仍仅准备 V3 激活前检查材料；只有用户单独明确授权才可提交审核或激活。A4 正式文字对话、A5 语音闭环均需分别取得用户授权并按阶段验收。

本次 A1 不修改 Unraid 生产容器、数据库、Memory、Identity、设备权限、Caddy 或 Nginx；不激活 V3，不调用模型，不发送正式对话。


---

## 2026-12-17 A2 代码修复进度（Satellite）

### 已合并的代码切片

- PR #62：`fix(satellite): defer Core conversation creation until first message`，合并提交 `9c2749cc86ae5ebd9bfc4d3ccd3b41e3293698d9`。配对与只读连接不再自动创建空 conversation；只有用户首次主动提交消息才创建。
- PR #63：`fix(satellite): restore Core history and classify rejected requests`，合并提交 `0705c6928718b3231c6f32e1937a4e5796a4aa17`。页面新会话初始化读取当前 active conversation 最近 100 条持久化消息；提交阶段明确拒绝的 HTTP 4xx 分类为终态 `not-executed`；幂等冲突、HTTP 408、网络异常/5xx 保持 unknown；状态查询 404 仍按协议视为 unknown；失败 UI 显示错误码和原因。
- 两个 PR 的架构边界检查、单元测试、TypeScript 类型检查和构建均通过。

### 部署与真实验收边界

- 上述修复已进入 `satellite/main`，并由 GitHub Actions 发布镜像 `ghcr.io/banmuxing/guifen-web-satellite:sha-0705c69`，Digest `sha256:a19b104d8912e94d804651ef13fa9e6bce3528c3455ce7331068414978f260a0`；尚未确认部署到 Unraid。
- Unraid 当前 Satellite 容器 Tag/Digest 仍待用户提供只读核对结果；不得推断为 PR #63 的代码。
- 真实设备仍需验收刷新后的历史恢复、首次发送时创建会话、明确 4xx 失败处理、Core 重启/网络中断恢复。
- pending backlog 本地容量仍为 8；超过容量时整批暂停。需要做压力验收，不在本切片擅自扩容。

### A2 当前结论

A2 的上述代码缺口已完成开发和自动化验证；A2 的生产验收尚未完成。下一步先确认 Unraid 当前 Satellite 运行镜像，再决定发布与部署节奏。生产验收不激活 Identity V3、不创建 Memory、不调用模型或 MCP。

---

## 2026-12-17：A2 Satellite 部署状态补充

本节为当前 Satellite 部署状态的最新记录，覆盖本计划较早日期中“Satellite 镜像尚未确认部署”的历史描述。

- Satellite 运行时代码基线为 `0705c6928718b3231c6f32e1937a4e5796a4aa17`，PR #62/#63 已合并。
- 用户于 2026-12-17 将 `ghcr.io/banmuxing/guifen-web-satellite:sha-0705c69` 部署至实际入口容器 `guifen-web-satellite-test`。
- 容器 Image ID：`sha256:32cfd30b784665a3aee33869227deec1cfa7b7bda819bf8c456f83c594829a1d`。
- 实际 RepoDigest：`sha256:a19b104d8912e94d804651ef13fa9e6bce3528c3455ce7331068414978f260a0`。
- 容器 running；首页 HTTP 200；经 Satellite 代理访问 Core connectivity HTTP 200，Core 返回 reachable；用户确认浏览器刷新后连接保持。
- 该范围仅验收镜像部署、页面可用、Core 代理连通和设备凭证刷新后保持。正式对话、真实历史恢复、pending request 恢复、Core 重启/网络中断恢复均未通过设备验收。
- 当前生产数据库无正式对话 turns/messages/model invocations，因此不能以空历史刷新作为真实历史恢复成功的证据。
- 后续 A2 测试补强覆盖提交阶段 HTTP 400、401、403、404、405、409 archived、413、415、422、429 明确拒绝；408、网络/5xx、幂等冲突及状态查询 404 继续保持 unknown 语义。另增加 Core 历史 API 请求契约与 BackendSession 历史回调集成测试。CI 结果以对应 PR 检查为准。

### A2 关闭条件与边界

A2 代码修复、镜像发布、生产部署和基础连通性验收已完成；但正式对话依赖用户单独决定是否提交审核/激活 Identity V3。A2 不得以此为由自动激活人格或发起模型调用。历史恢复、pending backlog 容量 8、Core 重启与网络中断的真实设备验收留待用户未来授权正式交互测试时执行。

本次部署未改变 Core 生产镜像、数据库、Identity、Memory、设备 Scope、Caddy 网络或 Nginx 配置。

### A2 最终回归测试 CI 结果（2026-12-17）

- Satellite PR #71 已合并，合并提交：`8ebe99b3f2ead9ece3400137c2182fa4fb31ea51`。
- GitHub Actions `Validate Web Satellite` 成功：架构边界检查、单元测试、TypeScript 检查和生产构建均通过；Workflow run `49985112368`。
- 本次补充只修改测试和文档，不改变已部署运行时代码。



---

## 2026-12-17 A3 最终状态（当前事实，覆盖早期历史快照）

### Identity V3 审阅与提交审核

- V3 冻结基线：`docs/identity-v3-approved.json`；SHA-256 `07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`。
- 用户已明确授权提交审核；2026-12-17 在 Unraid 执行 CLI 操作，输入确认短语 `SUBMIT v3`，CLI 返回“已提交审阅：v3，当前状态：review”。
- 用户随后提供 `identity list` 与 `identity show 3` 的只读输出：v1=`review`、v2=`draft`、v3=`review`；当前生效版本为“尚无（人格未激活）”；V3 激活时间为空；完整 SHA-256 与冻结基线一致。
- 因此 A3 的内容审阅、哈希核对、提交审核和状态只读核验均完成；V3 **没有激活**。
- 提交审核不授予激活权限。V3 激活、正式文字对话/模型调用、真实 Memory 写入以及后续工具权限均保持独立授权门槛。

### Identity 管理代码与测试状态

- PR #58 已补齐 Identity 激活管理 API HTTP 路由测试。
- PR #76 已补齐完整回退草稿 API HTTP 回归测试，覆盖激活历史版本、哈希/确认短语拒绝、从 archived 版本创建新 draft、active 指针保持不变和 rolled_back 审计事件。
- PR #76 合并提交：`618804d47885279217c71daa4e26500457b67529`；Core Service CI run `49985721760` 全部成功。
- PR #76 同步更新 `docs/core-identity-admin.md`，明确管理入口、LAN HTTP 信任边界、Identity 状态机、审核、激活和回退路径。
- 这些是代码/CI/文档证据，不等于生产人格激活，也不等于真实对话验收。

### A3 结论与下一步

A3 已完成并封存。Core 1.0 下一项工程工作是继续完成 A4 前置的只读审查与测试准备：检查正式文字对话的消息交付、历史恢复、请求幂等、模型失败和 Core 重启恢复测试覆盖，并整理最小真实设备验收方案。**不得自行激活 V3 或调用模型**；A4 只有在用户明确授权 V3 激活及正式文字对话测试后才能执行。生产 Unraid、数据库、Caddy、Nginx、设备权限和真实记忆保持不变。



---

## 2026-12-17 A4 前置只读审查与自动化补强（最新）

### 已核对的实现与测试

| 领域 | 已有实现/自动化证据 | 尚未完成 |
|---|---|---|
| Identity 安全门 | 未激活时先拒绝，不接受用户消息、不调用模型；HTTP 测试覆盖 | V3 仍未激活，正式交互须单独授权 |
| requestId 幂等 | 相同请求重放返回同一 turn；并发重复只 claim 一次；指纹冲突拒绝 | 真实浏览器断线重放尚未验收 |
| 历史恢复 | Core 分页 API；Satellite 最近 100 条；API 契约和 Session 回调测试 | 真实历史样本与完整浏览器 UI 渲染未验收 |
| 模型失败 | 确定失败/不确定失败分类；不确定结果不自动重试；重放不二次调用 | 真实供应商超时/网络故障不做生产演练，待授权测试环境验证 |
| Core 重启 | Repository 测试覆盖 pending→indeterminate；PR #80 补 Core app 启动+HTTP 查询集成 | 真实生产设备重启恢复未验收 |
| FIFO | 快照 Keyset 分页、Satellite 完整分页和整批容量保护；PR #79 补 indeterminate 屏障 | PR 合并后仍需设备级恢复压力验收 |
| 溢出保护 | 本地 pending 容量 8，超出整批 fail-closed | 真实设备超过 8 条的 UI 呈现未验收，不擅自扩容 |

### 本轮发现并修复的代码缺口

Core 的 `claimInvocation()` 原先将更早的 `accepted` 和 `processing` 视为阻塞，但遗漏更早的 `indeterminate`。这会使 Core 自身未完全执行会话 FIFO 约束，不能只依赖 Satellite 队列。PR #79 将更早的 `indeterminate` 纳入顺序屏障，并增加回归测试。PR #79 Core Service CI run `49987497561` 成功并已合并，合并提交 `932b57974067f8c2358f2aa37f9d8e123045d5bf`。

PR #80 增加启动恢复 HTTP 集成测试，验证临时数据库中的 pending invocation 在新 Core app 启动时被转为 indeterminate，并可通过 request status/pending turns API 读取；同 requestId 重放不触发模型调用。CI run `49987852542` 成功并已合并，合并提交 `38e31b862362d3d558f6aeeac41febcd6216bee`。

### A4 前置结论与下一步

- A4 前置只读审查已完成；Core 与 Satellite 代码/自动化覆盖边界已记录。
- PR #79/#80 已通过 Core Service CI 并合并。
- PR #81 已同步 Core 文档；PR #82 已同步 main README；PR #83 已同步 Satellite README。随后本次状态更正将三条分支统一标记为 PR #79/#80 已合并。
- 后续真实设备验收方案应先等待用户明确授权 V3 激活及正式文字对话测试；在此之前不得调用模型、激活身份、写真实 Memory 或操作生产环境。
- 本轮没有发布镜像、修改 Unraid 数据库/容器、设备权限、Caddy/Nginx 配置或生产 Memory/Identity。


---

## 2026-12-17：A4 正式对话与 FIFO 异常恢复专项状态更正（最新）

本节覆盖本文早期快照中 V3 未激活、没有正式对话和 Core 重启未验收等状态；旧记录保留作历史审计。

### 当前生产验收事实

- Identity V3 已在用户明确授权后激活，生产 active version 为 3，SHA-256 07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad。
- 用户通过 Satellite 完成三轮正式文字交流；三条 turns、六条消息和三次模型调用全部 completed，消息序号 1–6 连续。刷新页面后历史完整显示。
- 用户明确授权一次 Core 正常容器重启；重启后 Core running/healthy、readiness HTTP 200、Satellite connectivity HTTP 200；SQLite integrity ok、foreign key check 无异常；V3、三轮对话、六条消息、三次模型调用均保留。
- 正常重启前没有未完成 turn/model invocation。因此本项仅证明正常重启后的持久化恢复，不证明异常崩溃、断网或运行中请求恢复。
- Memory/Growth 表仍为空；没有通过本轮测试写入真实 Memory。

### FIFO 与异常恢复自动化补强

- Core PR #79：更早的 indeterminate 纳入 claimInvocation() FIFO 屏障，已合并并通过 Core CI。
- Core PR #80：临时 SQLite 中 pending invocation 经 Core app 启动恢复为 indeterminate，并可通过 HTTP 查询；同 requestId 重放不再次调用模型，已合并并通过 Core CI。
- Core PR #90：进一步将启动恢复、重复 requestId 重放、后续 accepted 请求被前序 indeterminate 阻塞串成 HTTP 集成测试。PR 已合并，Core Service CI run 49999584487 全部成功，包括 Docker 构建与持久化卷 Smoke Test。
- Satellite PR #49：固定快照分页、按原 requestId FIFO 恢复、完整读取与本地容量保护，已合并。
- Satellite PR #91：固定 Core 本地容量 8 的九条溢出整批 fail-closed 回归测试，已合并；Validate CI run 49999451272 成功。
- Satellite PR #92：运行时拒绝非法待恢复状态、turn/message 关联不一致、无效序号和同 requestId 内容/状态冲突；Validate CI run 49999737636 成功。

### 当前结论

| 项目 | 状态 |
|---|---|
| 正常 Core 重启与持久化恢复 | 生产设备通过 |
| Core indeterminate FIFO 屏障 | 代码与自动化通过 |
| Core 启动 pending→indeterminate | 自动化 HTTP 集成通过 |
| 同 requestId 重放不重复调用模型 | 自动化 HTTP 集成通过 |
| 后续请求不能越过前序 indeterminate | 自动化 HTTP 集成通过 |
| Satellite 完整快照分页与 requestId 去重 | 自动化通过 |
| Satellite 本地容量 8，9 条整批 fail-closed | 自动化通过 |
| 非法/冲突恢复记录 fail-closed | 自动化通过 |
| 生产异常崩溃/断网/indeterminate 故障注入 | 未验收 |
| 生产设备 >8 backlog UI 体验 | 未验收 |

自动化通过不等于生产故障演练通过。不得在当前生产 Core 上制造异常请求或断网；后续真实设备测试应在隔离测试环境中进行，并单独获得相应授权。


---

## 2026-12-17：A4 与 FIFO 异常恢复专项最终状态
> 本节覆盖本文早期 A4 快照中的过时状态；历史审计记录保留，不再作为当前状态依据。

### 已完成的生产验收

- Identity V3 已正式激活，版本 3，ID `e74b6306-34c2-4174-9988-15e0591afc2d`，SHA-256 `07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`。
- 同一生产 conversation 完成三轮文字交流：3 turns、6 messages（sequence 1–6）、3 model invocations 均 completed；刷新后历史完整显示。
- Core 生产镜像为 `sha-932b57974067f8c2358f2aa37f9d8e123045d5bf`，RepoDigest `sha256:973994873293fc2f55cc970159778d984b72df04d3854769a3167c7114e6fb9e`。
- 一次经明确授权的生产正常重启已通过：容器 running/healthy、readiness 200、Satellite connectivity 200、SQLite integrity ok、foreign key check 空；身份和对话数据保持。
- 重启前没有未完成请求，因此不覆盖异常终止或运行中请求恢复。

### FIFO / 异常恢复自动化证据

| 范围 | 当前证据 |
|---|---|
| 更早 indeterminate 阻止后续 turn | Core PR #79，已合并 |
| Core 启动 pending→indeterminate 与 HTTP 查询 | Core PR #80，已合并 |
| 同 requestId 重放不再次调用模型，后续请求被 FIFO 屏障阻挡 | Core PR #90，合并提交 `2473c81cf00a706acc9f1e117b551a78d6fd1f2f`；CI `49999584487` 成功 |
| Satellite 固定快照分页与去重 | PR #49，已合并 |
| 本地容量 8，恢复 9 条整批 fail-closed | PR #91，CI `49999451272` 成功 |
| 非法/冲突恢复记录 fail-closed | PR #92，CI `49999737636` 成功 |
| Core/Satellite 文档同步 | PR #93–#95 已合并；PR #95 CI `50000075618` 成功 |

### 尚未验收与下一步

1. 在隔离环境创建临时 Core、临时 Satellite、临时 SQLite 和 fake model transport，确保不连接生产数据库、生产凭证或真实模型供应商。
2. 对运行中的 fake 请求执行可控进程终止，验证重启后 pending 变为 indeterminate、状态可查询、同 requestId 重放不二次执行、后续 turn 被阻塞。
3. 在隔离环境切断 Core/Satellite 网络，验证客户端保持 unknown/uncertain，不自动重发；恢复网络后只查询状态并恢复队列。
4. 以 9 条 backlog 验证 Satellite 整批 fail-closed，并检查浏览器 UI 能明确呈现暂停/容量原因，不部分恢复、不静默丢弃。
5. 形成隔离演练报告后，再由用户决定是否需要任何生产操作。生产异常故障注入需要另行明确授权。

### 数据治理后续

Memory/Growth 当前没有真实数据。下一步先审查 Memory CRUD、删除账本验证和设备 Scope 设计，并在临时数据库中验证完整生命周期；不授予正式设备 Memory Scope，不写入或删除生产 Memory。删除账本审计必须实际执行 hash-chain/checkpoint verification，单看 ledger state 元数据不能算完整审计。
