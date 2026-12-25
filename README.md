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

## 3. 当前开发状态（2026-12-21）

> 本节是当前状态的唯一摘要，以 `satellite/main` 实际代码、合并记录、CI 和已确认的设备验收为准。下方按日期排列的 2026-12-17 至 2026-12-20 条目保留为历史记录；其中旧的待办、容量和发布状态不再代表当前状态。

### 当前代码与发布基线

- 主分支：`satellite/main`
- 当前合并提交：`d642e4bb35f9da2b43dfd2d89417b1cc66eea4e9`
- 已发布镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-d642e4b`
- 同步滚动标签：`ghcr.io/banmuxing/guifen-web-satellite:satellite-edge`
- 镜像 Digest：`sha256:a7b5f250bad6ab84ae27a0b9f34b0710e9f87172bfa4387bc7a0fe0a53ae5c63`
- 合并后 CI：Validate Web Satellite run `50811981092` 成功；Docker 发布 run `50811981066` 成功。
- PR #221（不确定请求提示关闭/重新查看）与 PR #222（关闭状态按稳定 requestId 持久化）均已合并。
- **部署边界：** 镜像已推送 GHCR；这不代表用户 Unraid 上的测试或生产容器已更新。本 README 不把镜像发布等同于设备部署。

### 已完成的主要能力

- 阶段 6.5、7.1–7.6、8.1–8.5：浏览器音频控制器职责、生命周期、音频输入处理及相关设备验收已完成。
- 阶段 9.1：播报期间有效插话判定已有代码、自动化和设备验收；语气词/咳嗽等无效候选不会错误终止播报，有效短指令可打断并进入识别链路。
- Core 配对与只读初始化：配对/认证不再自动创建空 conversation；首次用户主动发送时才创建会话（PR #62）。
- Core 历史与错误处理：刷新时读取当前会话最近 100 条消息；提交阶段明确拒绝与结果未知分开分类，状态查询 404 保持 unknown；UI 显示具体错误代码和原因（PR #63 及后续测试补强）。
- Core pending 恢复：完整分页读取固定快照、按原 requestId 去重、保留 conversationId/turnId/sequenceNo；超过安全容量、快照不一致或 Outbox 无法完整读取时整批 fail-closed。
- 消息交付：文字输入与 finalized ASR 轮次共用所选后台会话和有界 FIFO；旧 uncertain 请求保留原 requestId，只做只读状态核对，不自动重发；一个旧请求的不确定状态不再成为整段聊天的全局锁。
- 多会话工作区：终端与聊天分离；支持 Core 会话列表、新建、切换及历史读取；恢复请求保留原会话归属，回复不会误显示/播报到另一个聊天。
- Core 正式文字链路已有真实设备验收：Identity V3 已在用户授权后激活；同一会话三轮文字交互、六条消息及连续 sequence_no 通过只读复核；浏览器刷新后历史完整显示；一次正常 Core 容器重启后健康检查、数据库与既有对话记录复核通过。
- 不确定请求提示（PR #221/#222）：每条提示可单独关闭；关闭偏好保存在独立浏览器 localStorage 键中，优先以 Core 原始 requestId 为键，缺少 requestId 时才回退到本地 messageId；最多保留 32 个隐藏键。底部可展开“已隐藏请求提示”，查看请求内容、状态和 requestId，并重新显示仍处于 uncertain 的提示。

### 不确定请求提示的当前行为边界

- 关闭按钮只改变 Satellite 的显示状态，不调用 Core，不删除本地 Outbox，不放弃等待，不改变请求状态，也不取消或重新提交请求。
- 关闭偏好与交付 Outbox 分开存储；刷新后按原 requestId 匹配，因此 Core 恢复时即使 Satellite 重建了本地 messageId，关闭状态仍可保持。
- “重新查看/重新显示提示”只恢复界面提示；“查询 Core 原请求状态”仍是只读查询。
- 已明确失败且未执行的请求仍使用既有的明确跳过处置；不确定请求绝不提供自动重试。
- 当前 UI 不提供“放弃等待”按钮。不要把关闭提示描述为 abandon/disposition，也不要把隐藏描述为请求已经解决。

### 当前限制与真实验收边界

- Nestor 0.7.0 仍属于 `legacy-uncorrelated`，不提供严格的 requestId 回复关联；兼容模式必须保持单飞 FIFO，不能宣称具备 Core 的请求级关联能力。
- Core 当前使用 requestId、幂等提交和 REST 状态查询；`eventResume=false`，不能宣称完整 Backend Protocol v1 conformance 或完整流式事件续接。
- Core 新消息本地交付队列上限为 32（`maxPendingMessages`，统计 queued/sending/waiting-reply）；请求恢复/关联追踪总容量为 128（`maxTrackedRequests`，已占用的 Outbox 请求也会占用名额）。恢复批次超过剩余追踪容量时整批 fail-closed。Nestor legacy 单飞 FIFO 保持独立，队列上限为 8。
- 已验收正常 Core 重启，不等于异常崩溃、运行中模型请求被中断、Satellite/Core 网络断开后的真实设备故障注入已通过。
- 语音端到端链路仍需在隔离环境和真实设备中继续验证：Core 语音轮次、连续语音 FIFO、ASR 乱序、断网恢复及 TTS 插话组合场景。
- 当前新增的“关闭/重新查看”有源码契约自动化测试并经过 CI；完整浏览器 DOM/E2E 组件级测试仍可继续补强。CI 成功不等于所有浏览器、手机和硬件组合均已验收。

## 4. 当前主链路与 Core 集成边界

- App 通过 `BackendSessionController` 显式选择 Nestor 或 Core；没有自动回退，也不会双发。
- Core 模式使用 `CoreBackendAdapter → CoreApiClient → /core/v1`；Nestor 模式保留 legacy adapter。
- 文字输入和 finalized ASR 语音轮次进入同一个所选后台会话；Core 恢复请求始终携带原 conversationId 和 requestId。
- Core 当前使用 `idempotency=true`、`statusQuery=true`、`eventResume=false`；不能宣称完整 Backend Protocol v1 conformance。
- pending 请求发现、完整快照分页、页面重载后的原 requestId 重建、accepted 请求安全续接、processing/indeterminate 只读查询、失败状态分类及本地 Outbox 完整性保护均已实现并通过自动化。
- Caddy 与用户现有反向代理部署不属于本分支自动变更范围；Satellite 容器内部 Nginx 与外层反代必须区分。

## 5. 下一步工作顺序

1. 在隔离环境继续做异常恢复故障注入：运行中请求期间刷新、Satellite/Core 断网、Core 异常退出后恢复；核对原 requestId、幂等和无重复执行。
2. 对两个不同边界分别验收：新消息队列 32 条可接收、33 条拒绝入队；请求恢复追踪容量 128 条可完整恢复、129 条整批 fail-closed（若本地 Outbox 已占用名额，则按剩余容量计算）。同时验证无部分恢复、无自动派发和错误提示。
3. 补强浏览器组件/E2E 测试：多会话切换与回复路由、历史恢复去重、不确定提示关闭/刷新后保持/重新查看，以及失败和 recoveryIncomplete 状态优先级。
4. 完成 Core 语音真实链路验收：finalized ASR、连续语音 FIFO、ASR 乱序、断网恢复、TTS 播报与有效插话；不把单项音频模块通过等同于完整语音对话通过。
5. 在隔离多终端环境验证同一身份下不同终端的会话归属、独立 Outbox 与请求恢复；再评估 Android、ESP32、摄像头/视觉和桌面机器人终端。

## 6. 架构与能力边界



### 语音能力中心

- Satellite 提供按终端保存的 ASR / TTS / VAD 配置；Provider 仍通过既有接口装配，不把模型 SDK 或密钥带入前端。
- ASR 支持 Faster-Whisper 回退、SenseVoice Small（FunASR GGUF）和自定义 OpenAI 兼容 Provider；浏览器录音在本地转换为 SenseVoice 支持的 WAV，再通过 Satellite 同源代理连接 Windows 语音主机 9001。
- TTS 支持 Edge-TTS 与 OpenAI Audio Speech 兼容 Provider，并可选择 MP3/WAV；Qwen 等服务按真实接口选择响应格式。
- RMS 候选分段与 Sherpa Silero 人声确认参数可配置；Sherpaw KWS 保持独立。配置生效需要在音频交互空闲时刷新当前终端。
- 配置存储在当前浏览器终端，不代表跨设备同步或 Core 云端权威配置；界面不会将“已选择”伪装为服务在线。
- SenseVoice Windows HTTP 启动器：`tools/windows/start-sensevoice-http.ps1`；只允许 Unraid 主机访问，不要把 9001 直接暴露公网。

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
- 已明确失败且未执行的消息按既有规则由用户跳过/处置；uncertain 请求保留原 requestId 并只做只读状态核对，不自动重试，也不阻断无关的新 requestId。

## 7. 重要设计文档

- [总体架构](docs/architecture.md)
- [Backend Protocol v1 一致性规格](docs/backend-protocol-v1-conformance.md)
- [语音能力中心设计与配置边界](docs/voice-capability-center.md)
- [SenseVoice Windows HTTP 服务启动器](tools/windows/start-sensevoice-http.ps1)
- [用户语音轮次与消息交付](docs/user-turn-and-message-delivery.md)
- [Core 浏览器连接与设备配对故障复盘（2026-12-16）](docs/incidents/core-browser-fetch-and-device-pairing-2026-12-16.md)

## 8. 当前分支与发布纪律

- Satellite 长期开发主线：`satellite/main`。
- 历史 PR #9 已关闭、未合并；旧 head/base 分支已清理，不得把其内容描述为当前主线代码。
- 当前主线基线为 `d642e4bb35f9da2b43dfd2d89417b1cc66eea4e9`；Core 三轮文字对话、六条消息、历史刷新和一次正常 Core 重启已有真实设备验收。异常崩溃/断网故障注入、完整 Core 语音端到端及跨设备组合仍未全部验收，不要把自动化通过扩大解释为所有设备场景通过。
- 每个开发提交应运行架构边界检查、单元测试、TypeScript 和生产构建；适用时执行 Docker 构建/Smoke Test。
- 最新已发布镜像为 `sha-d642e4b`，Digest 为 `sha256:a7b5f250bad6ab84ae27a0b9f34b0710e9f87172bfa4387bc7a0fe0a53ae5c63`；CI run `50811981092` 与镜像发布 run `50811981066` 均成功。镜像已发布不代表 Unraid 已部署；SHA 镜像与正式 Release 分开记录。
- 不修改 Core 分支代码，不改变用户 Caddy 网络与现有反向代理配置。

---

详细历史阶段记录已保存在 [归档 README](docs/archive/README-before-satellite-entrypoint-2026-12-15.md)。历史记录用于追溯；如与本 README 的当前状态冲突，以最新代码、CI、PR 和用户设备验收证据为准。


## Core 管理中心与配对体验

设备创建和授权由 Core 局域网管理中心统一完成：`http://<Unraid-LAN-IP>:8788/admin`。管理员在 Core 中选择 Principal、设备名称与 scopes，生成五分钟有效的一次性配对码；Satellite 只负责输入配对码、兑换设备凭证、展示本终端授权状态和退出撤销本设备凭证。浏览器不再要求用户通过 Unraid CLI 生成配对码。

