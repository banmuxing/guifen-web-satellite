# 桂芬儿 Core 1.0 基础能力现状与缺口评估

> 评估日期：2026-12-15  
> 当前维护分支：`core/main`  
> 本文保留早期评估基准；生产部署状态以 2026-12-15 M8.1 校正记录和 `README.md` 当前快照为准。本文区分代码已实现、生产已部署、真实体验已验收三种状态；代码存在不等于生产已启用。

## 1. 评估结论

> **生产基线校正（2026-12-15）：** 本文早期记录中的“M7.4/schema v8”“M8.1 尚未部署”已过时。当前 Unraid 生产 Core 已运行 `ghcr.io/banmuxing/guifen-core:sha-98f6eac7f969e54d7c778ec007c05e3682d1e786`，schema v9，`guifen-core` 为 `running / healthy`；M8.1 Memory API 与设备 Memory Scopes 已部署。Identity v1 仍为 `review`、未激活；已有一个 principal，最近已知尚无设备配对；删除抑制账本验证通过。M8.2 Satellite Memory UI 的代码实现不代表生产浏览器已验收。

Core 已具备独立服务、Identity、Dialogue、Memory、Cognition、Model、设备配对认证和 Satellite Core 文本测试通道的基础实现。当前主要问题不是缺少一个新的“大框架”，而是关键能力尚未形成用户可用、可管理、可恢复的完整闭环。

下一阶段以补齐现有模块的连接为主，不先引入新的智能体框架或额外微服务。

## 2. 当前状态基线

### 2.1 生产环境已知事实

根据 2026-12-15 本轮部署与终端验收记录：

- Core M8.1 镜像已部署到 Unraid，容器状态为 running、健康状态为 healthy。
- Core 数据卷为 `/mnt/cache/appdata/guifen-core -> /app/data`。
- Core 管理 CLI 已能读取 schema v9 所需的 principal/device 管理入口。
- 已存在一个 principal；当前尚无配对设备。
- Identity v1 已建立，状态为 `review`，没有激活版本。不得因为配对、迁移或测试自动激活。
- Memory 列表与 Dialogue 来源列表为空；这是新 principal 尚无真实 Core 对话的当前状态，不代表记忆模块不可用。
- Memory deletion ledger 的 status/verify 均返回 `verified`，sequence 与 checkpointSequence 均为 1，pendingReleaseIntents 为 0。
- 尚未创建配对码，也未将真实 Satellite 浏览器设备配对到 Core。
- 生产环境当前 `CORE_ALLOWED_ORIGIN` 是否已配置，仍需在实际 Compose 中核实；不能仅凭部署手册推断。

以上生产事实应在后续每次部署后更新；不要把开发分支代码状态直接写成生产已验收。

### 2.2 Core 代码已实现

- M8.1：设备配对码权限快照（schema v9）与设备授权 Memory HTTP API；默认配对保持 dialogue-only，Memory 权限必须通过本地管理员显式授予。

- Identity：版本化人格文档、审核、激活、回滚草稿与投影；激活受到显式确认保护。
- Dialogue：principal 隔离的会话与消息、requestId 幂等、历史读取、未完成轮次和请求状态查询。
- Cognition：激活人格投影、有限历史上下文、模型调用账本、失败/不确定状态处理。
- Memory：提案、显式记住、确认、纠正、撤回、删除、来源校验、确定性检索、FTS5 索引和删除抑制账本。
- Model：供应商适配、DeepSeek 调用、超时与错误分类；模型层定义了流式能力。
- Device/API：设备配对、Cookie 认证、设备撤销、dialogue read/write scopes 与 Core HTTP API。
- Health：数据库与独立删除账本 readiness 检查。

### 2.3 Satellite 代码已实现

- Core API Client 与 Core Backend Adapter。
- CoreChatPanel 独立文字测试面板，具备配对、会话、历史和请求恢复入口。
- Nginx `/core/` 同源代理。
- 现有浏览器音频链路、ASR、KWS、VAD、TTS、播放打断和消息队列继续保留。

