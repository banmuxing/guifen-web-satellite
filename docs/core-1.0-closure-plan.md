# Core 1.0：独立主体与日常交流闭环计划

> 状态：当前执行基准；2026-12-15 建立。
> 所属分支：`core/main`
> 目标：不新增庞大框架，不重写已有能力，把已实现的身份、对话、记忆、设备认证和 Satellite 接口真正连成可用闭环。

## 1. 本阶段完成定义

Core 1.0 不是“API 已经存在”，而是用户能通过一个真实终端与桂芬儿持续交流，桂芬儿以经用户审阅并明确激活的人格运行，能按需使用经授权的长期记忆；Core 重启、终端刷新、网络中断、重复请求和模型失败均有可理解、可恢复且不重复执行的行为。

通过条件：

- [ ] 生产镜像、schema、健康状态、允许的 HTTPS Origin 和持久化数据卷已核对。
- [ ] Identity v1 完整审阅；只有用户明确发起并完成 CLI 哈希核验和二次确认后才激活。
- [ ] 至少一个真实 Web Satellite 测试设备完成配对；Scope 最小化，设备可列出、撤销。
- [ ] 真实设备通过 Core API 完成多轮文字对话；身份、会话、消息和请求状态可追溯。
- [ ] 同一 requestId 重放不会重复调用模型；不确定结果不会自动重试。
- [ ] 页面刷新、终端重连和 Core 容器重启后，可读取历史和恢复已持久化请求状态。
- [ ] Memory API/UI 真实验收：列表、搜索、显式记住、确认、纠正、撤回、删除；来源归属、principal 隔离和 deletion ledger 均验证。
- [ ] Token/模型调用/缓存用量/延迟/失败状态有记录；模型失败有明确反馈。
- [ ] Satellite 主链路切换采用可替换 BackendAdapter；保留 Nestor 回退，不双发、不静默切换。
- [ ] 先完成 Core 文字主链路验收，再接入现有语音能力；ASR/KWS/VAD/TTS/设备生命周期继续留在终端。
- [ ] 终端与模型无关、与 Core 内部实现无关；协议版本、设备能力声明、消息关联和错误恢复有契约测试。

## 2. 当前生产基线（以实际复核为准）

截至 2026-12-16，最近一次已知用户在 Unraid 验收：

- 容器 `guifen-core` 为 `running / healthy`。
- 已部署镜像：`ghcr.io/banmuxing/guifen-core:sha-98f6eac7f969e54d7c778ec007c05e3682d1e786`。
- schema v9 / M8.1 Memory API 与 Memory Scopes 已部署。
- Identity v3 已由用户通过受保护 CLI 从 v2 创建，状态为 `draft`；SHA-256：`07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`。v2 为 `draft`，v1 为 `review`；当前仍无生效人格，v3 尚未提交审核或激活。
- deletion ledger 为 `verified`，sequence=1，checkpointSequence=1，pendingReleaseIntents=0。
- 已有一个 principal；最近已知尚无配对设备。
- 最近已知尚无真实 Memory 条目和来源。
- 用户已进行真实 DeepSeek 短请求验收并成功（35 Tokens）；这不等于完整设备对话验收。

每次实际部署或设备验收后更新本节。开发分支 SHA 不代表生产镜像 SHA；不得仅因分支领先就盲目升级。

## 3. 执行顺序

### 0. 生产基线复核（当前第一步）

只读核实容器镜像、health、schema、principal、Identity、deletion ledger、`CORE_ALLOWED_ORIGIN` 和 Satellite 同源代理。不得自动迁移数据库、激活人格或扩大权限。发现配置缺失时先修正配置，不生成配对码。

### 1. Identity v3 用户审阅

使用只读 CLI 展示 v3 版本列表、完整人格文档、内容哈希和变更摘要。用户已逐项确认自然兴趣、主动交流、观点演化、稳定核心价值、情绪表达、关系边界和独立判断等设计原则；v3 草稿已按这些原则创建并完成内容核对。下一步仍需用户明确授权提交审核；审核通过后还需用户另行明确授权激活。不得把“继续开发”解释为提交或激活授权。

### 2. 首台测试终端配对

先确认准确的 principal。配对码只在 Unraid 交互式终端生成，5 分钟有效且只显示一次，不写入聊天、日志或 README。默认只授予 dialogue scopes。需要 Memory UI 验收时，必须由用户明确同意后，才使用 `--memory` 授予 memory:read/write。验收后验证设备列表和撤销。

### 3. Core 文字对话闭环

先完成真实 Core 设备配对入口和 Satellite Core 后端适配器，再通过真实 Satellite 终端完成：配对、创建会话、连续多轮、历史读取、刷新恢复、requestId 重放、模型失败、Core 重启恢复。当前 `satellite/main` 的 `src/App.vue` 仍只创建 Nestor adapter；Core 文本主链路尚未接入。不得把历史开发摘要或已关闭 PR 的内容当作当前主线代码。

### 4. Memory 真实闭环

通过具备对应 Scope 的设备完成显式记住、列表、搜索、确认、纠正、撤回和删除。验证每条记忆来源必须是本人真实持久化 user message；检查 principal 隔离、敏感信息限制、删除 ledger 与重启持久化。自动候选提取不属于本切片，不允许未经确认把模型推测写成事实。

### 5. Satellite 主链路迁移

当前代码审计（2026-12-16）确认：`src/App.vue` 仍通过 `createNestorBackendAdapter` 创建唯一后端；`ConversationController` 仅暴露旧版 `BackendAdapter` 的纯文本 `sendText/onMessage` 契约。Satellite 主线虽已有 `BackendProtocol`、`CorrelatedBackendAdapter`、`BackendRequestTracker` 和 `CorrelatedMessageDeliveryManager`，但尚无真实 Core HTTP adapter，也未将严格关联管理器接入 App。Core 端已有基于 requestId 的幂等 POST、按 requestId 查询状态、会话历史和 pending turns REST API；但没有协议 v1 能力握手、持久化事件流、delta/terminal event 端点。因此当前可先评估 status-query-only adapter，不能宣称完整协议 v1 conformance。以 BackendAdapter 选择 Core/Nestor，禁止双发；Core 未就绪时明确提示，不得静默将消息发给另一后台。先切换文字主链路并验收，再接现有语音链路。

### 6. 语音与严格消息交付

复用现有 ASR/KWS/VAD/TTS、打断与设备资源管理，不把音频采集移入 Core。重新审查语音轮次/FIFO 实际代码，逐项验收连续多条指令、ASR 乱序、超时、背压、取消、断线恢复和不确定结果。legacy Nestor 的纯文本回调不具备严格 requestId 关联；严格关联必须由双方真实协议支持并通过契约测试。

### 7. 发布与验收封存

每个切片记录代码 SHA、CI、Docker Smoke Test、镜像 Tag/Digest、生产健康状态、真实设备范围、已知限制和回滚方式。CI 通过、镜像发布、生产部署和设备验收分别记录，不相互替代。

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


## 6.1 2026-12-16 Core ↔ Satellite 合拢审计补充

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