Satellite 在 Core 认证网络请求失败时，会额外调用不含敏感信息的 `GET /core/v1/connectivity` 进行诊断：若探测也失败，界面提示 Core/同源代理链路不可达；若探测成功，则提示 Core 可达但认证请求异常。诊断不读取或暴露设备 Cookie。

**2026-12-16 设备验收补充：** “书房”设备已由 Core 管理中心确认为有效，具备 `dialogue:read`、`dialogue:write`；Satellite 当前终端 ID 为 `guifen-web-abc6e6a8-f30c-4dac-954d-dddaed27bf0e`。刷新后连接保持。Core 模式首次消息被拒绝，当前代码显示 Identity 未激活时应返回 `409 IDENTITY_NOT_ACTIVE`；具体那次请求的原始响应未留存，正式对话尚未验收。

**历史代码审查记录（已修复）：** 曾发现 `CoreBackendAdapter.initialize()` 会在设备认证后自动创建空 conversation；该问题已由 PR #62 修复，当前只有用户首次主动发送时才创建会话。

Correlated Core request recovery now uses complete, snapshot-based FIFO pagination with fail-closed local capacity handling. See [the recovery contract](docs/correlated-pending-fifo-recovery-2026-12-16.md).


## 历史阶段记录（2026-12-17 至 2026-12-20）

