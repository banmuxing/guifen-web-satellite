# 桂芬儿 Satellite｜感知与交互终端

> **Satellite 是桂芬儿可替换的身体与感官：负责听、看、说、采集、播放和设备交互；不持有桂芬儿的最终身份、人格、长期记忆或权限决策权。**

本分支：`satellite/main`  
项目总纲：[main 项目宪章](https://github.com/banmuxing/guifen-web-satellite/blob/main/README.md)  
独立中枢：[core/main](https://github.com/banmuxing/guifen-web-satellite/tree/core/main)

## 1. 本开发线的职责

Satellite 负责终端侧能力：

- Web、Windows、Android、未来 ESP32/桌面机器人等交互终端。
- 麦克风、扬声器、摄像头、屏幕和传感器的采集/播放/设备生命周期。
- 本地唤醒词、VAD、人声门控、音频缓存、隐私控制。
- ASR/TTS Provider 接入、语音轮次、播报、插话、取消和恢复。
- 与 Core 或其他后台通过 BackendAdapter / 版本化协议通信。
- 终端状态、断线重连、消息 FIFO、设备配对与 Scope 使用。

Core 负责身份、人格、长期记忆、认知、模型、规划、权限策略和任务执行。Satellite 不应把长期记忆或身份决策复制成另一套权威实现。

**Satellite 是可迁移的终端能力层，不是某个模型或某个中枢的专属前端。** 它不得依赖 DeepSeek、其他模型供应商 SDK、模型 Prompt/API 格式、模型密钥、Nestor SDK 或 Core 内部实现。它通过稳定、版本化的 BackendAdapter/协议与中枢通信；Web 只是第一个实现，未来 Android、ESP32、Windows 和机器人可用不同技术栈实现相同的终端能力契约。不同终端按实际硬件声明 `audio.input`、`audio.output`、`camera`、`display`、`motion` 等能力，不假设所有设备具备相同硬件。HTTPS 是当前传输选择，未来可增加 WebSocket、SSE 或 MQTT 适配，不改变业务语义。

终端可以本地完成唤醒、VAD、音频处理、设备资源管理和实时安全控制；但桂芬儿的权威身份、人格、长期记忆、高层规划与权限决策属于 Core。终端不应复制第二套大脑。

## 2. 核心原则

1. **本地优先感知，按需上传。** 未唤醒的环境音在本地处理，不默认上传 ASR。
2. **用户掌握设备权限。** 监听、麦克风、摄像头和屏幕采集必须主动开启、状态可见、可随时关闭。
3. **能力与实现分离。** AudioInput、KWS、VAD、ASR、TTS、Backend 均使用清晰契约与 Provider/Adapter。
4. **先可靠，再强大。** 保留超时、取消、背压、FIFO、状态恢复和不确定请求保护。
5. **不伪造后台能力。** legacy Nestor 不支持的 requestId 关联不得声称已具备严格相关性。
6. **手动能力持续保留。** 自主监听、语音打断和新 UI 不得破坏手动录音、文字输入和回放等既有功能。
7. **开源优先。** 先调研成熟音频库、协议、浏览器能力和终端框架，优先复用或通过薄 Adapter 集成。
8. **不做过度抽象。** 只在真实替换需求、边界或测试收益明确时拆分模块；不为行数或概念新增总管家。

## 3. 当前开发状态（2026-12-16）

### 已完成并有用户设备验收的能力

- 阶段 6.5：浏览器音频控制器职责边界、生命周期和异步销毁边界已完成封存。
- 阶段 7.1–7.6：按当前开发记录已完成。
- 阶段 8.1–8.5：已完成；用户确认 8.5 设备验收与长语音 ASR 上传失败修复通过。
- 阶段 9.1：播报期间有效插话判定已完成代码、自动化与当前设备验收。语气词、咳嗽/清嗓只触发平滑降音量并恢复播报；有效短指令可以打断；KWS 在旧 ASR pending 时可快速接管；旧识别结果不会污染新交互；ASR 失败后恢复监听链路正常。
- 阶段 9.2：Core 设备配对与刷新恢复已在 Unraid 真实设备验收。Core 管理中心显示设备“书房”有效，权限为 `dialogue:read`、`dialogue:write`；用户确认测试容器运行 `ghcr.io/banmuxing/guifen-web-satellite:sha-b17fa40`，配对后刷新仍显示“已连接 Core”。首次消息“在么”未被 Core 接受；结合 Core Identity 门槛与 Satellite 适配器代码，最可能是 `IDENTITY_NOT_ACTIVE`，但没有保存该次原始 HTTP 响应/requestId，因此不把它写成已捕获的运行时错误码。

以上真实验收仅代表用户实际参与的设备、浏览器和测试条件，不自动代表跨设备兼容。

### 当前重点：阶段 9.2 语音轮次与消息交付可靠性

阶段 9.2 已进入当前主线：`CoreBackendAdapter`、`CoreApiClient`、`CorrelatedMessageDeliveryManager` 和统一后台会话已接入 App；Core 与 Nestor 显式选择，文字与 finalized ASR 语音轮次共享所选会话。Core 当前采用 requestId + REST 状态查询，不支持 event resume。

已实现的主要机制包括：

- UserTurnManager 按采集会话、单调时间和片段顺序归并用户表达；ASR 乱序完成时仍按采集顺序组装。
- OrderedSpeechSegmentScheduler 串行处理 KWS/授权/裁剪/ASR，容量满时明确拒绝。
- ASR AbortSignal、执行超时和队列背压；不完整 Turn 不自动发送。
- 手动输入与 finalized speech turn 进入同一个 FIFO；单飞发送避免多个未关联请求并发交叉。
- 明确区分 failed、uncertain、retry/skip；结果不确定时不自动重发。
- Backend Protocol v1 定义 requestId、eventId、streamCursor、事件顺序和恢复语义，并有 CP-001 至 CP-024 一致性规格。

**关键限制：** Nestor 0.7.0 仍为 `legacy-uncorrelated`；Core Adapter 已进入主链路，但当前只有 REST status-query，不支持 event resume 或完整流式输出。页面刷新后的 pending turn 重建与 accepted 安全续接已合并并通过 CI。真实设备已通过配对、设备权限显示和刷新恢复验收；尚未通过真实消息成功/多轮/语音、Core 重启及不确定请求恢复验收。当前 Identity 未激活，Core 按设计拒绝正式消息；`indeterminate` 仍必须人工核对，不会自动重发。

### 当前初始候选参数（待持续设备校准）

- Speech settling：500ms
- ASR processing timeout：30s
- 最大待处理语音片段：8
- Backend reply timeout：90s
- Core pending recovery capacity：32（有界；超过容量仍整批 fail-closed）
- Nestor legacy message queue capacity：8（保持原值）
- 已确认人声端点静默：2200ms

这些是当前候选值，不是所有麦克风、浏览器、网络和声学环境的最终定值。设备回归发现问题时，优先用测量和可复现测试校准，不凭感觉盲目调参。

## 4. 当前主链路与 Core 集成边界

- App 通过 `BackendSessionController` 显式选择 Nestor 或 Core；没有自动回退，也不会双发。
- Core 模式使用 `CoreBackendAdapter → CoreApiClient → /core/v1`；Nestor 模式保留 legacy adapter。
- 文字输入和 finalized ASR 语音轮次进入同一个所选后台会话。
- Core 当前声明 `idempotency=true`、`statusQuery=true`、`eventResume=false`；不能宣称完整 Backend Protocol v1 conformance。
- 已实现并通过 CI：服务端 pending turns 启动发现、页面重载后原 requestId 重建、accepted 请求安全续接、processing/indeterminate 只查询不重发、failed 状态人工处理。下一门槛为真实设备验收。
- Caddy 与用户现有反向代理部署不属于本分支自动变更范围；Satellite 容器内部 Nginx 与外层反代必须区分。

## 5. 下一步工作顺序

1. 调整 Core Adapter：设备认证/权限检查只建立连接，不应在用户主动开始对话前自动创建空 conversation。
2. 补齐页面刷新后的历史恢复：Core API 已提供 `getMessages()`，但当前 Adapter 未读取历史，`App.vue` 消息列表刷新后为空；需按当前会话分页加载历史，并与 pending request 恢复正确合并，避免重复或乱序。
3. 补齐 Core 确定性 HTTP 拒绝分类：`401/403/409/422` 以及提交阶段明确的资源错误应生成 `request.failed`（`not-executed`、不可重试）；不能把已明确拒绝的请求误标为 `uncertain`。保留状态查询阶段 404 的 unknown 语义，并为各状态补充 Adapter 回归测试。
4. 改进 Core 失败提示：把 `IDENTITY_NOT_ACTIVE` 等明确错误码与说明展示给用户，避免只显示“未被后台接受”。
5. 修正 pending request 恢复顺序与容量：Core 当前按 `updated_at DESC` 返回待处理轮次，Satellite 只请求 8 条并原序恢复，可能新请求先于旧请求、且较旧请求被遗漏；应按原始消息序号/创建顺序恢复，并显式处理超出本地容量的服务端待恢复请求。随后验证 accepted 安全续接、重复 requestId、Core 重启和状态查询失败；不确定结果绝不自动重发。
6. 在用户单独明确决定 Identity 激活后，再进行真实文字多轮、历史、模型失败和恢复验收；在此之前不激活 Identity、不启动正式对话。
7. 文字链路通过后，再验收 finalized ASR 语音轮次、FIFO、连续指令、断网恢复和 TTS 播报；ASR/KWS/VAD/TTS 继续留在 Satellite。
8. 之后再评估摄像头、视觉、多端原生终端和机器人设备；不越过声纹身份与权限优先级。

## 6. 架构与能力边界

### 音频输入与本地感知

- `AudioInputCapability` / `AudioFrameSource` 抽象平台输入；浏览器实现持有 MediaStream 与资源生命周期。
- `BrowserMicrophoneSession` 共享麦克风音轨，避免手动录音与自主监听争抢设备。
- RMS 负责候选片段/边界；Sherpa Silero 做本地人声活动确认；Sherpa KWS 识别唤醒词“桂芬儿”。
- 未唤醒环境音留在本地；通过唤醒授权后才进入后续识别流程。
- 手动录音、回放与下载继续保留。

### 语音输出与插话

- TTS Provider / SpeechOutput 管理合成、播放、队列与取消。
- 播报期间本地 KWS、RMS 和 Sherpa 仍运行；候选语音先平滑降低音量，再由唤醒授权/ASR 判断是否为有效插话。
- 无效语气词/咳嗽恢复原播报；有效指令才停止 TTS 并进入消息交付。
- AEC、降噪和自动增益依赖设备与浏览器实际处理链路；不能用单一 dBFS 指标宣称 AEC 性能或跨设备通过。

### Backend 与消息交付

- 页面通过 BackendAdapter 隔离具体后台实现；NestorAdapter 是 legacy 实现。
- requestId、eventId、streamCursor 是不同概念，必须保留各自语义。
- 排队、执行超时、后台回复超时、失败和不确定结果需要独立状态。
- 失败或不确定消息阻塞 FIFO 时，必须由用户明确重试或跳过；不得自动重复发送不确定请求。

## 7. 重要设计文档

- [总体架构](docs/architecture.md)
- [Backend Protocol v1 一致性规格](docs/backend-protocol-v1-conformance.md)
- [用户语音轮次与消息交付](docs/user-turn-and-message-delivery.md)
- [Core 浏览器连接与设备配对故障复盘（2026-12-16）](docs/incidents/core-browser-fetch-and-device-pairing-2026-12-16.md)

## 8. 当前分支与发布纪律

- Satellite 长期开发主线：`satellite/main`。
- 历史 PR #9 已关闭、未合并；旧 head/base 分支已清理，不得把其内容描述为当前主线代码。
- 9.2 代码已进入 `satellite/main` 并通过 CI；当前设备已验收 Core 配对和刷新恢复，但尚未验收成功消息、多轮对话、语音、Core 重启与不确定请求恢复。不要把“已连接”写成“正式对话已通过”。
- 每个开发提交应运行架构边界检查、单元测试、TypeScript 和生产构建；适用时执行 Docker 构建/Smoke Test。
- 镜像 Tag/Digest、CI run、真实设备测试范围必须记录；SHA 镜像与正式 Release 分开。
- 不修改 Core 分支代码，不改变用户 Caddy 网络与现有反向代理配置。

---

详细历史阶段记录已保存在 [归档 README](docs/archive/README-before-satellite-entrypoint-2026-12-15.md)。历史记录用于追溯；如与本 README 的当前状态冲突，以最新代码、CI、PR 和用户设备验收证据为准。


## Core 管理中心与配对体验

设备创建和授权由 Core 局域网管理中心统一完成：`http://<Unraid-LAN-IP>:8788/admin`。管理员在 Core 中选择 Principal、设备名称与 scopes，生成五分钟有效的一次性配对码；Satellite 只负责输入配对码、兑换设备凭证、展示本终端授权状态和退出撤销本设备凭证。浏览器不再要求用户通过 Unraid CLI 生成配对码。

Satellite 在 Core 认证网络请求失败时，会额外调用不含敏感信息的 `GET /core/v1/connectivity` 进行诊断：若探测也失败，界面提示 Core/同源代理链路不可达；若探测成功，则提示 Core 可达但认证请求异常。诊断不读取或暴露设备 Cookie。

**2026-12-16 设备验收补充：** “书房”设备已由 Core 管理中心确认为有效，具备 `dialogue:read`、`dialogue:write`；Satellite 当前终端 ID 为 `guifen-web-abc6e6a8-f30c-4dac-954d-dddaed27bf0e`。刷新后连接保持。Core 模式首次消息被拒绝，当前代码显示 Identity 未激活时应返回 `409 IDENTITY_NOT_ACTIVE`；具体那次请求的原始响应未留存，正式对话尚未验收。

**只读代码审查发现：** `CoreBackendAdapter.initialize()` 在设备认证后若没有 active conversation 会自动创建空 conversation。它不发送消息或调用模型，但与“设备配对阶段不创建正式对话记录”的目标不够一致，列为下一项代码修正；本次没有修改运行代码。

Correlated Core request recovery now uses complete, snapshot-based FIFO pagination with fail-closed local capacity handling. See [the recovery contract](docs/correlated-pending-fifo-recovery-2026-12-16.md).


## 2026-12-17 A1 状态校准（覆盖旧待办，不删除历史记录）

### 已完成并进入 Satellite 主线的 FIFO 恢复修复

- Core 与 Satellite 配套修复 PR #48 / #49 / #50 已合并；当前 Satellite 代码基线为 `2615242a3839e7778bcbe9cec99903a790f8bf1b`；其后为文档同步提交。
- Satellite 已改为完整读取 Core pending-turn 固定快照分页，按原始 `requestId` 去重；游标异常、扫描上限、分页中断或本地恢复容量不足时整批 fail-closed，不静默截断、不部分恢复。
- 对应发布镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-2615242`；Digest：`sha256:9a8e520beb6f5d5d0f1843d295f41b92c02acaad2828f7b81b775f481a2342`。
- Core Satellite 会话本地待恢复容量已调整为 32，以完整接纳隔离验收中观察到的 9 条请求；Nestor legacy 队列仍为 8。超过 32 条时仍整批暂停并报告恢复不完整，不会部分恢复或静默丢弃请求。
- **生产边界：** 本次未核实 Unraid 当前 Satellite 容器实际 Tag/Digest；镜像已发布不代表已部署。部署前需先只读核对当前容器。

### Core 1.0 尚待处理的代码缺口（A2）

1. `CoreBackendAdapter.initialize()` 在没有 active conversation 时会自动创建空 conversation；应改为用户首次主动发送时才创建。
2. Satellite 刷新后尚未加载已保存的 Core 消息历史；需要分页读取、去重，并与 pending requests 正确合并。
3. 提交阶段错误分类仍需补齐：401/403、422 等明确拒绝应终结当前 requestId；提交阶段 404 与恢复阶段 404 必须区别处理；网络超时/状态未知继续保持 uncertain，绝不自动重发。
4. 主页面应显示可理解的 failure code/message，而不只显示通用“未被后台接受”。
5. 对 FIFO 恢复容量 8 的行为增加明确压力验收；容量扩展必须独立评估，不与本次错误分类/历史加载混为一项。

### 尚未通过的真实设备验收

- 正式文字消息成功、多轮、历史恢复、Core 重启恢复、模型失败和不确定请求处理。
- 文字链路通过后，才进行语音 FIFO、连续指令、ASR 乱序、TTS 打断及断网恢复验收。
- 不激活 Identity V3、不扩大设备权限、不调用 MCP、不改变 Caddy 网络或外层反向代理。


## 2026-12-17 A2 实现进度

### 已合并

- PR #62（合并提交 `9c2749cc86ae5ebd9bfc4d3ccd3b41e3293698d9`）：Core 配对和只读初始化不再创建空会话；首次用户主动发送时才创建。
- PR #63（合并提交 `0705c6928718b3231c6f32e1937a4e5796a4aa17`）：新页面初始化恢复当前 active conversation 最近 100 条历史；提交阶段明确拒绝的 4xx 标记 `not-executed`；幂等冲突、408、网络/5xx 继续保持不确定；状态查询 404 仍然是 unknown；UI 展示具体失败代码与原因。
- PR #62 / #63 均通过架构检查、单元测试、类型检查与构建。

### 尚待真实设备验收

- 新代码已发布镜像 `ghcr.io/banmuxing/guifen-web-satellite:sha-0705c69`，Digest `sha256:a19b104d8912e94d804651ef13fa9e6bce3528c3455ce7331068414978f260a0`；尚未确认部署到 Unraid。
- 需验证刷新后最近 100 条历史是否正确恢复且不重复，配对阶段不创建空会话。
- 需验证 401/403、404、422、429 的用户提示和 FIFO 终结行为，以及 408/幂等冲突/状态查询 404 不会被误判为未执行。
- Core pending 本地容量仍为 8；超出时整批 fail-closed。需真实设备压力与 Core 重启恢复验收。

---

## 2026-12-17：A2 最终专项审查与生产部署核验

本节为当前 A2 状态记录，优先于本文较早日期的发布/部署待办描述。

### 代码与回归覆盖

- 运行时代码基线仍为 PR #63 合并提交 `0705c6928718b3231c6f32e1937a4e5796a4aa17`；本次最终专项补充只增加测试，不改变运行时代码。
- `CoreBackendAdapter` 提交阶段明确拒绝测试现已逐项覆盖 HTTP 400、401、403、404、405、413、415、422、429，以及 `DIALOGUE_CONVERSATION_ARCHIVED`；HTTP 408、网络/服务端异常、幂等冲突仍单独验证为结果未知，不自动重发。状态查询 404 继续保持 unknown。
- 新增 `CoreApiClient.getMessages()` 请求契约测试，覆盖 conversation ID URL 编码、默认/指定 page size、beforeSequence 游标、GET、credentials、no-store 与无请求体。
- 新增 `BackendSessionController` 历史回调集成测试，验证 Core 返回的历史记录能传递到主机层回调。
- 主页面 `App.vue` 已将失败 code/message 显示到状态栏；当前自动化以 Adapter 的事件分类和 Session 的历史回调为覆盖边界，尚未建立完整浏览器组件渲染测试。
- PR #71 已合并（合并提交 `8ebe99b3f2ead9ece3400137c2182fa4fb31ea51`）；GitHub Actions `Validate Web Satellite` 全部成功，架构边界检查、单元测试、TypeScript 检查和生产构建均通过。工作流 run：`49985112368`。

### Unraid 生产部署（用户于 2026-12-17 实际核验）

- Caddy 实际流量入口容器：`guifen-web-satellite-test`。
- 运行镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-0705c69`。
- 容器 Image ID：`sha256:32cfd30b784665a3aee33869227deec1cfa7b7bda819bf8c456f83c594829a1d`。
- 实际 RepoDigest：`ghcr.io/banmuxing/guifen-web-satellite@sha256:a19b104d8912e94d804651ef13fa9e6bce3528c3455ce7331068414978f260a0`，与已发布镜像 Digest 完全一致。
- 容器状态 `running`，本机首页 `http://127.0.0.1:8078/` 返回 HTTP 200。
- 经 Satellite 代理访问 `/core/v1/connectivity` 返回 HTTP 200，Core 报告 `reachable`、API v1。
- 用户确认浏览器刷新后仍显示 Core 已连接。

以上证明新镜像已部署，首页、代理连通性和刷新后配对连接通过设备验收；**不代表真实对话、历史记录恢复、pending turn 故障恢复或 Core 重启恢复已验收**。当前生产对话/消息/model invocation 仍为 0，历史恢复尚无真实历史样本可供验证。

### 尚未完成的设备验收

- 在未来经用户单独授权的正式对话阶段，验证真实历史记录刷新恢复和多轮消息显示。
- 验证 pending request 刷新恢复、原 requestId 保持、Core 重启后恢复以及网络中断行为。
- 验证超过本地待处理容量 8 条时整批 fail-closed 的实际界面提示；不擅自扩容。
- 当前不激活 Identity V3、不启动正式对话、不调用模型、不写入真实 Memory，不扩大设备 Scope。




---

## 2026-12-17：A4 前置审查补充（最新）

### Core 相关恢复链路审查

- CoreBackendAdapter 初始化按固定快照分页读取所有 pending turns，按 requestId 去重；超过 1,000 条扫描上限、游标异常、快照变化、数据不完整时显式失败关闭。
- 历史恢复读取 active conversation 最近 100 条消息；API 请求契约、Adapter 历史映射和 BackendSession 回调已有自动化覆盖。完整浏览器 UI 渲染尚未测试；生产数据库当前无真实历史样本。
- CorrelatedMessageDeliveryManager 恢复原 requestId，不重新生成 requestId；先恢复最早请求，只有匹配终态才能释放 FIFO；unknown/indeterminate 保持阻塞，不自动重发。
- pending 恢复本地容量仍为 8；超过容量整批回滚并设置 recoveryIncomplete，后续新消息暂停，不做部分恢复、不擅自扩容。
- 自动化测试覆盖 12 条恢复顺序与 requestId 去重、容量溢出 fail-closed、恢复状态 unknown、连接中断和恢复失败阻塞。真实设备重启/断网/超过 8 条压力验收仍未完成。

### Core 侧新增发现

Core invocation claim guard 原先未将更早的 `indeterminate` turn 纳入 FIFO 屏障。Core PR #79 已修复并通过 Core Service CI run `49987497561`；PR #80 补充 Core 启动恢复到 HTTP 查询的集成测试，Core Service CI run `49987852542` 成功。两个 PR 均已合并：#79 合并提交 `932b57974067f8c2358f2aa37f9d8e123045d5bf`，#80 合并提交 `38e31b862362d3d558f6aeeac41febcd6216bee`；Satellite 代码没有因此修改。

### 当前验收边界

Satellite 当前生产镜像仍为 `sha-0705c69`，本轮未发布或部署新镜像。未激活 Identity V3、未调用模型、未进行正式对话、未写入真实 Memory、未修改 Caddy/Nginx。自动化测试通过不等于真实设备验收通过。


---

## 2026-12-17：A4 真实设备对话与 Core 重启恢复验收（最新）

本节覆盖本文早期“Identity 未激活、生产无对话、Core 重启未验收”等历史状态；历史记录保留用于追溯。

### 已完成的真实设备验收

- Core Identity V3 已在用户明确授权后正式激活；当前 active version 为 V3，SHA-256 与冻结基线一致。
- 用户通过 Satellite 完成同一会话三轮正式文字交流。Core 记录三条 completed turns、六条消息，消息 `sequence_no` 连续为 1–6；三次模型调用全部 completed，均使用 Identity V3。
- 用户刷新浏览器后确认三轮历史完整显示，连接正常。这是首次有真实历史样本的页面刷新恢复验收。
- 用户明确授权一次 Core 正常容器重启。重启后 Core 为 running/healthy，`/health/ready` HTTP 200，Satellite `/core/v1/connectivity` HTTP 200/reachable；数据库完整性、V3、三轮对话、六条消息和三次模型调用均通过只读复核。
- 本次正常重启前无未完成 dialogue turn 或 model invocation。重启恢复验证不覆盖正在执行请求、异常崩溃、网络中断或 indeterminate 请求故障注入。

### 当前未完成的 Satellite 真实验收

1. 真实语音轮次经 Core 的完整消息交付与连续语音交互。
2. 网络中断后恢复、pending request 页面刷新/重建及原 requestId 续接的真实设备故障验收。
3. 超过本地恢复容量 8 条时整批 fail-closed 的真实界面与恢复验收；不擅自扩容。
4. 语音 FIFO、ASR 乱序、TTS 打断和声纹身份验证。
5. 完整浏览器组件级历史/错误状态渲染自动化覆盖（当前已有 API、Adapter、Session 回调层测试，真实历史页面显示已由用户验收一次）。

### 当前边界

- 当前生产 Satellite 镜像仍为 `ghcr.io/banmuxing/guifen-web-satellite:sha-0705c69`，Digest `sha256:a19b104d8912e94d804651ef13fa9e6bce3528c3455ce7331068414978f260a0`；本次验收没有修改 Satellite 运行时代码或镜像。
- Core 正常重启恢复通过，不等于 Satellite 的网络中断/异常请求恢复已通过。
- 不在当前稳定生产会话上主动制造故障；FIFO 异常恢复、容量边界和断网场景优先在隔离环境完成自动化与端到端测试。
- 本次没有进行新的模型调用、Memory 写入、MCP/外部工具操作、权限扩大，也没有修改 Caddy/Nginx。


---

## 2026-12-17：FIFO 与异常恢复专项自动化验收补强（最新）

### 已完成并合并

- Satellite PR #91：针对 Core 模式实际配置 maxPendingMessages=8，新增 9 条恢复请求的边界测试；验证整批不恢复、零派发、recoveryIncomplete=true、新消息被拒绝。Validate CI run 49999451272 成功。
- Satellite PR #92：待恢复快照增加运行时结构与一致性校验。仅接受 accepted、processing、indeterminate；校验 requestId、turn/message 关联、sequenceNo 与原始文本；同 requestId 的内容或状态冲突时初始化失败关闭。Validate CI run 49999737636 成功。
- Core PR #90 增加跨启动恢复 HTTP 集成覆盖：pending invocation 恢复成 indeterminate；同 requestId 重放多次不触发模型调用；后续 accepted 请求不能越过前序 indeterminate。Core CI run 49999584487 成功，含 Docker 构建和持久化卷 Smoke Test。

### 当前真实验收边界

- Core 正常容器重启、健康检查、Satellite 连通性、三轮历史刷新恢复：生产设备验收通过。
- 异常崩溃、网络中断、运行中模型请求中断后的真实恢复：未进行生产故障注入。
- 超过 8 条 backlog 的真实浏览器 UI 呈现：未验收；自动化已证明不会部分恢复或派发。
- 当前 Satellite 生产镜像仍为 sha-0705c69，本轮测试合并没有发布/部署新 Satellite 镜像。
- Core 生产镜像仍为 sha-932b579...。测试合并没有要求更新生产容器。
- 不改变 Core/Nestor 架构边界，不提高容量限制，不触碰 Caddy/Nginx、生产数据库、Memory、Identity 或设备权限。

后续若要验证真实异常恢复，应先建立隔离测试环境，使用临时数据库、测试身份和可控 fake model transport；生产故障演练另行授权。


---

## 2026-12-17：FIFO 与异常恢复专项最新状态

- PR #91 已合并：固定 Core 会话本地 pending 容量为 8；恢复 9 条时整批 fail-closed，不恢复前 8 条、不派发请求，并拒绝新 enqueue。Validate CI run `49999451272` 成功。
- PR #92 已合并：恢复快照逐条校验 turn/request/message 关联、状态、sequenceNo 和内容；非法记录及相同 requestId 内容/状态冲突整批拒绝。Validate CI run `49999737636` 成功。
- PR #95 已合并：同步 FIFO 容量边界和恢复快照校验文档；Validate CI run `50000075618` 成功。
- Core PR #90 已补齐 HTTP 集成测试：Core 启动恢复为 indeterminate 后，同 requestId 重放不重复调用模型，后续请求受 FIFO 屏障阻止；Core CI run `49999584487` 成功。
- 生产 Satellite 仍运行用户已部署并核验的 `sha-0705c69`；本轮未发布或部署新镜像。

### 仍未完成的设备级验收

- 真实浏览器面对 9 条 pending backlog 时的整批暂停提示、恢复按钮/重试行为和无部分呈现。
- 隔离环境真实进程终止、运行中请求中断、Core/Satellite 网络断开与恢复。
- 生产正常 Core 重启已通过，但重启前无未完成请求；不能据此宣称异常请求恢复通过。

后续先在独立测试环境（临时 Core/Satellite、临时 SQLite、fake model transport）进行可控演练，不连接生产凭证或真实模型。当前本地容量保持 8，不因测试失败而擅自扩容。


---

## 2026-12-17：恢复不完整状态安全保护专项收尾

- 本专项代码、CI、镜像发布与隔离浏览器验收均已完成；详见[专项验收记录](docs/recovery-incomplete-browser-acceptance-2026-12-17.md)。
- PR #110/#111 已合并；最新 Satellite 镜像为 `ghcr.io/banmuxing/guifen-web-satellite:sha-f50632a`。
- 隔离测试栈 9 条 dummy pending 请求保持原样；浏览器确认恢复告警、自主监听禁用、手动录音禁用样式及说明均符合预期，且没有启动音频。
- **生产部署状态：** 最新镜像尚未部署到生产 Satellite；生产 Core、SQLite、Caddy、反向代理和设备权限均未因本专项变更。
- 生产部署与生产环境故障注入仍是独立授权事项，不属于本次专项完成定义。


## 2026-12-17：阶段 A1 Satellite 独立聊天面板

- 将消息区、消息交付告警/队列状态和输入框组合为独立聊天面板；连接、设备和语音状态仍在上方独立区域。
- 聊天消息区在面板内部滚动，输入区固定在面板底部；移动端使用独立尺寸规则。
- 不改 Core API、BackendAdapter、音频采集、ASR/TTS、设备 Scope 或生产配置。
- 自动化增加聊天面板结构、滚动区域和连接区分离检查；真实桌面/手机体验仍需用户验收。


## 2026-12-17：Satellite 统一交互状态可视化

- 在独立聊天面板标题区增加统一实时状态：已就绪、等待配对、正在连接、正在聆听、正在识别、正在思考、正在说话、识别完成、需要处理。
- 状态直接由现有连接、音频、ASR、TTS 和消息交付状态派生，不新增第二套运行状态，不改变音频与消息调度。
- 聆听、识别、思考和播报使用轻量动态提示；遵循系统减少动态效果偏好，并保留屏幕阅读器状态播报。
- Core 浏览器诊断默认收起，仅在连接检查失败时自动展开；详细诊断仍可手动查看。
- 本次仅调整 Satellite 展示层，不改变 Core API、配对权限、Nestor/Core Adapter、ASR/TTS Provider、音频处理或生产部署配置。


## 2026-12-17：Satellite 与 Core 统一浅薰衣草紫视觉主题

- Satellite 页面由深色主题调整为与 Core 管理中心一致的浅薰衣草紫方向：浅色页面背景、白色内容卡片、浅紫辅助面、深色标题和紫色主要交互。
- 聊天气泡、配对区、麦克风区、输入控件和统一交互状态同步调整；成功、警告和错误仍使用独立语义色，保证状态辨识度。
- 本次仅修改 Satellite CSS 展示层，不改变连接、配对、消息交付、音频采集、ASR/TTS 或 Core 权限行为。
- 保留移动端布局、减少动态效果偏好和屏幕阅读器状态播报。


### 2026-12-17 Core 恢复容量修正

- 用户隔离验收观察到 9 条 Core 待恢复请求，原 Core Satellite 本地容量为 8，触发安全停止。
- Core 会话的有界 pending 容量调整为 32；恢复保持原 requestId、原文本和 FIFO 顺序，恢复阶段不创建新请求、不自动重发。
- Nestor legacy 队列容量保持 8；Core 数据库、权限、幂等与请求状态语义均未改变。
- 9 条恢复专项测试已同步更新；正式镜像发布与用户现场验收待完成。


## 2026-12-18：Satellite 独立终端与聊天工作区

- 主导航将 Satellite 分为独立的“终端”和“聊天”工作区；切换工作区不重新配对、不重建 BackendSession、不重启麦克风或唤醒服务。
- 终端工作区集中展示 Core/Nestor 连接、设备身份、配对、语音开关、自主监听、麦克风和录音诊断；不再显示聊天记录与输入框。
- 聊天工作区采用简洁会话式布局：左侧最近聊天与“新建聊天”，右侧消息记录、交付状态和固定输入区。
- Core 多会话直接使用既有公开 API：会话列表、创建会话、指定会话消息历史；新建会话由用户主动触发，切换时读取服务端历史。
- 会话切换/新建在当前消息队列、未知结果、录音、ASR 或播报尚未结束时禁用，避免将后续内容误投递到另一个会话。
- 当前 Core 公开 API 没有会话重命名、删除/归档的设备端接口；本轮不展示伪造按钮，也不改 Core。
- Nestor 兼容模式保留单会话聊天能力；多会话功能提示需选择 Core。
- 本轮只修改 Satellite，不改 Core、数据库、设备权限、Caddy/Nginx 或生产部署。

## 2026-12-20：Core 恢复会话归属防护

- 恢复记录保留 Core 的 conversationId、turnId 和原始 sequenceNo；历史消息保留 messageId，供 UI 使用稳定身份。
- 当前仍是单一全局关联 FIFO，但每条恢复请求保留原始 conversationId，并按该会话提交；多个会话可安全串行恢复。
- 回复携带会话归属，当前聊天不会显示/播报其他会话的回复；Core 历史是最终依据。
- 这不等于每会话独立并行队列。持久化 Outbox 与 Core disposition API 仍需后续实现和验收。


## 2026-12-20：Core 多会话请求恢复与回复路由

- 恢复记录保留 Core 的 conversationId、turnId 和原始 sequenceNo；历史消息保留 messageId 和 turnId。
- 多个会话的 pending 请求可以进入一个有界全局 FIFO，但每条请求都携带原始 conversationId 提交给 Core，不再依赖当前聊天窗口。
- 回复携带会话归属；当前打开的聊天只显示本会话回复，其他会话的回复留在 Core 历史中，切换过去后读取。
- 若恢复时历史快照已包含该 Turn 的助手消息，通过 turnId 去重，避免再次追加。
- 当前仍是全局串行队列，尚非每会话独立并行队列；浏览器本地 Outbox 与 Core disposition API 已在阶段 A 扩展中实现，仍需真实浏览器/多设备故障场景验收。

### 30.3 从终端状态页处置旧交付阻塞

Core 模式下，结果未知的旧请求不会被自动删除或重新提交。终端状态页与聊天页都提供明确的“放弃等待，继续交流”入口；用户确认后，Satellite 调用 Core 的正式 delivery disposition API，Core 持久化审计记录，再解除本终端 FIFO 阻塞。刷新后由 Core 返回的 disposition 恢复为已处置状态，不会再次阻塞，也不会把原 Turn 改写成 completed/failed。

已明确失败且未执行的请求使用“跳过”处置；失败记录仍留在有界本地历史中。此操作不重试原 requestId。历史消息恢复与 Outbox 交付恢复仍是两条独立路径：恢复聊天历史不会重新提交旧请求。

## Conversation history and uncertain delivery

Core is authoritative for conversation history and turn ordering. Satellite's browser Outbox is only a bounded transport journal; it is not a second conversation store and it never automatically resubmits an uncertain request.

A valid old request whose result is unknown remains visible and auditable, but it no longer locks the whole chat. New user messages receive independent request IDs and can continue to Core. Core serializes model execution per conversation so requests from the same conversation build context and commit assistant replies in order. A status query remains read-only; an explicit abandon action is retained for audit but is not required to continue chatting.

A corrupt or incompletely restored Outbox still fails closed, because the terminal cannot safely infer which local requests may have reached Core. This integrity safeguard is separate from an ordinary uncertain request.

See [Conversation history and delivery state are independent](docs/conversation-history-delivery-decoupling-2026-12-20.md) for the invariants and implementation boundary.

