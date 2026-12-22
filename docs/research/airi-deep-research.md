# AIRI 深度研究报告

- **研究对象：** [moeru-ai/airi](https://github.com/moeru-ai/airi)
- **研究日期：** 2026-12-22
- **研究版本基线：** `main` 分支；HEAD `15ccd04a7ffe50ff94c28d12e35b44c65c3453c4`（2026-12-21）
- **最近正式 Release：** `v0.16.2`（2026-12-15，非预发布）
- **仓库许可证：** MIT（仓库元数据及核心子包声明；具体复用仍须核对第三方依赖、模型和素材许可证）
- **研究状态：** 第一轮源码与架构深度研究完成；未在本地克隆构建、未运行应用、未执行性能/安全渗透测试。
- **结论等级：** 高价值架构参考；选择性复用设计；暂不引入 AIRI 作为桂芬儿运行时依赖。

> 本报告区分已从源码/官方文档确认的事实、研究判断和待验证事项。仓库持续变化，采用前必须重新核对目标 commit、依赖和许可证。

---

## 1. 执行摘要

AIRI 不是单一的 VTuber 聊天页面，而是围绕数字角色构建的 TypeScript Monorepo。它将多终端 Stage、共享 UI、Agent runtime、语音管线、角色模型渲染、插件协议、服务端模块通信和外部平台集成拆分为不同应用与包。

对桂芬儿最有价值的不是复制 AIRI 的整套架构，而是吸收它在以下方面的工程经验：

1. **角色表现与角色身份分离：** Character 共享合同与 Live2D/VRM/MMD 等渲染器分层，渲染器不拥有长期角色状态。
2. **语音生命周期统一建模：** AudioInput、Capture、Observer、Playback、SpeechInput、VoiceResponse 和 Turn interruption 各自拥有清晰生命周期。
3. **插件权限显式化：** 插件声明能力不等于获得授权；Host 根据请求与授权交集决定能力。
4. **控制面与数据面分离：** 配置、权限、路由与 UI 贡献不和高吞吐音视频流混为一谈。
5. **Agent 执行可追溯：** 对话轮次、模型决策轮、工具调用、工具结果和 continuation 分别建模；步骤上限不伪装成业务完成。
6. **异步任务和压缩保持边界：** Compact 不授予权限、不改变执行状态，也不把未验证结果变成已完成。

同时发现一个与桂芬儿路线明显不同的地方：AIRI 当前长期记忆的本地权威数据在客户端 IndexedDB，账户同步把记忆跨设备传播；Memory Alaya 仍处于 WIP。它不是桂芬儿所要求的“Core 单一权威记忆中枢”实现范本。

---

## 2. 仓库现状与成熟度

### 2.1 仓库元数据快照

截至本次检查：

| 项目 | 观察值 |
|---|---|
| 仓库 | `moeru-ai/airi` |
| 默认分支 | `main` |
| HEAD | `15ccd04a7ffe50ff94c28d12e35b44c65c3453c4` |
| HEAD 提交日期 | 2026-12-21 |
| 最近正式 Release | `v0.16.2`，2026-12-15 |
| 主语言 | TypeScript |
| 仓库许可证 | MIT |
| GitHub Stars（检查时） | 约 52.5k |
| Forks（检查时） | 约 5.3k |
| Open Issues（仓库元数据快照） | 337 |
| 仓库状态 | 未归档，近期仍有提交 |

Star、Fork 和 Issue 数量是检查时快照，不代表质量或安全等级。活跃开发既意味着项目持续进步，也意味着接口、依赖和行为可能快速变化。

### 2.2 技术栈

官方中文概览列出的主要技术包括：

- Vue 3、TypeScript、Vite
- Pinia、VueUse、UnoCSS、Vitest
- Electron 桌面端
- Capacitor 移动端
- pnpm Workspaces、Turborepo
- Eventa 事件通信、injeca 服务组合
- xsAI Provider/LLM 生态

根目录采用 pnpm workspace 与 Turbo 编排。仓库不是一个可直接复制的单体目录，而是多个应用、共享包、插件、集成和服务组成的工作区。

### 2.3 产品终端

| 终端 | 目录 | 定位 |
|---|---|---|
| Web Stage | `apps/stage-web` | 浏览器/PWA 交互入口 |
| Desktop Stage | `apps/stage-tamagotchi` | Electron 桌面常驻角色、聊天、语音和桌面工具 |
| Pocket Stage | `apps/stage-pocket` | Capacitor 移动端实验应用 |
| 共享 UI | `packages/stage-ui` 等 | 跨终端共享状态、组件和交互逻辑 |

Web、Desktop、Pocket 不是三套完全独立的产品逻辑，而是共享 Stage 能力、各自保留宿主特有能力。桌面端通过 Electron 主进程处理原生能力；移动端通过 Capacitor bridge 接入原生 WebSocket 等能力。

---

## 3. 总体架构拆解

AIRI 的主要目录职责可以概括为：

| 层 | 关键目录 | 职责 |
|---|---|---|
| 应用层 | `apps/stage-web`、`stage-tamagotchi`、`stage-pocket` | Web、桌面、移动终端 |
| 共享交互层 | `packages/stage-ui`、`stage-pages`、`stage-layouts` | 对话、设置、角色和交互状态 |
| Agent 层 | `packages/core-agent`、`packages/agents` | 调度、上下文、模型调用、工具轮次和事件 |
| Provider 层 | `packages/provider-inference` | 模型、推理、语音和 Provider 适配 |
| 角色层 | `packages/core-character`、`stage-ui-live2d`、`stage-ui-three` | 角色合同与具体渲染器 |
| 音频层 | `packages/audio`、`pipelines-audio`、`stream-kit` | 音频输入、检测、播放和流处理 |
| 插件层 | `packages/plugin-protocol`、`plugin-sdk`、`plugins/*` | 插件身份、权限、生命周期和扩展 |
| 服务通信层 | `packages/server-runtime`、`server-sdk`、`server-shared` | 已认证模块间事件通信 |
| 集成层 | `integrations/*`、`services/*` | Discord、Telegram、Minecraft、VS Code、Computer Use 等 |

**关键边界：** `server-runtime` 的 README 明确说明它负责在已认证模块之间路由 AIRI 协议事件，不负责聊天会话或模型执行。Agent runtime 与模块通信服务是不同职责，不应因为名字里都有 Core/Server 就混为一体。

---

## 4. Agent Runtime：最值得研究的后端设计

重点文件：

- [Core Agent README](https://github.com/moeru-ai/airi/blob/main/packages/core-agent/README.md)
- [Core Agent 导出入口](https://github.com/moeru-ai/airi/blob/main/packages/core-agent/src/index.ts)
- [Recipes / Automations / Memory ADR](https://github.com/moeru-ai/airi/blob/main/docs/ai/adr/2026-10-10-skills-automations-and-memory.md)

### 4.1 对话数据结构

AIRI 把对话建模为有序的 Conversation / Turn：

- UserTurn 保存用户内容。
- SystemTurn 区分系统指令、开发者指令和上下文数据。
- AssistantTurn 保存有序 Generation Rounds。
- 一个 Round 对应一次模型请求及其工具执行。
- 工具调用、工具结果、Provider call id 和 AIRI invocation id 分开记录。
- Provider continuation 保留各协议原生结构，不强行把 Responses API 数据改写成 Chat Completions 数组。

这能减少把“聊天消息”“模型请求”“工具调用”和“实际任务执行”混成一个模糊状态的问题。

### 4.2 步骤上限与任务完成分离

`StreamOptions.maxSteps` 默认 30，限制的是模型决策轮次，不是工具调用总数。达到上限后：

- 当前允许轮次中的工具调用仍会结算。
- AssistantTurn 保存 step-limit stopReason。
- 运行结果被标记为未验证目标状态。
- 后续可以基于已保存的工具回执继续。
- 不会因为达到上限就声称业务任务完成。

这条原则非常值得桂芬儿吸收：**模型停止生成、工具执行结束、用户请求完成、外部结果验证成功，是不同状态。**

### 4.3 重试策略

Core Agent 文档描述的重试边界较明确：

- 仅在尚未向调用者发出任何流事件之前，对 HTTP 408、429、5xx 做有限重试。
- 优先遵守 Retry-After；否则采用退避等待。
- 已经输出内容或执行工具之后发生的错误，不自动重放。
- 网络错误和其他状态码不按相同规则盲目重试。
- AbortSignal 可取消等待。

这与桂芬儿当前 requestId、幂等提交和不确定结果不自动重发的方向高度一致。

### 4.4 上下文压缩

AIRI 的 Compact 设计值得细读：

- Compact 默认关闭。
- 按每次模型请求投影后的消息和工具 Schema 估算上下文。
- 能拿到 Provider token count 时优先使用；否则使用本地估算。
- 背景压缩使用冻结前缀，避免正在生成的新轮次污染摘要输入。
- 对过期前缀、会话清理、Provider 变更和取消结果做 stale-result 检查。
- 保留工具身份、参数、执行回执、失败和待处理轮次。
- 压缩记录不包含授权，也不改变执行状态。
- 压缩不证明任务完成，不授予执行权限。

**对桂芬儿的借鉴：** 可以研究其结构化 Round、原生 continuation、上下文投影和压缩快照；但仍以 Core 当前审计账本为权威，不能让摘要替代原始执行证据。

---

## 5. 语音系统：AIRI 最具直接参考价值的部分

重点文件：

- [Audio Pipeline API](https://github.com/moeru-ai/airi/blob/main/docs/ai/specs/audio-pipeline-api.md)
- [Voice Plugin API](https://github.com/moeru-ai/airi/blob/main/docs/ai/specs/voice-plugin-api.md)
- [Audio Pipeline README](https://github.com/moeru-ai/airi/blob/main/packages/pipelines-audio/README.md)
- [Voice Controller](https://github.com/moeru-ai/airi/blob/main/packages/core-agent/src/voice/controller.ts)

### 5.1 分层职责

AIRI 将语音拆成两层：

**音频基础设施**
- AudioInput：共享实时音频源。
- Capture：录音区间及完成/取消。
- Observer：VAD、唤醒词、说话人等检测。
- Playback：播放队列和回执。
- Stream Kit：流生命周期和背压工具。

**对话语音控制**
- SpeechInput：一次被接受的语音输入。
- Transcript：识别文本和修订版本。
- VoiceResponse：某个对话 Turn 的语音输出。
- SpeechStream：按顺序提交和播放的语音片段。
- VoiceController：统一管理输入、响应、取消和打断。

AudioInput 第一个订阅者启动音频源，最后一个订阅者离开时关闭音频源；录音、转写和检测可以共享一个实时源。单个慢订阅者超过默认缓冲上限时只让该订阅者失败，不拖垮其他订阅者。

### 5.2 打断语义

AIRI 的打断不是简单停止一个播放器：

- 输入尝试有自己的 ID 和生命周期。
- 新输入可以按策略取消旧输入。
- 打断指定 TurnRef，而不是无差别停止所有声音。
- 响应关闭后保留 Turn key，阻止迟到的生产者重新打开已结束语音。
- 语音输出按预留顺序播放，不因 TTS 返回快慢而乱序。
- 技术取消、用户打断和已完成外部操作是不同事件。

### 5.3 插件扩展语音能力

Voice Plugin API 提供五类操作：

1. Subscribe：订阅原始或修正后的转写快照。
2. Wait：在独立生命周期任务里等待转写结束。
3. Publish：发布插件上下文或提出经过检查的转写修订。
4. Stop：停止单个任务、输入作用域或整个插件。
5. Control：在明确授权后取消输入或打断指定 Turn。

运行时负责调度、版本检查、取消和清理；插件负责模型、搜索、改写和自身资源释放。

**重要限制：** 文档明确写明语音插件 API 不提供字节数、任务数量或订阅数量配额；插件自己的内存和外部任务资源由插件负责。这是一个必须在桂芬儿独立评估的风险点，不能只学它的灵活性。

### 5.4 对桂芬儿的具体价值

优先借鉴：
- 统一音频源，避免录音、唤醒词、VAD 各自争抢麦克风。
- 每个输入、检测器、输出流有独立 AbortSignal 和生命周期。
- 明确 TurnRef 打断目标。
- 语音文本修订带 revision/evidence，防止迟到结果覆盖新输入。
- 播放回执与模型生成状态分离。
- 背压、慢订阅者隔离和资源清理。

不建议直接复制整套 Vue/Pinia 语音状态，因为桂芬儿需要跨 Web、Android、Windows、ESP32 的统一协议和 Core 侧语义。

---

## 6. 角色系统：身份合同与渲染器分离

重点文件：

- [Core Character](https://github.com/moeru-ai/airi/blob/main/packages/core-character/README.md)
- [Avatar Model Contract](https://github.com/moeru-ai/airi/blob/main/packages/core-character/src/avatar-model.ts)
- [Live2D Renderer](https://github.com/moeru-ai/airi/blob/main/packages/stage-ui-live2d/README.md)
- [Three / VRM Renderer](https://github.com/moeru-ai/airi/blob/main/packages/stage-ui-three/README.md)

AIRI 的 Character 包只拥有跨角色表面的共享合同，不把 Vue 状态、渲染器实例、模型文件或持久化适配器塞进去。

AvatarModelReference 使用稳定 id、displayModelId、type 和类型专属 config；类型包括 Live2D、VRM、MMD、Spine、Tachie。

Live2D renderer：
- 每个 Live2DRoot 拥有隔离的 renderer context。
- 表情和动作执行通过明确 API。
- Character 配置控制哪些动作可以执行。
- Renderer 不负责持久化 Character 状态。

Three/VRM renderer：
- 模型加载、提交到场景、缓存和释放分开处理。
- 场景初始化等待模型与控制器两侧准备完成。
- 模型切换尽量保留相机相对位置。
- Lip-sync 接收音频与 AEIOU 权重，不直接耦合 Stage 音频 Store。
- trace bus 只负责渲染器内部诊断，不作为全局业务事件总线。

**对桂芬儿的借鉴：** 角色身份、人格、长期记忆留在 Core；Satellite 只保存渲染配置和当前表现状态。未来可以独立替换 Live2D、VRM、3D 或纯语音终端。

---

## 7. 插件协议与权限模型

重点文件：

- [Plugin Platform Architecture](https://github.com/moeru-ai/airi/blob/main/packages/plugin-sdk/docs/design/architecture.md)
- [Plugin Protocol README](https://github.com/moeru-ai/airi/blob/main/packages/plugin-protocol/README.md)
- [Extension Protocol README](https://github.com/moeru-ai/airi/blob/main/packages/extension-protocol/README.md)
- [Permission Service](https://github.com/moeru-ai/airi/blob/main/packages/plugin-sdk/src/plugin-host/runtimes/shared/services/permissions.ts)

### 7.1 控制面与数据面

AIRI 的插件平台设计区分：

- 控制面：模块生命周期、配置、权限、路由、UI 注册。
- 数据面：音频、视觉、转写和角色输出等高吞吐数据。

插件通过 Host 暴露统一 API；桥接器只负责设备/外部服务的数据和动作，不拥有 UI。插件可嵌入 Electron、运行于外部 Node 进程或部署为远程服务，远程插件通过 Eventa/WebSocket 接入。

### 7.2 权限不是自我声明

协议明确规定：
- 模块声明权限只表达意图，不等于获得访问权。
- 插件不能假设声明的能力已经可用。
- 只有出现在当前授权集合中的权限才可以使用。

Permission Service 的 grant 会把请求声明与授权集合取交集；未知插件不能被授予权限。权限检查还会匹配区域、动作和资源 key。

### 7.3 成熟度和限制

插件平台架构文档自身标记为 **Active design**，并指出能力注册表、Readiness Gate 和远程插件示例仍有后续工作。

Voice Plugin API 还明确说明插件没有通用资源配额，忽略 Abort 的外部副作用仍由插件承担。

**对桂芬儿的借鉴：**
- 采用“声明不等于授权”的原则。
- 采用能力最小化、明确资源范围、可撤销授权。
- 把高频音视频数据和权限/配置控制流分离。
- 远程插件只接入 Core 授权后的能力，不拥有 Core 数据库和主密钥。

**不照搬：** 不将 AIRI 插件系统整体引入 Core；先以桂芬儿现有 MCP/工具权限为基础，补足 capability contract 和设备级 scope。

---

## 8. 长期记忆：重要差异与风险

重点文件：

- [Memory Store](https://github.com/moeru-ai/airi/blob/main/packages/stage-ui/src/stores/memory.ts)
- [Memory Repository](https://github.com/moeru-ai/airi/blob/main/packages/stage-ui/src/database/repos/memory.repo.ts)
- [Memory Types](https://github.com/moeru-ai/airi/blob/main/packages/stage-ui/src/types/memory.ts)
- [Character Memory Sync ADR](https://github.com/moeru-ai/airi/blob/main/server/docs/ai/adr/2026-12-06-character-memory-sync.md)

### 8.1 当前已实现的记忆模型

AIRI 的长期记忆目前是一条条事实记录：
- 每条记忆有 UUIDv7 id、description、body、updatedAt。
- 可归属某个 persona；没有 persona 的记忆是通用记忆。
- 角色可以读取自己的记忆和通用记忆。
- 角色运行可写入或忘记自身记忆；通用记忆的修改由用户在设置或审批卡中完成。
- IndexedDB 保存本地记录。
- 删除使用 tombstone，供后续同步传播。
- 多窗口通过 BroadcastChannel 通知刷新。
- Web Locks 串行化记忆写入和同步操作。

### 8.2 跨设备同步

用户登录并启用相应功能时，记忆通过 character document sync 同步：
- 一个角色一份文档，通用记忆单独使用 `~general`。
- 每条记忆是一个 field。
- 冲突时创建副本，尽量避免事实丢失。
- ADR 记录的容量限制为 201 份文档、当前值 8 MiB；保留历史 20 个 revision、删除文档 30 天、总历史 32 MiB。
- 删除本地记录保留 tombstone，远端同步后才传播删除。
- ADR 明确说明当前服务端存储的是普通 JSON，**不提供端到端加密**。

### 8.3 与桂芬儿的差异

AIRI 当前是“客户端本地记忆 + 账户同步”的产品模型。它解决同一用户多设备之间的角色记忆传播，但不是一个由独立 Core 统一授权、审计和持有密钥的服务端权威记忆中心。

另外：
- README 仍将 Memory Alaya 标为 WIP。
- `packages/memory-pgvector` 当前源码入口只有 Server SDK Client 初始化和模块事件监听，没有展示完整的向量检索/写入实现。
- 因此不能因为存在 memory-pgvector 包名，就认为 AIRI 已经完成 PGVector 长期记忆系统。

### 8.4 借鉴建议

值得借鉴：
- 一条事实一条记录、稳定 ID、角色归属、通用记忆。
- 删除 tombstone 和同步冲突副本。
- 并发写入保护、同步快照、版本比对。
- 用户可以查看、删除、导入和管理记忆。

不照搬：
- 不把 IndexedDB 作为桂芬儿的权威记忆库。
- 不让 Satellite 各自写入独立的身份记忆。
- 不在未解决密钥和隐私边界前，把明文记忆同步到第三方服务。
- 不把向量数据库当成事实账本。

桂芬儿建议继续保持：Core SQLite/权威记忆账本是唯一事实来源；Satellite 只缓存可重建视图；向量检索和知识图谱是索引层，不是事实权威。

---

## 9. 语音与数字形象的工程细节

AIRI 的语音、角色系统有一个共同设计原则：**生命周期和业务状态由上层拥有，底层组件只管理自己负责的资源。**

例子：
- 音频包不知道 chat session、turn 或 Agent 通知契约。
- Live2D renderer 不持久化 Character state。
- Three trace bus 不作为全局业务事件总线。
- 桌面多窗口之间通过 Main 进程和明确 IPC/receipt 传递结果。
- 角色渲染器通过显式配置接受动作控制，不反向拥有角色身份。

这与桂芬儿的 Core/Satellite 分层高度契合。

---

## 10. 可借鉴内容分级

| 优先级 | 设计/实现 | 桂芬儿建议 |
|---|---|---|
| P0 | Turn / Generation Round / Tool Receipt 分离 | 对照现有 Research 审计和请求交付状态，吸收清晰的数据建模 |
| P0 | VoiceController + 明确输入/输出生命周期 | 作为未来统一语音协议和状态机设计参考 |
| P0 | Core Character 与 Renderer 分离 | 作为数字形象模块的架构原则 |
| P0 | 声明权限不等于授予权限 | 对照 Core Tool/MCP Scope，强化能力授权 |
| P1 | 控制面/数据面分离 | 多终端和实时音视频规模扩大时采用 |
| P1 | Memory tombstone、版本快照、冲突副本 | 作为 Core 记忆同步/恢复设计参考 |
| P1 | 上下文压缩保留工具回执和未验证状态 | 用于 Core Context Manager 后续演进 |
| P1 | 慢订阅者隔离、流背压、Abort 生命周期 | 未来 Satellite 音频链路实现参考 |
| P2 | Live2D / VRM renderer 实现 | 选定形象技术路线后单独评估 |
| P2 | Recipe/Background Task 产品形态 | 等 Core 任务状态、审计和审批完善后对照 |
| P2 | AIRI UI/设置页面视觉细节 | 可参考交互，不复制产品结构 |

---

## 11. 不建议直接复用的部分

1. **整套 Monorepo：** 技术栈、运行时和依赖体系与桂芬儿不同，整体搬迁成本大。
2. **客户端记忆作为权威存储：** 不符合桂芬儿 Core 唯一权威记忆设计。
3. **AIRI 插件运行时：** 仍有 Active design 内容；资源配额和隔离边界需要独立补足。
4. **整个 Stage UI：** Vue/Pinia 与当前 Satellite 技术栈未必一致，且角色、模型、业务状态容易被绑定。
5. **模型和素材资产：** 必须逐项核验其自身许可证、使用限制、来源和分发条件。
6. **桌面 Computer Use：** 与桂芬儿未来的主机执行器有相似点，但不能直接把桌面授权模式等同于 Core 服务端授权。

---

## 12. 对桂芬儿的落地建议

### 第一阶段：先吸收设计，不引入依赖

- 将 Agent turn/round/tool receipt 的状态区分，与 Core 现有请求审计对照。
- 形成统一语音生命周期设计草案：输入尝试、音频捕获、ASR、VAD、唤醒、打断、TTS、播放回执。
- 定义 Avatar Contract：Core 角色身份与 Satellite 渲染配置分开。
- 对 MCP/Tool Scope 进行能力声明、授权、撤销、资源范围的映射研究。

### 第二阶段：隔离原型

- 只在测试分支实现音频状态机原型。
- 用假音频源和模拟 ASR/TTS 测试取消、打断、设备切换、迟到结果和慢消费者。
- 做 Live2D/VRM 纯渲染原型，不接触 Core 身份和记忆。
- 对比 AIRI 的记忆 tombstone/冲突处理与 Core 现有权威账本，不直接迁移数据结构。

### 第三阶段：经过验收再采用

验收至少包括：
- 多终端一致性与协议兼容。
- 断网、重连、重复请求、超时、取消和迟到结果。
- 权限最小化、越权测试和完整审计。
- 资源上限、背压、泄漏和长时间运行。
- 许可证、模型/素材来源和供应链风险。

---

## 13. 本轮研究边界与待补证据

本轮已经检查仓库元数据、目录结构、关键 README、Agent Runtime、语音 API、插件协议/权限、角色模型合同、记忆 Store/Repository 与记忆同步 ADR。

尚未完成：
- 本地克隆并完整构建 Web/Desktop/Pocket。
- 全部测试套件实际运行及覆盖率检查。
- 完整审计所有插件、第三方依赖和服务端 API。
- 插件隔离、权限绕过、远程通信和数据泄漏安全测试。
- 浏览器/桌面/移动端真实语音延迟、CPU、内存、GPU 和长时稳定性测试。
- 对所有模型、Live2D/VRM 素材和二进制资源逐项做许可证审查。

因此本报告是**源码与架构研究报告，不是安全认证，也不是生产可用性认证**。

---

## 14. 一手资料索引

- [AIRI GitHub Repository](https://github.com/moeru-ai/airi)
- [AIRI 中文概览](https://airi.moeru.ai/docs/zh-Hans/docs/overview/)
- [Root README](https://github.com/moeru-ai/airi/blob/main/README.md)
- [Core Agent README](https://github.com/moeru-ai/airi/blob/main/packages/core-agent/README.md)
- [Audio Pipeline API](https://github.com/moeru-ai/airi/blob/main/docs/ai/specs/audio-pipeline-api.md)
- [Voice Plugin API](https://github.com/moeru-ai/airi/blob/main/docs/ai/specs/voice-plugin-api.md)
- [Plugin Platform Architecture](https://github.com/moeru-ai/airi/blob/main/packages/plugin-sdk/docs/design/architecture.md)
- [Character Memory Sync ADR](https://github.com/moeru-ai/airi/blob/main/server/docs/ai/adr/2026-12-06-character-memory-sync.md)
- [Recipes / Automations / Memory ADR](https://github.com/moeru-ai/airi/blob/main/docs/ai/adr/2026-10-10-skills-automations-and-memory.md)
- [Live2D Renderer README](https://github.com/moeru-ai/airi/blob/main/packages/stage-ui-live2d/README.md)
- [Three / VRM Renderer README](https://github.com/moeru-ai/airi/blob/main/packages/stage-ui-three/README.md)
- [Latest Release v0.16.2](https://github.com/moeru-ai/airi/releases/tag/v0.16.2)

---

## 15. 最终结论

**AIRI 值得作为桂芬儿数字生命与实时交互方向的长期重点参考项目，但不适合作为桂芬儿 Core 的替代品或整体依赖。**

本轮最值得带回桂芬儿的四个设计资产：

1. Agent 执行过程的数据结构与可验证状态。
2. 语音输入、打断、输出和回执的统一生命周期。
3. 角色身份合同与 Live2D/VRM 渲染器分离。
4. 插件权限声明与实际授权严格分离。

本轮明确不采用 AIRI 的客户端权威记忆路线；Memory Alaya 继续观察，待其正式实现并经过独立验证后再评估。

**研究状态：第一轮深度研究完成；进入桂芬儿架构映射与下一项目研究前，建议先把上述四项整理成内部设计提案，不立即改生产代码。**