以下条目按当时提交和验收情况保留，供追溯历史。若其中的分支基线、pending 容量、Identity 状态、待办或镜像版本与上方 2026-12-21 当前摘要冲突，以当前摘要和最新代码为准。

### 2026-12-17 A1 状态校准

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

### 历史设计：旧交付阻塞的处置入口（已由后续 UI 行为更新）

早期版本曾提供“放弃等待，继续交流”的显式 disposition 入口；该入口不等同于关闭提示。当前 Satellite 聊天 UI 不再提供放弃等待按钮：Core uncertain 请求保留原 requestId 和审计状态，用户可以只查询原请求状态，也可以单独隐藏提示。隐藏提示不调用 disposition API，不改变 Core 状态、不解除或删除请求，也不会重新提交请求。

已明确失败且未执行的请求仍使用“跳过”处置；此操作不重试原 requestId。历史消息恢复与 Outbox 交付恢复仍是两条独立路径：恢复聊天历史不会重新提交旧请求。

## Conversation history and uncertain delivery

Core is authoritative for conversation history, message identity, request execution state and turn ordering. Satellite's browser Outbox is a bounded transport journal, not a second conversation database; it never automatically resubmits an uncertain request.

A valid uncertain request retains its original requestId and audit history, but it does not lock unrelated new messages. A read-only status query may reconcile the original request. The current chat UI does not expose an abandon action. Its per-request close control only hides the warning: the dismissal preference is stored separately in browser localStorage, keyed by the stable Core requestId (falling back to the local messageId only for uncorrelated transports). The expandable hidden-notice shelf can show the request text, state and requestId again; restoring a notice changes presentation only.