### 2.4 代码与生产之间的边界

- Satellite 的 Core 文本面板属于独立测试通道；其代码存在不代表生产 Satellite 镜像已部署或浏览器验收完成。
- Satellite 主语音链路在 `src/App.vue` 中仍通过 `createNestorBackendAdapter` 创建后端，尚未切换到 Core。
- 不修改 Caddy 网络、端口或配置；继续使用现有 Caddy + Satellite Nginx 同源代理结构。
- 不把 ASR/TTS、唤醒、VAD 或终端音频生命周期搬进 Core。

## 3. 关键缺口

### F1. Identity 的用户审阅与激活流程

当前人格 v1 为 review。人格内容与哈希已可通过 CLI 查看，但用户尚未在正式流程中完成最终激活确认。

要求：
- 保留用户最终审阅权；任何程序、模型或部署动作都不能自动激活。
- 激活前可展示完整人格内容、版本、哈希与变更摘要。
- 激活操作必须由用户主动发起，并继续保留 CLI 的哈希核对与二次确认保护。
- 激活后通过真实对话验收人格投影是否符合预期。

### F2. Memory 从“底层管理能力”到“日常记忆闭环”

当前 Memory 核心服务与 M8.1 设备授权 HTTP API 已支持列表、详情、搜索、显式记住、确认、纠正、撤回和删除；Satellite M8.2 已提供记忆管理界面代码，但尚未完成生产部署与真实浏览器验收。Cognition 当前只检索已确认记忆，不会自动将普通对话转换为记忆候选。

要求：
- M8.1 Core API 与 M8.2 Satellite UI 已具备记忆列表、来源、内容、状态、详情和搜索；下一步完成联合部署和真实浏览器验收。
- M8.1 API 与 M8.2 Satellite UI 已提供确认、纠正、撤回和删除操作；仍需真实验收，并继续使用现有授权、追加版本、审计与删除账本机制。
- 再设计自动记忆候选：模型推测只能成为未确认候选，不能直接成为已确认用户事实。
- 对敏感信息、秘密和高影响事实实行更严格的保存确认；不能因为模型提取成功就自动保存。
- 记忆候选必须关联真实 dialogue message 来源，支持去重、冲突提示和来源追溯。
- 普通对话不应每轮额外调用模型提取记忆；采用阈值/批处理/用户显式指令等成本受控策略。

### F3. Cognition 的连续上下文与流式交付

当前 Cognition 使用有限历史窗口与固定字符上限，按需检索已确认记忆；模型请求走完整响应路径。CoreBackendAdapter 当前能力声明 `eventResume: false`，HTTP 适配器把完整回复映射为单个输出事件。

要求：
- 在不破坏 requestId 幂等与不确定结果保护的前提下，评估并实现模型流式输出到 Satellite 的交付。
- 明确断线后的恢复语义：已持久化的输出可以续取；未确认的模型执行结果不能盲目重试。
- 为长对话增加可审计的上下文摘要/压缩策略；不能直接无限增加历史窗口。
- 记忆检索应覆盖自然语言的真实问题，不应仅因当前消息超过固定长度阈值就完全跳过检索；必须有预算、相关性和隐私边界。

### F4. Satellite 正式接管 Core

当前 Core 文本测试面板与 Nestor 语音主链路并行存在。

要求：
- 先完成 Core 生产 API、配对、Identity 激活和文本对话验收。
- 让主交互后端可选择 Core 或 Nestor；初期保留明确回退开关，禁止双发同一用户消息。
- 先将正式文字对话切换到 Core，再接入现有语音管线。
- 复用现有 ASR/TTS/KWS/VAD/打断/队列与 requestId 管理，不重写成熟音频能力。
- 语音切换必须验证长语音、连续多条指令、打断、恢复、重复请求和错误反馈。
- Core 未就绪、身份未激活或设备未授权时，终端应清楚提示，不得静默退回并把用户消息发往另一个后端。

### F5. Agency 尚未形成最小自主生活闭环