Closing or restoring a notice never cancels, abandons, resolves, deletes or resubmits the request. A corrupt or incompletely restored Outbox still fails closed because the terminal cannot safely infer which local intents may have reached Core. This integrity safeguard is separate from an ordinary uncertain request.

See [Conversation history and delivery state are independent](docs/conversation-history-delivery-decoupling-2026-12-20.md) for the invariants and implementation boundary.



---

## 2026-12-22：阶段1可靠性加固补充

- PR [#225](https://github.com/banmuxing/guifen-web-satellite/pull/225) 已合并：Satellite CI 增加高危依赖审计；Docker 镜像发布前独立执行架构检查、单元测试、类型检查和生产构建。
- PR [#227](https://github.com/banmuxing/guifen-web-satellite/pull/227) 已合并：直接覆盖浏览器 Outbox 132 条上限，133 条保存或恢复均 fail-closed。
- 现有 Core 交付边界保持分离：待发送队列 32、请求恢复追踪 128、持久化 Outbox 132；恢复溢出不部分恢复、不自动重发。
- CI 通过不代表生产 Satellite 镜像已更新。本轮工作流与测试改动没有要求部署 Unraid 或修改 Caddy。
- 详细记录见 [阶段1可靠性加固验收](https://github.com/banmuxing/guifen-web-satellite/blob/core/main/docs/stage1-reliability-hardening-2026-12-22.md)。

## 2026-12-22 Core 多终端会话选择与标题

- Core 的会话列表和历史仍按 Principal 共享；不同浏览器的当前会话选择改为按稳定终端 ID 分别保存在各自 localStorage 中。
- 页面重连时优先恢复该终端上次选择的会话；若记录失效，则回退到 Core 当前可用会话。
- 会话标题由 Core 根据第一条用户消息生成；手动重命名经 Core API 持久化，因此其他终端会看到同一标题。
- **代码状态：** PR [#236](https://github.com/banmuxing/guifen-web-satellite/pull/236) 已合入 `satellite/main`；合并提交 `7f876da1212040a90eeb4a95c33ad9a40770dc66`。
- **验收状态：** Satellite PR CI #50991591729、合并后验证 #50991976462 均通过。
- **镜像发布：** `ghcr.io/banmuxing/guifen-web-satellite:sha-7f876da` 与 `satellite-edge` 已推送；digest `sha256:5a4b58f871d4c6a2dd944bc0814d7573ee8373bf214a3511dcf3ded73a491f46`。
- **生产边界：** 生产 Satellite 容器尚未更新；镜像发布不等于 Unraid 部署。


## 2026-12-22：终端当前会话选择持久化

Satellite 继续共享 Core Principal 级会话历史，但每个浏览器终端独立保存当前打开的 conversationId。CoreBackendAdapter 会在终端恢复已保存选择、显式创建/切换和首次消息延迟创建时通知页面，页面按 terminal/device ID 持久化选择。详见 [终端当前会话选择验收记录](docs/satellite-terminal-conversation-selection-2026-12-22.md)。