目标、兴趣、日程、主动交流、研究与复盘目前属于路线愿景，尚未形成完整可运行模块。

要求：
- 等 Core 对话与记忆闭环稳定后再开始。
- 先实现有限、可暂停、可审计的目标/日程记录和调度。
- 公开资料只读研究、整理和本地草稿可在预算内逐步开放。
- 对外发送、运行代码、安装软件、付费、删除重要数据或修改权限必须单独授权。
- 不为每个产品概念拆微服务；继续模块化单体。

## 4. 建议实施顺序与验收门槛

### 阶段 A：Core 可用基础

1. 完成人格 v1 的用户审阅；是否激活由用户另行明确决定。
2. 核实生产 `CORE_ALLOWED_ORIGIN`、Core readiness、schema 与实际镜像版本。
3. 在用户明确同意后完成设备图形配对。
4. 激活后进行真实文本对话验收：连续多轮、历史恢复、重复 requestId、断线恢复、模型失败。
5. 验收 Token usage、模型调用账本、身份版本和记忆上下文引用记录。

阶段 A 通过标准：用户可以在 Satellite 的 Core 文本通道与稳定人格持续交流；服务重启后身份、会话和数据保持；失败不会重复执行模型请求。

### 阶段 B：记忆日常闭环

1. 增加设备授权下的 Memory HTTP API。
2. 在 Satellite 增加记忆查看与管理界面。
3. 先实现用户显式“记住/纠正/忘记”流程。
4. 再增加有预算的自动候选提取与用户确认。
5. 验收来源可追溯、principal 隔离、冲突处理、删除抑制和重启恢复。

阶段 B 通过标准：桂芬儿能够形成真实经历记忆；用户可以查看、确认、纠正和删除；模型推测不会未经确认变成事实。

### 阶段 C：Core 正式接管 Satellite

1. 完成 Core 流式响应与断线恢复设计和测试。
2. 主交互后端支持 Core/Nestor 显式选择与安全回退。
3. 正式文字链路切换到 Core 并验收。
4. 接入既有语音链路，先小范围灰度，再由用户验收。
5. 确认稳定后再讨论是否将 Core 设为默认后端。

阶段 C 通过标准：文字和语音均由 Core 统一管理身份、对话和记忆；Satellite 只承担终端职责；旧 Nestor 路径可在迁移期间安全回退。

### 阶段 D：Agency 与自主成长

在 A–C 完成后，再按目标/计划、调度、只读学习、主动交流、工具授权、执行审计逐步实现。

## 5. 每项工程变更的执行纪律

1. 先检查现有代码与成熟开源方案，确认不是重复造轮子。
2. 明确本次目标、非目标、数据契约、权限边界和失败恢复。
3. 一次只推进一个可独立验收的垂直切片。
4. 增加单元/集成/安全测试；执行 `npm run check`、`npm audit` 和 Docker smoke test。
5. 通过 CI 后发布固定 SHA 镜像，不用浮动标签作为验收依据。
6. 用户部署后核对镜像、健康状态、持久化与真实交互。
7. 同步更新 README、实施记录和部署手册；明确区分代码完成、CI 完成、生产部署和用户验收。
8. 不擅自激活人格、不擅自生成配对码、不擅自改变 Caddy 或旧语音链路。

## 6. 本轮代码核查依据

重点核查文件：
- `core-service/src/app.ts`
- `core-service/src/cognition/cognition.service.ts`
- `core-service/src/cognition/memory-context.ts`
- `core-service/src/dialogue/dialogue.routes.ts`
- `core-service/src/memory/memory.service.ts`
- `core-service/src/memory/memory.source-resolver.ts`
- `core-service/src/identity/identity.service.ts`
- `src/App.vue`
- `src/components/CoreChatPanel.vue`
- `src/adapters/core/CoreBackendAdapter.ts`
- `src/core/CoreApiClient.ts`

本轮为基于关键入口、服务、路由、适配器和测试的定向审查，不宣称已逐行审阅仓库全部源文件。后续实施前仍需针对所触及模块完成完整代码审查。
