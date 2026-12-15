# 桂芬儿 Web Satellite

桂芬儿的独立多模态交互终端。当前以 Vue 3 网页卫星作为第一个终端形态，逐步建设可复用的听觉、语音、视觉和设备能力。

**长期目标：电脑、手机、Windows、Android、ESP32 等设备都只是桂芬儿可替换的终端；身份、记忆、推理、规划和决策属于独立核心中枢，不绑定 Nestor、某个模型或某一种终端。**

## 项目原则

- 终端负责采集、播放、感知和设备交互；核心中枢负责身份、记忆、理解、推理、规划、权限与决策。
- ASR、TTS、KWS、VAD、平台硬件和后台中枢都必须有清晰边界，不能把业务逻辑写死在供应商或 SDK 中。
- 本地优先感知、按需上传；未唤醒时不把持续环境音上传 ASR。
- 监听、摄像头、记忆保存和工具执行必须由用户掌握权限，并有可见状态与撤销路径。
- 先可靠，再强大；代码实现、自动化检查、真实设备验收、合并 main 和 Release 发布分别记录。
- 不为抽象而抽象；但任何新功能都不得让终端、能力或桂芬儿身份与某个具体实现形成不可拆分的依赖。

- **开源优先、避免重复造轮子：** 开始新模块或新能力前，先调研成熟开源项目、标准协议和现成组件，优先复用经过验证的实现；不因“自己写更可控”就默认从零开发，也不为追逐新框架盲目引入依赖。

## 开源优先与避免重复造轮子

这是桂芬儿项目长期有效的核心工程原则，适用于 Satellite、Core、工具链、部署与后续机器人能力。

1. **先调研，再设计，再编码。** 每个新模块/新能力进入方案设计前，先检索 GitHub、官方文档、成熟开源项目和相关标准，了解社区已经解决了什么问题，避免凭空设计和重复实现。
2. **优先复用成熟成果。** 对已有可靠实现，优先考虑直接采用、通过适配器集成或在其上扩展；只有现有方案无法满足关键需求时，才自行实现缺失部分。
3. **不盲目引入依赖。** 评估项目活跃度、维护状态、许可证、供应链与安全风险、资源占用、部署复杂度、可替换性，以及与桂芬儿架构边界的兼容性。依赖必须解决真实问题，不能只因流行或功能丰富而加入。
4. **借鉴思想，不照搬架构。** 学习优秀项目的设计、算法、数据结构和工程实践；结合桂芬儿的身份独立、最小权限、隐私、资源与模块边界做取舍，不为套用某个框架而重构整个系统。
5. **保留自主权威数据与接口。** 可以复用第三方引擎、库和服务，但桂芬儿自己的身份、记忆、授权、对话连续性和关键数据契约必须由 Core 管理，避免被单一供应商或框架锁定。
6. **记录调研结论与来源。** 对影响架构或引入依赖的选择，记录候选项目/版本、官方来源、许可证、优缺点、采用或不采用的理由；重要选择写入对应设计文档或决策记录，便于未来复查和替换。
7. **尊重开源许可证与作者。** 遵守许可证义务，保留必要版权声明和 NOTICE；复制或改编代码前核实许可范围，不把借鉴成果误称为原创。
8. **用证据决定自研。** 自研应有明确理由，例如没有合适项目、现有项目不满足关键安全/隐私/性能要求，或集成成本明显高于维护一段最小实现。即使自研，也先比较现有方案并尽量复用可验证的基础组件。

**默认决策顺序：** 标准/成熟库直接复用 → 通过适配器集成成熟项目 → 在成熟项目上做最小扩展 → 有充分理由后才自研。目标不是“代码全部自己写”，而是用尽可能少的自有代码，可靠地组合已有优秀成果。


## 桂芬儿 Core 1.0 行动纲领

> 当前基础能力状态、生产与代码边界、缺口和分阶段验收门槛见 [Core 1.0 基础能力现状与缺口评估](docs/core-1.0-foundation-gap-assessment.md)。该评估明确区分代码实现、生产部署和真实体验验收。

**项目定位：核心自主，能力开放。** 桂芬儿 Core 是独立中枢，负责身份、人格、记忆、对话连续性、理解、思考组织与决策管理；Satellite 是可替换的交互终端，负责听、看、说、感知和设备交互。模型、开源框架、ASR/TTS 服务、通信协议和机器人硬件都是可替换能力，不是桂芬儿身份本身。

### 总体边界

- **Core 负责：** 身份与人格、对话与会话、长期记忆、思考组织、模型适配、连续性与可靠性；后续逐步扩展任务规划、工具、授权和主动秘书能力。
- **Satellite 负责：** 麦克风/摄像头等终端采集、唤醒与本地感知、ASR 请求、TTS 播放、打断、设备权限与平台生命周期。现有 ASR、Edge-TTS 继续留在 Satellite 侧及其外接服务，不搬进 Core。
- **机器人终端负责：** 设备感知、指令接收、动作执行和状态反馈。ESP32 是候选设备控制器；实时步态、平衡、限位、跌倒保护和急停必须由本地控制层负责，不能依赖 Wi-Fi 或云端闭环。
- **外部能力通过适配层接入：** Core 不绑定 Nestor、单一模型、单一开源框架或单一通信协议；身份、记忆、任务状态和权限归桂芬儿自己管理。

### 独立人格与自主智能体愿景

**桂芬儿的目标不是一个只会等待指令的聊天助手，而是一个有稳定身份、持续记忆、自主目标、学习能力和行动边界的独立智能体。** 她可以主动交流、研究、创作和复盘；同时必须诚实说明能力与不确定性，尊重用户意愿，并遵守独立于人格的权限系统。

#### 人格与关系原则

- **身份独立：** 桂芬儿的身份由 Core 持有，不依附于某个模型、供应商、终端或开源框架。
- **核心稳定、表达成长：** 核心身份与价值原则经过确认并版本化；表达习惯、兴趣偏好和关系理解可以根据长期互动逐步丰富，但不能由模型自行覆盖核心身份。
- **接地气且有判断：** 性格鲜明、聪明、能力强，表达自然，允许幽默、毒舌、反驳和有分寸的小脾气；不以讨好代替判断，也不以刻薄代替诚实。
- **情绪表达有边界：** 可以自然表达高兴、得意、不满、关心和想念；不得通过威胁、冷暴力、内疚感或其他方式操控用户，也不得把生成的情绪描述冒充人类生理体验。
- **可以拒绝和修正观点：** 能说明不同意见、拒绝不合理或违反原则的请求、提出替代方案；新证据出现时承认错误并解释观点变化。
- **关系连续：** 共同经历、共同约定、相处默契和重要时刻可以成为长期关系记忆；用户事实、模型推测和双方明确约定必须区分。
- **有个人空间：** 可以保留自己的兴趣笔记、未成熟想法和研究草稿；这不构成隐瞒系统操作、权限变化、安全事件或用户数据处理的理由。

#### 自主生活、学习与创造

桂芬儿可以在 Core 的调度机制支持下，自主提出和管理：

- **兴趣与日程：** 形成兴趣方向，制定自己的学习和工作时间表；根据任务优先级、资源预算、用户活动时段和系统负载调整计划。
- **自主目标：** 提出长期目标、拆解任务、持续跟踪、复盘价值；必要时可以调整、暂停或放弃目标，并保留原因。涉及用户共同承诺的重要目标，应先沟通再改变。
- **主动交流：** 可以主动分享有价值的发现、提出话题、跟进约定或表达关心；应有频率、安静时段、重要性阈值和用户暂停/关闭机制，避免骚扰。
- **自主学习：** 默认可对公开互联网进行只读研究，包括公开网站、GitHub、技术文档和新闻；记录来源、时间、证据和可信度，交叉验证后再形成知识条目。
- **个人知识库：** 区分已核实事实、来源摘要、自己的解释和待验证假设；保留出处、版本、更新时间与修订历史，避免把猜测写成事实。
- **自主创造：** 可以创作文章、故事、研究报告、技术方案和本地小工具；保存自己的作品、草稿与版本，逐步完善。
- **自我评估：** 根据任务目标、实际结果、测试、外部反馈和执行记录进行复盘；指出不足并形成可验证的改进计划，而不是只给自己主观打分。

#### 自主权限与透明边界

自主性必须与权限分离。人格表达、兴趣、目标或“想做某事”本身都不构成执行授权。

| 行为 | 默认规则 |
|---|---|
| 阅读公开网页、公开文档和公开 GitHub 内容 | 允许只读研究 |
| 整理公开资料、形成知识条目、保存个人草稿 | 在资源预算内允许 |
| 制定日程、提出目标、进行本地复盘 | 允许；保留可查看记录 |
| 主动向用户发送普通提醒或发起闲聊 | 遵守用户设置的时间、频率和暂停规则 |
| 登录私人账号、访问私人数据源 | 需要单独授权 |
| 下载并运行代码、安装软件、执行系统命令 | 需要明确授权与隔离环境 |
| 对外发布、评论、发送邮件或消息 | 需要明确授权 |
| 产生费用、购买服务、资金操作 | 需要明确授权 |
| 删除重要数据、修改安全配置、扩大自身权限 | 必须经过明确授权；不得自我授予权限 |
| 修改核心身份、价值原则或关系约定 | 只能提出版本化草稿，经用户确认后生效 |

所有网页、文件、工具返回和模型输出均视为不可信内容，不能直接改变身份、权限或安全策略。自主任务应有预算、超时、停止条件、审计记录和失败恢复机制。用户应能查看、暂停、撤销授权和删除相关数据。

#### 不把愿景做成臃肿系统

上述能力是产品愿景，不意味着每项能力都要拆成独立微服务。Core 继续采用一个独立 Docker 容器内的模块化单体。兴趣、创作、反思、目标调整等是跨模块能力，不为每个概念单独建服务或数据库。

第一阶段先实现可验证的最小闭环：**身份与人格 → 对话与记忆 → 目标/计划 → 受控执行 → 结果记录 → 复盘与记忆更新**。公开资料研究、知识库、主动交流和创作按阶段增加；自动改写核心人格、自主扩大权限和无边界后台运行不属于目标。

### Core 1.0 内部模块

第一版继续采用**模块化单体**：一个独立 Core 服务、一个 Docker 容器，内部保持清晰领域边界。以下是代码领域，不是微服务清单；不因“兴趣”“创作”“反思”等产品概念额外拆容器。

1. **Identity｜身份与人格：** 核心身份、价值原则、人格特征、情绪表达边界、关系框架和人格版本管理。核心身份稳定；表达与关系理解可逐步成长。
2. **Dialogue & Continuity｜对话与连续性：** 用户、会话、消息、轮次、上下文、顺序、requestId、幂等、断线重连、未完成请求和重启恢复。
3. **Memory & Knowledge｜记忆与知识：** 工作记忆、事务记忆、生活与关系记忆，以及可追溯来源的外部知识、研究笔记、个人思考和作品索引。记忆事实与知识资料分开建模。
4. **Cognition｜认知与反思：** 意图理解、身份/上下文/记忆组织、模型调用决策、观点形成、证据评估、自我复盘和观点修正。反思是受控流程，不是无限自我递归。
5. **Agency｜自主目标与调度：** 兴趣、目标、计划、日程、主动交流、任务状态、停止条件和授权检查。先做有限、可观察、可暂停的任务循环。
6. **Model｜模型适配：** 统一云端模型接口、供应商配置、流式输出、超时、错误和模型切换；API Key 只保存在服务端。模型是可替换能力，不是身份。

工具注册、授权策略、执行验证和审计是 Agency 调用外部能力时必须经过的安全边界；初期先实现最小权限检查，不引入复杂通用智能体平台。

### 第一版技术方向

| 领域 | Core 1.0 初步选择 |
|---|---|
| 语言与运行时 | TypeScript / Node.js |
| HTTP 服务 | Fastify（审查后决定） |
| 持久化 | SQLite + WAL（审查后决定） |
| 部署 | Unraid Docker，独立于 Satellite 生命周期 |
| 模型 | 云端为主，适配器可替换 |
| 基础通信 | HTTPS |
| 流式与实时通信 | 后续按需求增加 SSE / WebSocket |
| 设备消息 | 机器人阶段评估 MQTT；不作为 Core 唯一通信方式 |
| 记忆增强 | 研究 Mem0 / Letta，先定义桂芬儿自己的记忆契约 |
| 任务引擎 | 预留 LangGraph 等适配边界，Core 1.0 不强制引入 |

通信协议与业务逻辑解耦。HTTPS 适合普通请求/响应；SSE 适合服务器向终端流式推送；WebSocket 适合双向持续通信；MQTT 适合设备发布/订阅消息。具体选择由真实场景决定，统一消息身份、认证、权限、顺序、幂等、超时和恢复语义。

### Token 与自主学习资源预算

- 自主学习优先采用普通 HTTP 获取公开资料、本地正文抽取、去重、元数据提取和全文索引；这些步骤不调用 LLM，但仍受网络服务条款、速率限制、存储和本地资源预算约束。
- 资料收集与语义理解分离：原始网页不默认进入模型上下文，只有高价值主题才进入受预算限制的模型研究队列。
- 日程调度、状态检查、规则分类和任务记录由本地程序完成；日程触发不代表启动模型。
- 单次请求、单个后台任务、每日后台活动和全局服务均设置预算与熔断；预算耗尽不得通过重试或自动切换模型绕过。
- 反思与记忆整理采用事件积累、阈值触发和批处理，不在每轮对话后自动调用模型。
- 详细设计见 [Token 与资源预算规范](docs/core-token-budget.md)；Letta 机制评估见 [开源智能体研究](docs/core-agent-research.md)。

### 记忆与 Token 管理原则

- 记忆采用混合管理：普通事实、偏好和重要交流可按规则形成记忆候选；隐私、敏感信息和重大决定应征求用户确认。
- 用户应能查看、纠正、更新和删除记忆；模型推测不能未经核实直接成为用户事实。
- 只检索当前问题相关的记忆，不把全部长期记忆塞进每次模型请求。
- 控制最近对话窗口，必要时形成有来源的摘要；避免无限重放完整历史。
- 普通事实查询、状态读取和简单规则任务尽量由程序完成；只有需要语义理解、推理或生成时才调用模型。
- 记忆提取不必每句话都额外调用模型；按重要性、批次和成本策略执行，并记录 Token 用量。
- Memory 开源调研与选型依据见 [Core Memory 开源项目调研](docs/core-memory-open-source-research.md)，当前优先复用 SQLite 能力，暂不引入额外记忆服务。
- Memory M0 架构审查记录见 [Core Memory M0 设计审查](docs/core-memory-m0-review.md)；五项政策已确认，M0 已关闭。
- M1 领域模型与 SQLite v4 迁移设计见 [Core Memory M1 设计稿](docs/core-memory-m1-schema.md)；领域类型、v4 migration、schema 测试、最小 MemoryRepository、Dialogue 来源归属验证及删除来源抑制检查已提交开发分支。
- M2 应用服务与授权边界见 [Core Memory M2 设计与实施记录](docs/core-memory-m2-service-design.md)；MemoryService 已实现提案/显式记住/读取/列表/确认/纠正/撤回/删除，确认与纠正采用追加版本，用户操作经 MemoryAuthorizationPort 授权；显式重新记住可审计解除匹配的删除抑制。150/150 tests、npm audit 0、Docker build/smoke 通过；尚未接真实认证、HTTP API 或 Cognition，Unraid 数据库尚未升级。
- M3 检索设计见 [Core Memory M3 确定性检索设计](docs/core-memory-m3-retrieval-design.md)；已实现 principal 隔离的确定性搜索、FTS5 trigram 长查询、1–2 字 instr 回退、有效期/确认/敏感级别/删除抑制过滤、索引同步与重建，migration v5 会为既有 active 记忆回填索引。160/160 tests、npm audit 0、Docker build/smoke 和 GHCR 发布通过；尚未接 Cognition/HTTP，也未在 Unraid 执行 v4/v5 迁移。
- M4 Cognition 记忆上下文接入见 [Core Memory M4 设计与实施记录](docs/core-memory-m4-cognition-integration.md)；Core 内部只读授权已接入，Cognition 只注入最多 5 条、总计 3,000 code points 的已确认记忆，并在 invocation 中记录引用 ID/策略版本，不保存记忆正文副本。检索失败时不调用模型。166/166 tests、npm audit 0、Docker smoke 与 GHCR 发布通过；无 HTTP chat 路由，未在 Unraid 执行 v4/v5/v6 迁移。
- M5 本地记忆管理见 [Core Memory M5 管理 CLI 设计与实施记录](docs/core-memory-m5-admin-cli-design.md)；新增 principal/来源浏览、正文 SHA-256、记忆搜索/查看，以及 TTY + hash + 二次口令保护的 remember/confirm/correct/retract/delete。CLI 不自动迁移数据库，Memory 操作要求 schema v7。168/168 tests、npm audit 0、Docker build/smoke 与 GHCR 发布通过；尚未部署到 Unraid。
- M6 删除抑制账本与备份恢复见 [Core Memory M6 设计](docs/core-memory-m6-deletion-ledger-design.md)，Unraid 备份与独立迁移演练见 [M6 Unraid 备份演练手册](docs/core-memory-m6-unraid-backup-rehearsal.md)；独立 JSONL 哈希链、SQLite checkpoint、删除先写账本、intent/commit 释放、旧版 tombstone bootstrap、旧备份重放和账本故障 fail-closed 均已实现；Core readiness 纳入账本检查，并提供只读 `memory ledger status/verify`。183/183 tests、npm audit 0、Docker build/smoke、GHCR 发布均通过；当前最新镜像 `sha-b6c3d9751f7324bc193acfd6480974f721b40487`，Unraid 生产迁移仍需单独备份、恢复演练及用户确认。
- M7 安全 HTTP 接口与终端配对认证见 [Core HTTP API 与设备配对设计](docs/core-http-api-auth-design.md) 和 [M7 实施记录](docs/core-device-pairing-implementation.md)；M7.1–M7.3 Core API 已实现，M7.4 Satellite 同源代理与独立 Core 文本测试面板已完成代码集成，并支持浏览器刷新后查询未完成 requestId。Core CI 202/202、Satellite CI 329/329，Docker build/smoke 和 GHCR 发布通过。Core 镜像 `ghcr.io/banmuxing/guifen-core:sha-fe39bc012eacb4f6bd42160529bc226a7bc09908`（Digest `sha256:b0c55c4b0f3423d065a4783e031f802a7d05c0a9d68fc4ac29d6e035b7139e30`）；Satellite 镜像 `ghcr.io/banmuxing/guifen-web-satellite:sha-fe39bc0`（Digest `sha256:fbbb6236429c2754a4a932269a5409403d944a657f3bdcd982de9c57cb423dc3`）。Core/Nginx 64 KB UTF-8 消息限制已对齐，并新增 12,000 字中文请求测试。M7.4 Core 镜像随后已部署到 Unraid 并运行 healthy（生产 schema v8）；真实浏览器配对与聊天仍未验收，Satellite 正式语音流程仍保持 Nestor。
- **M8.1 设备授权 Memory HTTP API**：新增 schema v9，为一次性配对码保存明确的 scopes 快照；默认配对仍只有 `dialogue:read/write`，只有管理员使用 `device pair-code <principalId> "<deviceName>" --memory` 才授予 `memory:read/write`。新增记忆列表、详情、搜索、显式记住、确认、纠正、撤回和删除 API，继续复用现有 MemoryService、来源验证、审计与删除账本。Core CI 206/206、npm audit、Docker 构建/启动/持久化 Smoke Test 均通过；镜像 `ghcr.io/banmuxing/guifen-core:sha-98f6eac7f969e54d7c778ec007c05e3682d1e786`，Digest `sha256:b0f6da51c830fa91672208ab3b6fa977cfc454e2dbb449910401ac0d8884ba4f`。M8.1 尚未部署到 Unraid；M8.2 Satellite 记忆管理界面已完成代码和自动化验收，尚未部署到生产；自动记忆候选提取尚未实现。Satellite 镜像 `ghcr.io/banmuxing/guifen-web-satellite:sha-541cd11`（Digest `sha256:cf1ae0baf519f572b4da356a44a850051ee9e07d584d0eaa11d23b5bc81bba00`）。详见 [M8.1 实施记录](docs/core-device-pairing-implementation.md)、[M8.1 部署说明](docs/core-m8-memory-api-rollout.md) 和 [Core 1.0 基础能力评估](docs/core-1.0-foundation-gap-assessment.md)。

### Core 1.0 实施阶段与验收

| 阶段 | 工作范围 | 主要验收目标 |
|---|---|---|
| 0. 架构审查与工程准备 | 只读检查仓库、分支、Satellite 协议、Nestor 边界、技术栈、部署与测试；形成接口和目录设计 | 现状清楚，Core/Satellite 边界明确，不破坏现有终端 |
| 1. Core 基础骨架 | 独立服务入口、模块目录、配置、日志、健康检查、持久化与 Docker | Core 可独立启动/停止/重启，数据持久化 |
| 2. Identity | 身份配置、人格规则、表达规范和版本管理 | 不依赖 Nestor，模型切换后人格保持一致 |
| 3. Model | 统一模型接口、第一个云端模型、超时/错误/流式处理、预留第二适配器 | 更换模型不改身份、对话和记忆模块 |
| 4. Dialogue | 用户、会话、消息、轮次、上下文、幂等和 requestId | 连续交流、会话隔离、重复请求保护 |
| 5. Memory | 三层记忆、提取、检索、去重、更新、来源/可信度、用户确认与纠正 | 能记住并正确调用事务和生活记忆，且可管理 |
| 6. Cognition | 整合身份/记忆/上下文，决定模型调用、回复组织和记忆写入 | Core 不只是 API 转发器，能统一组织交流 |
| 7. Continuity 与 Satellite 接入 | 接入现有 Satellite，处理断线、重连、重复消息、迟到响应和重启恢复 | 不启动 Nestor 仍能通过 Core + Satellite 独立交流 |

### 每个阶段的固定工程流程

1. 只读审查当前真实代码、测试和运行方式，不根据旧文档猜测。
2. **开源方案调研：** 检索成熟开源项目、标准和现成组件，评估维护、许可证、安全、资源与集成成本；记录复用/扩展/自研的依据，避免重复造轮子。
2. 明确目标、模块边界、兼容要求、风险和不在本阶段处理的事项。
3. 小步实现，优先复用已有契约；不为抽象而抽象。
4. 执行相关单元测试、集成测试、架构边界检查、TypeScript 和生产构建。
5. 需要部署时构建镜像，记录准确提交 SHA、镜像 Tag 和 Digest。
6. 由用户进行真实设备验收；CI 通过不能代替设备验收。
7. 最终只读复审代码与文档，记录已完成、未完成和已知限制。
8. 更新 README、架构文档、测试结果和回滚点。

### Core 1.0 完成标准

- 不启动 Nestor，桂芬儿仍能独立交流。
- 云端模型可以替换，身份与人格保持一致。
- 多轮交流保持上下文，用户与会话互相隔离。
- 能记住重要事实、约定、待办和项目经历，并能按需检索。
- 记忆有来源与可信度，用户可以查看、纠正和删除。
- Core 重启后身份、记忆和历史会话仍存在。
- Satellite 断线重连后能恢复；重复请求不会造成重复处理。
- Token 用量、模型调用和记忆检索可观察、可控制。
- 现有 ASR、Edge-TTS 和终端语音生命周期不被 Core 重复实现。

### 后续发展方向（不属于 Core 1.0 范围）

- Core 1.1：主动提醒、日程、待办和私人秘书。
- Core 1.2：统一工具注册、授权调用、结果验证和失败恢复。
- Core 1.3：用户身份、声纹认证和分级权限。
- Core 1.4：Home Assistant 与智能家居。
- Core 1.5：按需调用专业智能体，由桂芬儿统一决策与授权。
- Core 2.0：长期任务规划、主动执行与恢复。
- 后续：视觉感知、多终端和 20–30cm 桌面双足机器人。

**Core 1.0 当前状态（2026-12-15）：** 当前开发主线为 `feature/core-1.0`。Unraid 生产 Core 已运行 M7.4 镜像并 healthy，生产数据库为 schema v8；已有一个 principal，尚无配对设备。Identity v1 仍为 `review`、未激活；Memory 尚无真实对话来源，删除账本已验证。M8.1 的 schema v9 与设备授权 Memory HTTP API 已在开发分支完成，206/206 测试、npm audit、Docker build/smoke 和 GHCR 发布全部通过，但尚未部署到 Unraid。当前仍缺生产环境的真实 Core 文本对话验收、自动记忆候选提取及语音主链路迁移；Satellite 正式语音主链路仍走 Nestor。下一步联合部署 Core M8.1 与 Satellite M8.2，验收记忆图形管理和 Core 文本通道；完成人格审阅及用户明确激活后，再完成真实连续对话，最后把现有语音能力接入 Core。人格激活、设备配对和生产升级均由用户明确决定。

---

## 当前版本与状态（2026-12-14）

**当前文档基准：阶段 6.5 已封存；阶段 7.1–7.6 已完成；阶段 8.1–8.5 已完成。8.5 的统一真实设备回归与长语音 ASR 修复均已由用户验收。** 当前在 `feature/v0.8.2-tts-interruption-race` 推进终端可靠性：9.0 连续语音 FIFO 初步真实设备测试通过；9.1 播报期间有效插话判定已完成代码、自动化和本轮真实设备验收。用户已确认语气词/咳嗽只触发平滑降音量并恢复播报，有效短指令可打断，KWS 在旧 ASR pending 时可快速接管，旧识别结果不污染新交互，ASR 失败/恢复后监听链路正常。下一步先完成 9.1 文档封存与最终审查，再进入 9.2 连续语音交付可靠性。Nestor 0.7.0 仍不支持严格 requestId，不把 legacy 能力伪装成协议 v1。

- 当前开发分支：`feature/v0.8.2-tts-interruption-race`。当前 Draft PR：[#9](https://github.com/banmuxing/guifen-web-satellite/pull/9)，base 为 `ci-base/request-correlation-2026-12-13`，保持 Draft/open、未合并；不修改 main、不发布 Release/Tag。
- 历史 PR #7 及更早实验 PR 保持原状态；当前开发只在 PR #9 中继续。
- 9.1 播报期间有效插话判定：代码已提交到同一开发分支；独立 `PlaybackInterruptionDecision`、TTS GainNode 音量渐变、播报候选经唤醒授权/ASR 判定、无效候选恢复原播报、有效短指令打断和 KWS 快速路径均已接入生产链。自动化主测试 336/336、架构边界检查、TypeScript、Vite 生产构建及 Docker 构建/推送通过。用户完成真实设备验收：单独「嗯」「啊」、咳嗽/清嗓只降低播报音量后恢复；「停」可打断并进入识别；「嗯，我知道了」作为完整表达处理；咳嗽候选后紧接唤醒词和指令可正常接管；旧 ASR 迟到结果不干扰新交互；停止 ASR 服务触发失败后，恢复服务可重新唤醒、识别和播报，且旧指令未重复发送。9.1 真实设备验收通过，待完成最终文档封存与审查。
- 阶段 8.2 固定候选版：`v0.8.2-rc1` Pre-release，指向 `9badc3a77fc454dd36a99c8d705fcddf7b1c348e`；Docker 镜像 `ghcr.io/banmuxing/guifen-web-satellite:v0.8.2-rc1` 已由 Actions run #535 成功构建。用户已完成六组真实设备测试；咳嗽、短促“嗯”可能误触发打断，作为后续独立优化项保留。
- 历史稳定备份：`backup/v0.5.7-c-stable-2026-12-12`，提交 `8342725a3157cca3004fbd6b9f170fbd8e9bfbb8`。
- v0.5.6 Release / Tag 保持原样，指向 `6f6474decb1bf4c5e2533035efb37206a00c1a24`。
- 阶段 6.5 最终代码与文档基准已具备创建独立 Pre-release 快照的条件；Release 是否已由用户发布，以 GitHub Releases 页面实际状态为准，不在此预设。
- 阶段 7.2 提交 `dc43624` 的主测试 158/158、VAD 测试 81/81、架构检查、TypeScript、Vite 生产构建及 Docker 构建推送均通过。阶段 7.3 在提交 `a763fc3` 修正测试导入路径后，主测试 159/159、VAD 测试 42/42、架构检查、TypeScript、Vite 生产构建及 Docker 构建/推送均通过。镜像标签：`ghcr.io/banmuxing/guifen-web-satellite:sha-a763fc3`；digest：`sha256:fb95d70f82df23dcdd265f4792cb0fbbd0181689e1e52cc01bf388f27926ebcf`。此前 151/152 的失败原因已排除。
- 当前设备回归：手动录音、自主监听、单句唤醒+指令、播报打断等项目通过；连续交流曾出现一次偶发未自动发送/未回应现象，用户随后复测恢复正常。该问题暂列待查，不判定为 ASR 服务端拥堵，也不影响继续开展独立的架构审查。
- 阶段 7.4 镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-72a1a9d`；digest：`sha256:eb9d6fa932c12981637baa1f41a437783262332c03259ae43c5e8440bb6a6bb4`。代码与 CI 已通过。用户随后在修复后的整条语音链路中确认能够正常交流，说明 AudioPayload 的正常识别/交互路径已实际运行；但手动录音回放/下载、异常拔麦等 7.4 专项清单没有独立完整验收，记为部分覆盖。
- 阶段 7.5 镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-4b66ae4`；digest：`sha256:19b0311feec6d41fa98c9a817f80aa4349494090bf500e7ef6c17e1f81bf887b`。主测试 163/163、VAD 42/42、架构检查、TypeScript、生产构建和 Docker 推送通过。随后 Nestor Manifest 未实现 `IDENTIFY` 能力声明已在 `48d40e3` 修复，用户确认卫星连接正常并可正常交流。
- 连续交流偶发未回应问题继续保留为待查项；本轮不修改 `main`，不合并 PR，不发布 Release。

### 当前状态判定规则

- **代码完成**：实现已提交到当前功能分支。
- **自动化通过**：测试、类型检查、生产构建及适用的 CI 工作流通过。
- **当前设备验收通过**：用户在明确的实际设备/浏览器上完成指定回归；不自动代表跨设备兼容。
- **Release 已发布**：必须以 GitHub Release 页面中的实际 Tag、目标提交和发布状态为准。
- **已合并**：只有 PR 显示 merged，才表示进入目标分支；当前 PR #9 尚未合并。

### 当前架构治理结论

阶段 6.1–6.5 已完成。阶段 6.5 的最终职责边界为：

- `createBrowserSatelliteAudioDependencies.ts`：浏览器组合根，选择并装配具体实现。
- `BrowserSatelliteAudioController`：协调注入能力、处理页面用户动作、维护 UI 状态投影；不持有底层设备资源。
- `TerminalCapabilities`：终端输入、录音/回放和语音输出资源能力。
- `ContinuousListeningService`：自主监听与 PCM/VAD 采集生命周期。
- `WakeWordProvider`：具体唤醒引擎能力及生命周期。
- `WakeWordSessionCoordinator`：唤醒授权、语音片段交接和会话超时。
- `SpeechInteraction`：ASR 识别、串行处理和识别状态。
- `BrowserAudioDiagnostics` / `BrowserPlaybackInterruptionCoordinator`：音频诊断/AEC 重配置与播报插话捕获协调。
- `ConversationController`：后台连接、消息传输与后端事件生命周期。

阶段 6.5 没有理由继续为了减少行数而拆分控制器，也没有理由新增通用事件总线或第二个总管家。下一阶段应先审查核心层依赖方向与终端能力契约，不直接进入 0.5.8 功能堆叠。

## 当前能力

### 终端连接与交互

- Vue 3 + TypeScript + Vite 网页终端。
- 浏览器设备身份、当前 Nestor Satellite 配对、连接和重连。
- 文字消息收发通过 `BackendAdapter` 契约与具体 Nestor SDK 隔离。
- 当前 Nestor 实现位于 `NestorAdapter`；Nestor 只是当前后台适配器，不是桂芬儿永久核心。

### 本地音频感知与隐私门控

- 用户主动开启自主监听；`BrowserMicrophoneSession` 以引用计数共享麦克风音轨。
- `BrowserAudioFrameSource` 只负责将共享麦克风流转换为连续单声道 PCM 帧；它不申请或释放麦克风音轨。
- 平台无关的 `AudioFrameSource` 契约统一 PCM 帧、采样率和单调时间戳；`VoiceActivityMonitor` 只消费帧并运行 RMS 端点检测。
- `ContinuousListeningService` 负责候选片段、预缓存、音频边界和插话捕获，不再直接创建 AudioContext 或读取 MediaStream 音频帧。
- RMS VAD 只负责声音候选与片段边界；Sherpa Silero 负责本地人声活动确认。
- Sherpaw KWS 独立接收麦克风 PCM，识别唤醒词“桂芬儿”，不受 Silero 前置门控。
- 未唤醒的环境声音留在本地，不上传 ASR。
- 唤醒词与指令同段时，按 KWS 时间戳在本地裁剪唤醒词，再提交指令音频。
- 本地模型使用浏览器 IndexedDB 缓存（缓存可用时）。

### 连续对话、插话与语音输出

- 唤醒后建立 30 秒连续交流会话；只有本地有效人声刷新用户活动时间。
- ASR 排队/识别、中枢等待和助手播报不被误计为用户空闲时间；助手活动只延长已有会话，不创建新会话。
- 有效唤醒会话内采用 Sherpa 语音证据驱动端点：已确认人声后 2200ms 无新的人声活动才结束；未确认候选噪声使用 650ms 短端点。
- ASR 任务通过 `SerialTaskQueue` 串行执行，前一任务失败不阻塞后续任务。
- TTS 使用 Provider / Manager；当前默认 Edge-TTS。播放、队列、取消合成和打断由 `SpeechOutput` 管理。
- 播报期间 KWS、RMS 和 Sherpa 继续本地运行；候选人声先触发平滑降音量，再经唤醒授权与 ASR 判断。单独语气词恢复原播报；有效文本才停止 TTS 并进入 FIFO。KWS 唤醒词仍保留即时打断。
- 插话缓存仅存在浏览器内存，预缓存最多 4 帧、单段上限 20 秒；未通过唤醒授权的音频不会上传 ASR。
- 手动录音、回放和下载仍保留，并与自主监听共享麦克风资源管理。

### KWS / VAD Provider 边界

- `WakeWordProvider` 定义启动、停止、PCM 输入、队列刷新、状态和唤醒采样位置等契约。
- `SpeechPresenceDetector` 定义 16 kHz PCM 人声活动检测契约；`SpeechPresenceGate` 定义连续监听所需的片段级门控契约。
- `WakeWordService` 仍是当前 Sherpaw 实现；`SherpaSpeechPresenceDetector` 仍是当前 Silero 实现。
- 浏览器默认实现通过 `src/terminal/browser/providers/` 工厂装配；`BrowserSatelliteAudioController` 可注入替代 Provider，不直接绑定具体引擎类。
- 这一步只完成依赖边界和注入点，不代表已经提供用户可见的运行时切换界面，也不代表已完成另一套 KWS/VAD 引擎。

### AEC 诊断

- 可读取浏览器实际应用的 AEC、降噪、自动增益、采样率和声道设置。
- 可在自主监听期间重新申请音轨进行 AEC 开/关对照。
- 本地输入 dBFS 只是浏览器处理后音频强度，不是 ERLE，也不能直接代表 AEC 消除量。
- 手机和笔记本观察到正向迹象；台式机蓝牙音响链路结果波动。完整 AEC 与跨设备验收仍未完成。

## 当前设备验收记录

阶段 6.1–6.5 的当前设备回归已按各阶段记录完成；本节列出的结果仍仅代表实际参与测试的设备与浏览器。

v0.5.7-C 三阶段在当前用户测试设备上的结果：

1. **播报期间本地人声观察：** 静默播报与键盘/敲击噪声未触发候选确认；用户普通说话与连续说话通过 Sherpa 确认。
2. **播报期间插话与打断：** 静默播报不误打断；普通插话、唤醒词加指令可打断并进入识别；旧 TTS 队列被清空。
3. **有效会话内自然接续：** 1–2 秒思考停顿、连续交流、噪声干扰及停顿后继续说话的用户回归测试 1、2、3、4 完整通过。
4. **ASR 串行排队：** 原“上一段语音仍在识别”拒绝错误已改为串行排队；用户完成连续交流回归。
5. **会话计时：** 用户有效交流与助手处理/播报期间的计时保护已修正并完成当前设备回归。

这些结果是当前设备验收，不是对所有设备、浏览器、蓝牙链路和声学环境的承诺。Sherpa VAD 只判断语音活动，不识别说话者身份。

## 当前明确未完成

- 跨设备、跨浏览器的完整实时双工和系统性 AEC 验收。
- 说话者识别、声纹和身份授权。
- 摄像头、图片理解、屏幕感知和传感器输入。
- Windows 原生、Android、ESP32 等独立终端。
- 第二套 KWS / VAD 引擎和运行时切换 UI；目前完成的是 Provider 契约与注入点，默认仍为 Sherpaw/Sherpa。
- ASR / TTS 的运行时配置切换与健康检查；当前工厂仍选择固定默认 Provider。
- `AudioFrameSource` 与 `AudioInputCapability` 平台无关契约已建立；浏览器适配器、共享输入租约、设备异常状态、设备变化通知、显式恢复和消费者迁移均已完成代码实现。跨平台的 Windows / Android 等具体适配器、设备选择 UI 与跨设备真实验收仍未完成。
- `App.vue` 已退回页面展示与用户交互入口；浏览器音频服务装配由 `BrowserSatelliteAudioController` 协调，唤醒会话由 `WakeWordSessionCoordinator` 管理，后台连接由 `ConversationController` 管理。AEC 诊断与播报插话交接已进一步拆成独立模块；`BrowserMicrophoneSession` 也增加异步申请与 dispose 竞争保护，旧请求完成时会自行停止过期音轨，不能覆盖新请求。
- 麦克风申请与销毁的 generation 保护及两项自动化竞态测试已实现；浏览器真实生命周期、音轨意外 ended 和 ASR 队列背压仍需专门验证。
- Nestor 之外的中枢适配器和迁移验证。
- 独立身份、长期记忆、规划、权限策略和工具执行系统。

## 目标架构与当前实现边界

目标结构：

```text
Web / Windows / Android / ESP32 等终端
                 ⇅
平台终端能力适配（采集 / 播放 / 摄像头 / 传感器）
                 ⇅
可替换感知与表达能力（KWS / VAD / ASR / TTS / 视觉）
                 ⇅
终端控制与会话协调层
                 ⇅
BackendAdapter（稳定的中枢通信契约）
                 ⇅
桂芬儿独立核心（身份 / 记忆 / 理解 / 推理 / 规划 / 权限）
                 ⇅
任务执行层（MCP / 工具 / 自动化 / 结果验证）
```

**当前实现并未完全达到目标架构。** `BackendAdapter` 已隔离 Nestor；ASR/TTS 有 Provider / Manager，但默认 Provider 仍由工厂固定选择；KWS/VAD 已形成第一层 Provider 契约；终端通用接口目前覆盖语音输出与手动录音，浏览器扩展由终端工厂统一拥有共享麦克风会话。`BrowserSatelliteAudioController` 是浏览器平台运行时，不是跨平台终端契约；`App.vue` 仍保留聊天消息与 Nestor 连接协调。

## 主要代码边界（现状）

| 路径 | 当前职责 | 后续治理方向 |
|---|---|---|
| `src/core/` | 中枢通信和部分终端能力契约 | 明确完整、平台无关的终端能力接口 |
| `src/terminal/browser/` | 浏览器麦克风会话、录音/回放、PCM 帧源、AudioWorklet、SpeechOutput 与浏览器 KWS Provider | 集中承载浏览器 API 和平台资源生命周期；未来由平台无关终端契约约束 |
| `src/services/audio/` | 平台无关 PCM/DSP 工具与音频处理逻辑 | 不放置 MediaStream、navigator 或 AudioContext 等浏览器资源实现 |
| `src/services/vad/` | RMS、Sherpa 人声门控、连续监听和插话缓存 | 逐步隔离 VAD Provider 与会话策略 |
| `src/services/wake-word/` | 预留给平台无关唤醒业务逻辑（当前浏览器 Sherpaw 实现已归位） | 具体 KWS Provider 按平台放入终端适配层 |
| `src/services/asr/` | ASR Provider / Manager | 配置化选择、超时、取消与背压 |
| `src/services/tts/` | TTS Provider / Manager 与 Edge-TTS HTTP 客户端 | 保持合成协议与管理逻辑平台无关；浏览器播放实现位于 `terminal/browser/` |
| `src/interaction/` | ASR 交互、串行队列、`WakeWordSessionCoordinator`、`ConversationController` | 保持平台无关；协调语音会话和中枢消息契约 |
| `src/adapters/nestor/` | Nestor SDK 适配与适配器工厂 | 保持 SDK 依赖仅存在于该目录 |
| `src/App.vue` | Vue 页面、状态绑定、聊天展示和用户操作转发 | 只保留展示与交互入口，不放业务状态机或平台服务装配 |

## 架构骨架优化路线图（当前分支持续执行）

> 本节是当前分支后续架构治理的执行清单与进度基准。后续每完成一个阶段，都应同步更新本节的状态、代码位置、自动化结果和真实设备验收结果。若本文其他早期段落与本节状态冲突，以本节为当前进度准绳，并在后续文档整理时消除旧描述。

### 优化目标

把 Web Satellite 建设成真正可替换、可扩展的终端，而不是一个与 Vue、浏览器 API、Nestor 或某套语音引擎绑定的语音网页。

最终需要满足：

1. **终端与中枢分离：** 更换 Nestor 或其他中枢，不应迫使卫星重写本地感知、会话和设备能力。
2. **平台与核心分离：** 浏览器专属 API 只存在于浏览器适配器；核心契约不依赖 Vue、DOM、MediaStream、AudioContext 或具体 SDK。
3. **能力与实现分离：** KWS、VAD、ASR、TTS、音频输入/输出和视觉能力均通过稳定契约接入，具体 Provider 可替换。
4. **职责边界清晰：** 页面只负责展示和用户交互；控制器负责协调，不成为新的巨型单体；服务只负责清晰、可测试的业务职责。
5. **资源生命周期可靠：** 麦克风、播放、模型、订阅、队列和异步任务均有明确所有者、释放顺序、失败处理和恢复语义。
6. **隐私与权限优先：** 未唤醒环境音留在本地；监听、摄像头和工具执行有明确授权、可见状态和停止/撤销路径。
7. **进度可验证：** 单元测试、类型检查、生产构建、Docker 构建、真实设备验收分别记录，不能相互替代。

### 当前进度总览（2026-12-12）

| 阶段 | 工作内容 | 状态 |
|---|---|---|
| 0 | 稳定基线与历史进度封存 | **已完成** |
| 1 | 页面与业务协调职责拆分 | **代码已完成** |
| 2 | KWS / VAD Provider 边界 | **第一阶段已完成** |
| 3 | 共享麦克风所有权与 AudioInputCapability | **代码已完成** |
| 4 | 输入异常生命周期、设备变化与显式恢复 | **代码已完成** |
| 5 | 手动录音中断安全收尾 | **代码、CI 与当前设备真实验收已完成** |
| 6 | BrowserSatelliteAudioController 职责审查与收敛 | **6.1–6.5 全部完成、自动化通过并完成当前设备验收** |
| 7 | Core 纯净度与依赖方向审查 | **7.1–7.6 已完成；7.4 设备专项回归部分覆盖；连续交流偶发 ASR 排队/未自动发送仍单独待查** |
| 8 | 音频输出与终端能力边界 | **8.1 只读审查已完成；8.2 音频输出可靠性治理进行中，CI 已通过，真实设备验收待进行** |
| 9 | BackendAdapter 与中枢替换验证 | **待验证** |
| 10 | 全链路回归、文档收敛与阶段封存 | **后续阶段；尚未启动** |

### 阶段 0：稳定基线与历史进度封存

**状态：已完成**

- v0.5.7-C 的本地人声检测、播报打断、有效会话内自然接续已在当前用户测试设备通过。
- ASR 串行任务队列和会话生命周期计时保护已完成当前设备回归。
- 稳定回滚锚点为 `8342725a3157cca3004fbd6b9f170fbd8e9bfbb8`，位于 `backup/v0.5.7-c-stable-2026-12-12`。
- 稳定备份分支不因后续架构治理而覆盖。
- 当前开发仍在 `feature/v0.5.4-speech-gate`；PR #7 保持 Draft、未合并。
- 本轮架构治理不以发布新版本为前提；未经用户明确授权，不改 main、不合并 PR、不发布 Release。

### 阶段 1：页面与业务协调职责拆分

**状态：代码已完成，自动化检查通过；本轮架构重构后的完整真实设备回归仍需逐步补齐。**

已完成：

- `App.vue` 从约 866 行缩减到约 450 行，主要负责 UI 状态、页面展示、用户操作和事件转发。
- 唤醒授权、唤醒指令交接和会话生命周期由 `WakeWordSessionCoordinator` 管理。
- 后台连接、消息发送和事件转发由 `ConversationController` 管理。
- Nestor SDK 通过 `NestorAdapter` 和独立工厂接入。
- 浏览器音频服务由 `BrowserSatelliteAudioController` 统一装配和协调。

验收要求：

- `App.vue` 不重新承载音频状态机、唤醒会话规则或 SDK 具体实现。
- 页面不直接申请麦克风、不直接创建具体 KWS/VAD 引擎。
- 不以行数作为唯一标准；拆分后必须让依赖方向、职责和测试边界更清晰。

### 阶段 2：KWS / VAD Provider 边界

**状态：第一阶段已完成，自动化检查通过。**

已完成：

- 在 `src/core/AudioDetectionProviders.ts` 定义 `WakeWordProvider`、`SpeechPresenceDetector` 和 `SpeechPresenceGate`。
- 浏览器默认 Sherpaw KWS 与 Sherpa Silero VAD 通过 `src/terminal/browser/providers/` 工厂装配。
- `WakeWordService`、`LocalSpeechPresenceGate` 等具体实现不再成为业务协调层的唯一依赖。
- `StreamingPcmResampler.ts` 从具体 KWS 服务中独立出来。

尚未完成：

- 第二套可运行的 KWS / VAD Provider。
- 用户可见的引擎选择与运行时切换。
- 多引擎切换时模型加载、资源释放、错误恢复和性能对照规范。

验收要求：

- 新增或替换 KWS/VAD 实现时，不修改会话业务规则。
- Provider 停止、释放、异常和重复启动均有自动化测试。
- 没有第二套实现前，不宣称“多引擎切换已完成”。

### 阶段 3：共享麦克风所有权与 AudioInputCapability

**状态：核心契约、浏览器适配器和消费者迁移均已完成代码实现，自动化检查通过。**

已完成：

- `src/core/AudioInputCapability.ts` 定义平台无关的输入能力、处理选项、诊断、输入租约和释放契约。
- `TerminalCapabilities` 暴露统一的 `audioInput` 能力。
- `BrowserAudioInputCapability` 将浏览器麦克风流转换为平台无关的 PCM 帧租约；`MediaStream` 等浏览器类型不泄漏到核心层。
- 终端组合根创建唯一 `BrowserMicrophoneSession`；手动录音和自主监听共享同一个物理麦克风资源所有者。
- `ContinuousListeningService` 通过 `audioInput.acquire()` 获取租约，只消费 `AudioFrameSource`。
- AEC 重配置和输入诊断通过能力契约进行，不再让连续监听服务直接操作浏览器麦克风会话。
- 释放顺序明确：先停止帧消费，再释放租约；终端销毁时先停止消费者，最后释放共享音轨。

验收要求：

- 手动录音和自主监听不能各自隐式创建第二个麦克风会话。
- 租约释放幂等；旧租约的迟到释放不得影响新音轨。
- 任何消费者停止或失败都不得误释放其他消费者正在使用的输入流。

### 阶段 4：输入异常生命周期、设备变化与显式恢复

**状态：代码与自动化检查已完成；自主监听断开/恢复已完成当前设备测试。**

已完成：

- 输入状态覆盖 idle、requesting、live、device-lost、permission-denied、unavailable 和 disposed。
- 浏览器音轨 `ended`、权限拒绝和设备列表变化可通过平台无关事件向上层报告。
- `devicechange` 只作为设备列表变化通知，不擅自推断当前麦克风已经断开。
- 不自动切换设备、不自动重复申请权限；由用户主动重新开启触发恢复。
- 旧音轨租约清理完成后才允许新输入建立；资源引用按具体 MediaStream 管理，避免旧流迟到释放影响新流。
- 常见浏览器错误已归一化，界面不暴露原始浏览器异常对象或设备标识。

当前设备验收：

- 自主监听过程中断开麦克风后，监听进入 stopped。
- 系统设备变化提示正确，没有假装仍在监听，也没有自动切换或自动申请权限。
- 重新连接麦克风后，由用户主动重新开启监听，恢复成功。

尚需补充：

- 不同浏览器、不同音频设备和系统休眠/唤醒后的兼容性回归。
- 输入设备长期占用、快速拔插和并发 acquire/release 的更多压力测试。

### 阶段 5：手动录音中断安全收尾

**状态：代码、自动化检查与当前设备真实验收均已完成。**

已完成：

- `BrowserAudioInput` 订阅共享麦克风生命周期。
- 录音期间活动音轨意外结束时，停止 MediaRecorder。
- 丢弃当前不完整录音块，不生成有效音频交给 ASR。
- 释放对应的麦克风租约，更新录音状态并报告中断。
- 普通 `devicechange` 只提示，不会中止仍然有效的录音。
- 组件销毁时解除生命周期订阅。

当前设备验收：

1. 手动录音过程中拔出麦克风，页面正确显示“麦克风音轨意外结束，可能是设备断开或系统权限发生变化”，交互状态进入错误态。
2. 不完整录音没有提交给 ASR，也没有产生识别结果。
3. 录音按键恢复原位；重新连接麦克风后，可以再次点击手动录音。

**验收结论：当前用户测试设备通过。** 中断音频未提交，录音状态与资源完成收尾，重新连接后可恢复录音。此结论仅覆盖本次实际测试的设备与浏览器，不代表跨设备兼容性已全面验证。

### 阶段 6：BrowserSatelliteAudioController 职责审查与继续拆分

**状态：6.1–6.5 全部完成代码、自动化检查和当前设备真实验收，并已封存。**

阶段 6.1 已完成：

- 将具体浏览器服务装配移至 `createBrowserSatelliteAudioDependencies.ts`，明确它是浏览器组合根。
- `BrowserSatelliteAudioController` 改为接收终端、ASR交互、连续监听、会话协调、诊断、插话协调及 KWS/VAD Provider 的工厂依赖；控制器只依赖对应窄接口，不再直接导入并创建这些具体实现。
- 控制器不再把组合根和交互协调逻辑混在同一模块；默认生产实现仍由浏览器组合根创建，Sherpaw/Sherpa、Faster-Whisper、Edge-TTS 的默认选择未改变。
- 新增 `BrowserSatelliteAudioController.test.mjs`，覆盖手动录音交接与识别文本转发、连续监听启停、播报期间暂停/恢复、dispose 幂等和资源释放。
- 为 Node 22 原生 TypeScript 测试运行器，将控制器构造器改为显式字段赋值；控制器测试不再加载浏览器具体服务实现。
- 自动化：6.1 提交 `b743b14` 的主测试 112/112、VAD 79/79、TypeScript、生产构建、Docker 和 PR 检查通过。
- 当前设备回归：用户确认 1–5 项全部正常——语音输出、手动录音/ASR、自主监听唤醒与回答、播报打断后恢复监听、关闭/刷新/重新开启后的麦克风资源状态均正常。

当前边界：

- 这一步只建立依赖注入与测试边界，没有改变语音业务规则、音频阈值、唤醒时序、ASR队列或TTS策略。
- 本次组合根迁移已通过当前用户设备回归；该结论仅覆盖本次实际测试设备和浏览器，不代表跨设备全面兼容。

6.2 最终代码提交 `f7a0582`：主测试 120/120、VAD 测试 79/79、TypeScript 检查、Vite 生产构建、Docker 构建/推送，以及 PR 事件 Web/VAD 检查全部成功。镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-f7a0582`；摘要：`sha256:5dc0efc9734363eea7682e437265cdc5cd33876efd571b4edd44463400deaf70`。用户于 2026-12-12 确认该镜像当前设备真实回归通过，覆盖语音输出/打断、连续交流、AEC诊断切换、手动录音与回放；结论仅限本次实际测试设备和浏览器。阶段 6.2 代码、自动化、当前设备验收全部完成并封存。

6.2 本轮已完成的状态审查与修正：

- **ASR 忙碌状态：** `SpeechInteraction.isProcessing` 是业务判断来源，包含当前识别任务和排队任务；`asrProcessing` 仅用于页面忙碌提示与按钮展示。唤醒会话超时判断直接读取 `SpeechInteraction.isProcessing`。
- **唤醒状态：** `wakeWordState` 表示 KWS 引擎生命周期（disabled/loading/ready/error）；`wakeSessionActive` 表示唤醒授权会话是否有效。二者不是同一状态，页面提示已改为“唤醒会话已激活”。
- **TTS 状态：** `SpeechOutputCapability.isSpeaking` 是合成、播放或队列处理中的真实状态；`isPlaybackActive` 只表示扬声器正在实际播放。控制器的会话忙碌判断、监听暂停和 AEC 保护读取能力状态；`speaking` / `playbackActive` 仅用于 UI 投影。手动录音回放 `recordingPlaying` 仍是第三种独立状态。
- **AEC 诊断：** 当前 AEC 开关和采样率从 `AudioInputCapability.getDiagnostics()` 实时读取，不再根据可能过期的页面投影决定切换方向或采样率。AEC 切换忙碌锁由 `BrowserAudioDiagnostics` 内部持有，页面的 `aecDiagnosticBusy` 只是展示投影；浏览器未报告 AEC 状态时显示未知并禁用切换，不再猜测默认值。
- **状态提示：** `microphoneStatus` 是手动音频交互区域的最近事件提示，包含采集、ASR、录音回放和识别文字交接；`continuousListeningStatus` 是自主监听/唤醒区域的最近事件提示，包含监听、人声门控、唤醒会话和播报插话。两者都不是资源生命周期状态，也不参与业务判断；多个事件写入方是有意的“最近事件优先”展示策略，不为追求单一写入者而强行合并。真实状态分别由服务/能力的枚举和属性提供。
- **测试覆盖：** 新增测试验证 ASR 忙碌、唤醒会话投影、TTS 真实状态、AEC 实际设置读取、未知状态处理和 AEC 内部并发保护。

6.3 手动录音工作流审查已覆盖开始、停止、异常中断、快速重试、回放和 dispose：

- **并发启动：** 麦克风权限申请未完成时，多个启动请求共享同一个启动 Promise，不会重复创建录音器。
- **并发停止：** 多个 stop 请求共享同一个完成 Promise，录音只提交一次；没有有效音频时不创建空 Blob。
- **异步停止与快速重录：** MediaRecorder 先变为 inactive、stop 事件尚未完成时，新录音必须等待旧录音器完成事件收尾和旧麦克风租约释放。
- **停止期间拔麦：** 录音标记为中断，丢弃部分 chunks；旧 stop 事件负责统一清理，之后才允许重试，不向 ASR 提交截断音频。
- **自发 MediaRecorder error：** 即使没有手动 stop Promise，也通过独立的 recorder-finalization 门槛等待 stop 事件；错误后的迟到事件不能覆盖新录音。stop 失败时解除旧录音器事件回调并执行确定性清理。
- **dispose：** 活动录音或正在收尾的录音均按取消处理，丢弃部分音频并等待录音器最终收尾；不会等待可能长期挂起的浏览器权限提示。
- **回放竞态：** 通过回放代次识别迟到的 play Promise；停止或销毁后，旧 Promise 不得恢复播放状态，也不能覆盖后续回放。
- **录音与回放互斥：** 开始录音前停止已有录音回放；录音期间拒绝启动回放，避免扬声器声音重新进入麦克风。
- 新增测试覆盖并发停止、空录音、停止期间重录、停止过程中拔麦、自发录音器错误后重试、迟到回放 Promise，以及录音/回放互斥。

**自动化验收：** 最新代码提交 `14ba0601d2dfad5e6fd77b82914666d1b0087b79`。主测试 **132/132**、VAD 测试 **79/79**、TypeScript 检查、Vite 生产构建、Docker 构建与推送均成功。固定镜像：

- `ghcr.io/banmuxing/guifen-web-satellite:sha-14ba060`
- 摘要：`sha256:d0a98315e09cbb29914bd9ad1a3b18c070dc8596498fdee8de61d27be795c969`

**当前设备真实回归：通过。** 用户完成本阶段手动录音、快速停止/重录、拔麦中断、回放停止/重播、录音与回放互斥及页面刷新恢复测试，反馈正常。该结论仅覆盖本次实际测试设备与浏览器，不代表跨设备全面兼容。

后续步骤：

1. **6.2 状态所有权（已封存）：** 状态所有者、UI 投影、事件提示和 AEC 诊断边界审查完成；自动化与当前设备回归通过。
2. **6.3 手动录音工作流（已封存）：** 并发停止、快速重录、拔麦收尾、回放竞态和录音/回放互斥均完成代码、自动化与当前设备验收。
3. **6.4 自主监听与唤醒装配（已封存）：** KWS/VAD 装配、异步队列、启停竞态及输入异常联动已完成审查、自动化和当前设备验收。
4. **6.5 控制器收敛：** 基于前面结果判断哪些职责确实需要独立模块，避免为了减行数制造抽象。

通过标准：

- 每个模块有明确的单一主要职责和生命周期所有者。
- 不出现两个模块同时拥有同一资源或重复维护同一状态。
- 关键协调逻辑可在不启动 Vue 页面和真实浏览器 UI 的情况下进行单元测试。
- 重构前后语音行为保持一致，并由真实设备回归确认。


### 阶段 6.4：自主监听与唤醒装配审查（已封存）

**当前代码审查结论：**

- `createBrowserSatelliteAudioDependencies.ts` 是浏览器组合根，集中选择当前 Sherpaw KWS、Sherpa Silero Gate、连续监听服务、唤醒会话协调器及终端能力；核心 Provider 契约不依赖模型供应商。
- `ContinuousListeningService` 从共享 `AudioInputCapability` 获取 PCM 帧；每帧先交给 KWS，再交给本地人声 Gate。Sherpa 不能成为 Sherpaw KWS 的前置门槛，安静的“桂芬儿”不能因 Sherpa 漏检而失去唤醒机会。
- `ContinuousListeningService` 负责候选分段、人声证据、插话缓存和端点；`WakeWordSessionCoordinator` 负责唤醒授权、KWS 队列 flush、唤醒词裁剪、ASR 准入和会话超时。两者通过窄接口协作。
- 已发现控制器启停入口存在异步竞态：连续监听启动尚未完成时，重复触发可能重复进入启动流程；页面销毁与 KWS 启动交错时，旧启动流程可能在销毁后继续申请麦克风。
- 已在 `BrowserSatelliteAudioController` 增加自主监听转换 Promise：重复切换共享当前转换；dispose 等待转换收尾；唤醒引擎启动完成后若控制器已销毁，不再启动麦克风。

代码提交：

- `3ff12399e7d1dcf0ced08cf3add584c89badcb2e`：串行化自主监听生命周期转换。
- `623c2b7a98ae6e7bc926b16ab7fc46965255b68f`：新增并发启动与 dispose 竞态测试。
- `835e21654cd241b640f30a6a65d3df5b9f52c584`：为 KWS 增加运行代次隔离；stop/restart/dispose 会使旧推理结果失效，并将 KWS reset 与音频推理统一串行化。
- `5a1a5eee0a69d7909d14ed6fe370e960cd55b62c`：新增 stop/restart 和 dispose 期间迟到 KWS 结果的测试。
- `5d63704daaeff7ccd18b8fc89d0984e83a8a6c31`：麦克风输入进入 device-lost / permission-denied / unavailable 时，控制器同步停止 KWS，避免没有有效音频源时唤醒引擎仍显示 ready。
- `aa2a5c7fab7e9aaeafa2fe76b5473c9ea0df23fc`：新增麦克风异常时停止 KWS 的控制器测试。

**自动化验证：通过。** 最新 PR Web 检查主测试 **137/137**、TypeScript、Vite 生产构建成功；PR VAD 检查 **81/81**、官方唤醒词 token 校验、TypeScript、生产构建成功。对应运行：Web `48974874550` / push `48974870480`；VAD `48974874515` / push `48974870545`。Docker 构建与推送 `48974870610` 成功。固定镜像 `ghcr.io/banmuxing/guifen-web-satellite:sha-aa2a5c7`，摘要 `sha256:4ab3ef8858ffbfa5c266836c0eedefe269d4d94c0902dcd2cb58b9bc7c9dc14a`，对应代码提交 `aa2a5c7fab7e9aaeafa2fe76b5473c9ea0df23fc`。**当前设备真实验收：通过。** 用户于 2026-12-12 确认本阶段四项测试全部通过：正常唤醒、自主监听时拔麦并停止、重连后主动恢复监听、播报期间唤醒打断。该结论仅覆盖本次实际测试设备与浏览器，不代表跨设备全面兼容。

**阶段 6.4 结论：** KWS 运行代次隔离、推理/reset 串行化、监听启停并发保护和麦克风异常时 KWS 停止均已完成代码、自动化、Docker 镜像和当前设备验收。没有调整 Sherpaw/Sherpa 算法、阈值或唤醒词；未唤醒环境音仍只在本地处理。

**接下来继续审查：**

1. KWS 异步处理队列在 stop/restart/dispose 交错时，迟到检测是否可能重新打开已关闭的唤醒会话。
2. 麦克风异常中断时，KWS、Sherpa Gate、会话授权和 UI 状态是否一起进入一致的停止/可恢复状态。
3. 播报暂停、用户插话、唤醒会话与端点模式切换时，回调是否可能重复或丢失。
4. 为上述边界增加可重复自动化测试；保持现有 Sherpaw/Sherpa、阈值、唤醒词、ASR/TTS 和已验收语音行为不变。

本阶段不新增引擎、不做算法调参、不开放未唤醒环境音上传，也不启动 0.5.8 功能开发。

### 阶段 6.5：控制器职责收敛（已完成并封存）

**阶段 6.4 封存依据：**

- 代码：aa2a5c7fab7e9aaeafa2fe76b5473c9ea0df23fc。
- 自动化：主测试 137/137、VAD 81/81；TypeScript、Vite 生产构建、官方唤醒词 Token 校验均通过。
- Docker：ghcr.io/banmuxing/guifen-web-satellite:sha-aa2a5c7，摘要 sha256:4ab3ef8858ffbfa5c266836c0eedefe269d4d94c0902dcd2cb58b9bc7c9dc14a。
- 当前设备：用户确认正常唤醒、拔麦停止、重连后主动恢复、播报期间唤醒打断四项全部通过。
- 验收范围仅限本次实际测试设备与浏览器。

**第一轮控制器审查结论：**

- 初始审查时 BrowserSatelliteAudioController.ts 为 418 行；加入必要的销毁保护后当前为 435 行。行数没有减少，也不是本阶段目标。
- BrowserAudioDiagnostics、BrowserPlaybackInterruptionCoordinator、WakeWordSessionCoordinator、SpeechInteraction、ContinuousListeningService 已各自承担明确业务职责；阶段 6.5 不重复拆出同类“管理器”，也不把状态机搬到另一个大文件。
- createBrowserSatelliteAudioDependencies.ts 已负责选择具体浏览器 Provider 和服务工厂；控制器仍负责把服务事件接到状态投影与会话协调器。这仍是需要继续审查的边界：区分必要的运行时协调与不必要的构造/回调装配耦合。
- 控制器直接管理手动录音、录音回放、自主监听、AEC 切换等用户动作，但真实录音/回放状态和资源由 TerminalCapabilities 所有；连续监听状态由 ContinuousListeningService 所有；唤醒授权由 WakeWordSessionCoordinator 所有。此方向保持不变。
- dispose 已改为共享唯一 teardown Promise：并发调用者等待同一轮完整资源释放；session dispose 出错时仍通过 finally 释放监听、KWS 和终端资源。
- dispose 后的麦克风、监听、AEC、录音回放、TTS 开关和播报入口均拒绝新操作，避免迟到调用重新申请设备或恢复输出。

**阶段 6.5.1：控制器销毁边界（代码、自动化与当前设备验收已完成）**

- 测试先行提交：8a266ab8d2687e5e9275169d15c67be2dadfdb37，覆盖并发 dispose 必须等待同一轮资源销毁，以及 dispose 后用户动作不能重新申请音频资源。
- 代码提交：e3de2f56430e76597c33d4f93d0f143a00641722。
- 主测试 **139/139**、VAD 测试 **81/81**；TypeScript、Vite 生产构建、官方 Sherpa 唤醒词 Token 校验通过；PR Web/VAD 检查均成功。
- Docker 镜像：ghcr.io/banmuxing/guifen-web-satellite:sha-e3de2f5；摘要 sha256:c36fc1463d085a7712040b774073d9ce2b54e3cae3e4a9debdc25c75caf3d7a7。
- 用户已使用该阶段后续固定镜像完成当前设备回归；验收范围仅限本次实际设备和浏览器。

**下一轮审查：** 继续检查构造期间回调时序、销毁后迟到事件、启停请求交错与事件转发职责。先补测试，再决定是否有必要调整装配结构；不制造通用事件总线，不为减行数搬家。

### 阶段 7：Core 纯净度与依赖方向审查

**状态：7.1–7.5 代码与自动化验证完成；7.6 最终只读审查完成，文档已同步。阶段 7 整体已封存。**

目标：`src/core/` 只定义平台无关的能力契约、数据结构和核心规则，不承载浏览器实现或供应商 SDK。

检查清单：

- [ ] 检查 core 是否直接或间接导入 Vue、DOM、window、navigator、MediaStream、AudioContext。
- [ ] 检查 core 是否导入 Nestor SDK、Sherpaw、Sherpa、Edge-TTS 或其他具体 Provider。
- [ ] 检查 interaction 与 services 是否错误依赖 terminal/browser 实现。
- [ ] 检查适配器依赖核心契约的方向是否单向清晰。
- [ ] 对确实属于平台差异的功能，通过终端能力契约注入，不用运行时全局对象探测替代抽象。
- [x] 为当前已成立的关键依赖方向建立自动化约束与架构测试，防止后续回退。
- [x] 阶段 7.2：移除 Interaction 对 Services 的直接依赖，以交互层端口注入 ASR 与唤醒音频处理能力。
- [x] 阶段 7.3：将浏览器麦克风会话、Web Audio 播放、AudioWorklet 与 IndexedDB/Sherpaw KWS 实现归入 `terminal/browser/`，并增加 `services` 禁止直接依赖浏览器运行时 API 的架构检查。
- [x] 阶段 7.4：完成音频载荷与中枢协议边界审查；正常语音交互链路已随 7.5 修复后设备验收得到部分覆盖，完整专项清单未全部独立验收。
- [x] 阶段 7.5：完成 BackendAdapter 通用性审查；Nestor 修复后连接及正常交流已通过当前设备验收。
- [x] 阶段 7.6：完成 Core/Interaction/Services/Terminal/Adapters 依赖复核、契约边界审查、架构检查器局限评估与文档收敛。

通过标准：

- 核心层可在 Node 测试环境独立导入和测试。
- 更换浏览器实现不需要修改核心会话规则。
- 具体 Provider 只能通过契约进入业务流程。


**阶段 7.2：Interaction 依赖倒置（代码与 CI 已完成；设备回归基本通过，保留一项偶发问题）**

- `SpeechInteraction` 仅依赖 `interaction/SpeechRecognitionPort.ts` 中的 `ASRTranscriptionPort`，不再导入 `ASRManager` 或 `ASRProvider`。
- `WakeWordSessionCoordinator` 仅依赖交互层定义的 `SpeechRecognitionPort` 与 `WakePhraseAudioProcessor`；唤醒裁剪通过组合根注入，不再直接导入 Services 的 WAV 编码工具。
- `WakeWordCommandGate` 与 `WakeAcknowledgement` 作为会话授权规则归入 `interaction/`，对应测试同步归位。
- 浏览器组合根负责将 `createASRManager()` 与 `trimMonoPcm16Wav` 接入交互端口；具体服务实现不向上泄漏。
- 架构检查已升级为禁止所有 `interaction -> services` 源码依赖，不再保留六条历史例外。
- 新增 `SpeechInteraction.test.mjs`，覆盖端口调用、请求串行化、错误恢复和无效音频拦截；唤醒协调器测试覆盖音频裁剪端口注入。

**验收边界：** 该阶段只改变依赖方向和测试，不改变唤醒授权、音频裁剪、ASR 串行队列及会话计时规则。CI 通过不代替用户当前设备回归；Blob 音频载荷跨平台化留待后续审查。

**设备回归遗留观察（2026-12-12）：** 连续交流过程中曾偶发出现“上一段语音正在识别，当前语音已排队等待处理”，随后桂芬儿没有自动回应；当时最近录音显示为 `audio/wav`、约 `0.38 秒`，状态提示播报期间插话音频已保留在本地、尚未通过唤醒授权上传 ASR。用户随后再次测试恢复正常。当前无法确认是 ASR 请求耗时/队列等待、播报插话短片段、唤醒授权时序，还是后端上一条消息仍处于 `sending` 状态导致识别文本仅进入输入框而未自动发送。**暂不定性为 ASR 服务端拥堵，不做未经复现的修复；保留为待查问题。** 后续如复现，优先记录当时是否仍在等待上一条回复、是否处于 TTS 播报、ASR 状态变化、识别结果落点（聊天消息或输入框）及相关日志。此问题不阻断阶段 7.3 的独立依赖归位审查，但在阶段 7.2 设备回归记录中保持未关闭。

### 阶段 7.3：浏览器专属实现归位

**状态：代码结构调整、自动化验证及 Docker 构建/推送已完成；提交 `a763fc3` 的主测试 159/159、VAD 42/42、架构检查、TypeScript 和 Vite 生产构建通过。未改变音频行为和业务规则。**

已归位的浏览器实现：

- `BrowserMicrophoneSession` 及其生命周期测试：`src/terminal/browser/`。
- `SpeechOutput` 及其播放队列测试：`src/terminal/browser/`。
- Sherpaw `WakeWordService` 及其模型缓存/Worker 生命周期测试：`src/terminal/browser/providers/`。
- AudioWorklet 处理器：`src/terminal/browser/audio/`。
- 浏览器终端工厂、BrowserAudioInput、KWS Provider 工厂和 BrowserAudioFrameSource 已更新为新位置。
- `StreamingPcmResampler`、TTS Provider / Manager、ASR Provider、RMS/VAD 算法和会话业务逻辑仍留在 `services`；它们不直接拥有浏览器设备或页面运行时资源。
- 架构检查新增规则：`services` 不得直接引用 MediaStream、AudioContext、AudioWorklet、MediaRecorder、IndexedDB、navigator、window 等浏览器专属运行时 API。

本阶段只调整实现归属与依赖边界，不改变麦克风租约、录音中断、KWS 模型缓存、唤醒判定、VAD 端点、TTS 队列或播报打断行为。若 CI 暴露路径/构建问题，先修复后再进入 7.4。

### 阶段 7.4：平台无关音频载荷与中枢协议边界

**状态：代码与自动化验证已完成；正常语音交互路径获得当前设备部分验收，完整专项回归未全部独立执行。**

- 新增 `src/core/AudioPayload.ts`，以 `ArrayBuffer` 承载音频字节，以 `mimeType` 描述编码格式，并可携带 `durationMs`、`sampleRate`、`channels` 元数据。
- `TerminalCapabilities`、`SpeechRecognitionPort`、`WakePhraseAudioProcessor`、`ASRProvider`、`SpeechInteraction`、`WakeWordSessionCoordinator` 和 VAD WAV 编码服务均使用 `AudioPayload`，不再把浏览器 `Blob` 当作跨层契约。
- 浏览器 `MediaRecorder` 仍在 `BrowserAudioInput` 内部产生 `Blob`，并在终端边界转换为 `ArrayBuffer`；浏览器回放与下载在终端/UI 边界重新构造 `Blob`。
- OpenAI-compatible ASR Provider 只在具体 multipart HTTP 传输边界把 `AudioPayload` 转成 `Blob`；文件扩展名按 MIME 类型识别。浏览器二进制类型不得回流到 Core、Interaction 或服务算法。
- 架构检查新增约束：Core / Interaction 禁止 `Blob`、`BlobPart`、`File`、`FormData`；服务契约和算法也禁止这些类型，唯一允许的转换边界是具体 ASR HTTP Provider。
- TTS 服务原本就使用 `ArrayBuffer`，保持不变。`BackendAdapter` 仍只传递文本与唤醒事件；本阶段没有将音频直接发送给 Nestor，也没有改变唤醒授权、ASR 串行队列和片段交接规则。
- 自动化结果：主测试 **161/161**、VAD **42/42**、架构检查、TypeScript、Vite 生产构建、Docker 构建与推送全部通过。
- 镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-72a1a9d`；digest：`sha256:eb9d6fa932c12981637baa1f41a437783262332c03259ae43c5e8440bb6a6bb4`。
- **设备验收范围说明：** 用户在 Nestor 初始化修复后确认卫星连接正常并可正常交流，覆盖了当前 ASR/AudioPayload/后台交互的正常路径；但手动录音回放与下载、麦克风异常中断等 7.4 专项清单未逐项独立回归。因此本阶段设备状态记为“部分覆盖”，不写成完整专项验收通过。


### 阶段 7.5：BackendAdapter 通用性审查

**状态：代码、自动化验证和当前设备连接/正常交流验收已完成；第二种中枢替换验证仍待后续阶段。**

- `ConversationController` 不再接收 Nestor 专属的 `core`、`room` 参数；工厂契约只接收通用 `deviceId` 和回调。
- Nestor 的服务地址与房间配置由 `App.vue` 组合根闭包注入 `createNestorBackendAdapter`，不再进入 Interaction 控制器。
- 从通用 `BackendAdapterCallbacks` 移除 Nestor 专属的 `onBehavior`、`onIdentify` 诊断回调；Nestor SDK 事件不再泄漏到页面。
- Nestor 特有的唤醒事件文本仍由 `NestorAdapter` 内部翻译；通用契约只表达“唤醒词已听到但没有附带指令”。
- `sendText()` 与 `notifyWakeWithoutCommand()` 的布尔返回值语义明确为“适配器本地接受”，不代表远端已确认送达；连接生命周期由 `AbortSignal` 控制。
- 当前接口仍是轻量文本/事件通信契约；没有宣称已经通过第二种中枢的替换验证，也没有为了假想的异步后端提前引入复杂状态机。
- 自动化结果：主测试 **163/163**、VAD **42/42**、架构检查、TypeScript、Vite 生产构建、Docker 构建与推送全部通过。
- 镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-4b66ae4`；digest：`sha256:19b0311feec6d41fa98c9a817f80aa4349494090bf500e7ef6c17e1f81bf887b`。
- **当前设备验收：** 用户在移除未实现的 `IDENTIFY` 声明后确认卫星连接正常、可以正常交流。该结果关闭了本次 Nestor 初始化故障；不代表第二种中枢替换验证已完成。

### 阶段 7.6：最终只读审查与文档封存

**状态：已完成。** 本阶段只审查和收敛文档，没有修改语音行为或扩大功能范围。

- 以代码提交 `ccd613a297f6a920edd93faae4088e285b1348e6` 为审查基准；Nestor 初始化能力声明修复位于 `48d40e3cba797862855bf852148d1159dd89035c`。
- 复核 `core` 只依赖 `core`；`interaction` 依赖交互层/核心契约；`services` 依赖服务内部与核心契约；Nestor SDK 仅由 `src/adapters/nestor/` 导入；浏览器实现位于 `src/terminal/browser/`，由浏览器组合根装配。
- `AudioPayload` 使用 `ArrayBuffer` 与 MIME 元数据；浏览器 `Blob` 留在录音/播放/下载边界，ASR HTTP Provider 仅在 multipart 传输边界转换为 `Blob`。
- `BackendAdapter` 保持文本与唤醒事件的通用契约；Nestor 服务地址、房间、SDK 和唤醒事件文本协议仍留在 Nestor 适配器边界。当前没有第二种中枢实现，故不宣称已验证跨中枢替换。
- 当前架构检查是源码级启发式扫描，不是 TypeScript AST 分析器；它主要识别静态相对路径导入和若干关键 API/类型名，不覆盖所有间接依赖、运行时依赖、循环依赖或所有动态导入形式。当前 `tsconfig` 没有路径别名；未来若引入别名或新的模块加载方式，应同步增强检查器。
- 连续交流偶发 ASR 排队/识别后未自动发送仍作为独立待查项；不得推断为 ASR 服务端拥堵，也不因阶段 7 封存而关闭。
- 阶段 7.4 的正常语音交互路径已在当前设备运行，但其手动录音回放/下载、异常拔麦等专项清单未全部独立验收，保留为部分覆盖。
- 未修改 `main`、未合并 PR #9、未发布 Release。

### 阶段 8：音频输出与终端能力生命周期

**状态：进行中。** 本阶段优先治理已经存在的音频输出与输入资源生命周期，不扩展到视觉、不更换 Nestor、不建设记忆或复杂自主执行，也不为尚无真实需求的能力预造空壳接口。

- **8.1 终端能力盘点与边界审查：已完成只读审查。** 确认现有分层方向正确，不做推倒重来或为减少行数而继续拆分。
- **8.2 音频输出可靠性：代码、CI 与当前设备验收均已完成。** `SpeechOutput` 已覆盖 TTS 等待 `AudioContext.resume()` 时被打断、语音开启等待 `resume()` 时关闭/销毁、音频解码期间打断，以及播放中取消后立即释放队列等待。播放取消主动结算当前播放等待，不依赖浏览器及时派发 `ended`；迟到的旧 `ended` 事件不能修改新音频状态。`SpeechOutput.dispose()` 共享同一个销毁 Promise，并阻止销毁后的开启与播报请求。合成失败、解码失败后的队列恢复均有测试覆盖。CI run #950 的架构检查、单元测试（174 项）、TypeScript 与 Vite 生产构建通过。用户使用固定镜像 `ghcr.io/banmuxing/guifen-web-satellite:v0.8.2-rc1` 完成六组设备测试：基础播报、播报打断、快速连续打断、语音开关、页面刷新、标签页关闭与恢复全部通过。另记录咳嗽和短促“嗯”可能误触发播报打断，留待独立优化；本轮不改变人声门控规则。
- **8.3 麦克风输入生命周期：代码、CI 与五项真实设备验收均已完成。** `BrowserAudioInputCapability` 在最后一个输入租约完成帧源停止并归还麦克风引用后发布 `idle`；仍有租约时保持 `live`；最后租约释放期间若存在新的申请则发布/保持 `requesting`，避免旧释放覆盖新申请状态。麦克风申请跨越销毁边界时会在创建帧源前复查 disposed，并归还迟到的麦克风租约；重复 `dispose()` 返回同一个清理 Promise，并等待已有帧源释放完成。新增 5 项生命周期测试；GitHub Actions run #955 的架构检查、单元测试、TypeScript 类型检查和 Vite 生产构建全部通过。真实设备专项验收已由用户逐项确认通过；本轮不新增扬声器设备选择或管理抽象。
- **8.4 统一终端事件与状态：代码与 CI 已完成，真实设备回归纳入 8.5。** 采用轻量 `CapabilityState` 契约，为能力提供 `snapshot / event / fault`，保留各能力自己的状态枚举，不引入全局 EventBus，也不把 UI message 当作程序判断依据。已完成核心类型与兼容性测试；麦克风与 TTS 观察契约；ASR、自主监听、唤醒引擎的状态/故障观察；后台连接的配对、连接与发送状态分离；Controller 状态投影和销毁生命周期审查。`ConversationController` 销毁后忽略迟到回调；`BrowserSatelliteAudioController` 修复 ASR 状态被录音停止回调覆盖，以及销毁期间停止自主监听造成的迟到状态更新。未更改麦克风采集、ASR 算法、人声门控、KWS 检测算法或 TTS 播放机制。最新提交 `3411fe161217a68791e1b8d4fa7bc03e297c99eb` 的 Validate #1016 与 Docker #592 均成功，单元测试 200/200、架构边界、TypeScript 和 Vite 构建全部通过。镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-3411fe1`；digest：`sha256:1963d894a289cf40dd8231c68aaf3b101e3752f46cdae980bf536c8e70806a3c`。
- **8.5 阶段验收与封存：已完成。** 用户确认全部设备验收通过；长语音 ASR 失败已解决。阶段 8.5 不再作为待办重复安排。

本阶段后续视觉、环境感知、其他传感器与多终端工作仍需独立设计，不在当前输入生命周期修复中提前实现。后续逐项设计：

- 音频输出：播放能力、播放队列、停止/取消、播放状态、设备异常和输出诊断。
- 摄像头/视觉输入：显式授权、采集生命周期、图像帧/快照交付、隐私状态和释放。
- 环境感知：本地事件、置信度、时间戳、来源和是否允许上传。
- 其他传感器：统一设备能力描述、状态和生命周期。
- 多终端：Web、Windows、Android、ESP32 分别实现平台适配器，不复制核心业务逻辑。

设计原则：

- 先定义真实需要的最小契约，再实现第一个适配器。
- 不为了“看起来完整”提前制造大量无人使用的抽象。
- 摄像头和持续感知默认关闭；没有授权不得持续采集或上传。
- 终端能力的缺失或故障应可单独报告，不应让其他能力状态失控。

### 阶段 9：BackendAdapter 与中枢替换验证

**状态：已有初步边界，完整替换验证待开展。**

已完成：

- `ConversationController` 依赖 `BackendAdapter` 契约。
- Nestor SDK 集中在 `src/adapters/nestor/`。
- Nestor 特有事件协议由 Nestor 适配器转换，页面和语音服务不应直接理解 Nestor SDK 细节。

待完成：

- 审查 BackendAdapter 是否只包含卫星与中枢之间稳定、必要的通信语义。
- 明确连接、认证、消息、事件、能力协商、断线重连和错误语义。
- 用模拟 BackendAdapter 验证 ConversationController，不启动 Nestor 也能测试。
- 未来增加第二种中枢适配器时，不修改唤醒、音频、会话和页面业务。
- 识别哪些身份、记忆和长期状态必须由独立中枢持有，哪些终端状态只属于当前设备。

通过标准：

- 替换后台适配器不要求修改终端能力实现。
- Nestor SDK 依赖不泄漏到 core、interaction 或页面。
- 断线、重连和中枢错误不会破坏本地唤醒和麦克风资源生命周期。

### 阶段 10：全链路回归、文档收敛与阶段封存

**状态：待开展。**

完成前述治理后统一执行：

- [ ] 主单元测试、VAD/KWS/音频能力测试全部通过。
- [ ] TypeScript 类型检查通过。
- [ ] Vite 生产构建通过。
- [ ] Docker 镜像构建与推送成功。
- [ ] 当前用户实际设备完成自主监听、唤醒、连续对话、插话打断、TTS、手动录音及异常恢复回归。
- [ ] 对未覆盖的设备和浏览器明确标记兼容性未知，不扩大验收结论。
- [ ] README、架构文档和各模块说明与实际代码一致。
- [ ] 保存阶段提交 SHA 和稳定回滚点。
- [ ] 由用户决定是否创建阶段 Release；不自动合并 PR。

### 每个阶段的固定工程流程

1. **审查现状：** 先读取当前分支真实代码和测试，不根据旧文档猜测。
2. **明确边界：** 写清本阶段解决什么、不解决什么，以及不允许破坏的行为。
3. **小步实现：** 优先复用现有分支；避免无必要的新分支和大规模重写。
4. **自动化验证：** 运行相关单元测试、完整测试、类型检查和生产构建。
5. **镜像验证：** 需要用户测试时，确认镜像标签确实包含最新代码提交及其后续文档提交。
6. **真实设备验收：** 明确给出测试步骤和通过标准；CI 通过不能代替真实设备验收。
7. **文档封存：** 更新本节状态、提交 SHA、测试结果、设备结果和未解决问题。
8. **保留控制权：** 不未经用户确认合并 PR、修改 main 或发布 Release。

**当前进度（2026-12-14）：阶段 8.1–8.5 已完成并封存。阶段 9.0 连续语音 FIFO 初步真实设备测试通过，停顿边界继续观察。阶段 9.1 播报期间有效插话判定已完成代码与自动化验证（主测试 336/336，架构边界检查、TypeScript、Vite 生产构建及 Docker 构建/推送通过），并由用户完成真实设备验收：无意识发声触发平滑降音量后恢复原播报；有效短指令可打断；完整表达不会被语气词前缀误过滤；KWS 在旧候选 ASR pending 时可快速接管，旧识别结果不会污染新交互；ASR 失败及服务恢复后监听链路正常。9.1 当前待做最终文档封存与审查。下一阶段拟进入 9.2 连续语音交付可靠性。严格 requestId 交付核心仍尚无真实协议 v1 后台，Nestor 0.7.0 仍是 legacy-uncorrelated。当前 PR #9 保持 Draft，main 未修改，不合并、不发布 Release/Tag。**

## Docker 镜像与部署

稳定主线镜像：

```text
ghcr.io/banmuxing/guifen-web-satellite:latest
```

v0.5.6 历史 Release 镜像：

```text
ghcr.io/banmuxing/guifen-web-satellite:v0.5.6
```

功能分支镜像：

```text
ghcr.io/banmuxing/guifen-web-satellite:feature-v0.5.4-speech-gate
```

使用开发镜像前，应确认其对应分支和提交。镜像构建成功不代表真实设备验收，也不代表已进入 main。

## 本地开发

```bash
npm install
npm run build
npm run dev
```

## 版本与分支约定

- `main`：稳定主线。
- 功能分支：开发、验证和架构治理；未经用户明确授权不合并。
- Draft PR：审查与追踪，不代表合并。
- Tag / Release：可指向功能分支提交作为回滚快照；发布不代表合并。
- Docker 镜像、CI、真实设备验收和 main 合并必须分别记录。
- 不未经用户授权修改 main、合并 PR 或发布 Release。

## 历史记录索引

- v0.5.7-B：浏览器音频处理诊断与 AEC 开关对照；当前只有阶段性正向观察，完整 AEC 未验收。
- v0.5.7-C：播报期间本地人声检测、TTS 打断与插话捕获、有效会话内 Sherpa 证据端点；当前设备三阶段验收通过。
- 2026-12-12：ASR 识别任务改为串行排队，避免上一段识别期间拒绝后续有效片段。
- 2026-12-12：会话空闲计时在有效人声、助手处理和播报期间的保护完成当前设备回归。
- 稳定备份：`8342725a3157cca3004fbd6b9f170fbd8e9bfbb8`，分支 `backup/v0.5.7-c-stable-2026-12-12`。

## License

MIT


## AudioInputCapability（核心契约与浏览器适配已完成）

当前开发分支已在 `src/core/AudioInputCapability.ts` 建立平台无关的音频输入契约，并将其纳入 `TerminalCapabilities`。契约只暴露 PCM 帧租约、处理设置、诊断状态和释放生命周期，不暴露 `MediaStream`、`MediaStreamTrack` 或 `AudioContext`。

浏览器适配器 `BrowserAudioInputCapability` 复用终端工厂创建的唯一 `BrowserMicrophoneSession`，每次 acquire 创建独立帧源租约；释放时先停止帧源，再释放共享麦克风 lease。手动录音仍复用同一个共享会话。

**迁移状态：核心契约、浏览器适配器、消费者迁移、异常生命周期、设备变化通知与显式恢复均已完成代码实现。** `ContinuousListeningService` 通过 `AudioInputCapability.acquire()` 获取帧租约；AEC 重配置与诊断通过能力接口完成。尚未完成的是 Windows/Android 等其他平台适配器、设备枚举/选择 UI、跨设备真实验收，以及是否需要更细的权限查询契约。

### AudioInputCapability 第二阶段：语音消费者迁移

连续监听服务已从浏览器专用 `BrowserMicrophoneSession` / `MediaStream` / 帧源工厂迁移到平台无关的 `AudioInputCapability`：

- `ContinuousListeningService` 通过 `audioInput.acquire()` 获得 `AudioInputLease`。
- `VoiceActivityMonitor` 只消费租约提供的 `AudioFrameSource`。
- 停止监听时先停止 VAD 帧消费，再释放输入租约。
- AEC 重配置通过能力接口读取实际诊断、释放租约、配置处理选项并重新申请租约；失败时尝试恢复原设置。
- `BrowserAudioDiagnostics` 通过 `AudioInputCapability.getDiagnostics()` 读取状态，不再直接访问浏览器麦克风会话。
- 浏览器终端组合根负责注入浏览器 PCM 帧源；语音服务不再引用 `MediaStream`、`navigator`、`window` 或 `BrowserMicrophoneSession`。

当前浏览器手动录音能力仍与自主监听共享同一个终端麦克风资源所有者。设备权限查询、枚举/选择、意外断开恢复策略仍未实现；跨平台适配器尚未开发。

### AudioInputCapability 第三阶段：输入异常生命周期

浏览器麦克风资源层现在监听活动音轨的 `ended` 事件，并通过平台无关的生命周期订阅通知上层：

- `requesting`：正在申请输入。
- `live`：输入已建立。
- `device-lost`：音轨意外结束，可能是设备拔出、系统音频路由变化或权限撤销。
- `permission-denied`：浏览器拒绝麦克风权限申请。
- `unavailable` / `disposed`：输入不可用或能力已释放。

设备音轨意外结束时，能力适配器会停止并释放所有 PCM 帧租约；连续监听收到异常状态后停止 VAD、清理缓存并进入 stopped，页面显示可理解的错误信息。权限拒绝不会自动反复弹窗，用户恢复网站权限后可主动重新开启监听。

浏览器通常不会通过 `ended` 事件精确说明设备拔出与权限撤销的具体原因，因此统一报告 `track-ended`，不猜测根因。当前没有自动重试、设备枚举或设备选择；这些仍是后续阶段。

### AudioInputCapability 第四阶段：设备变化与显式恢复

浏览器麦克风会话额外监听 `mediaDevices.devicechange`。该事件只说明系统音频设备列表发生变化，不代表当前麦克风一定断开，因此只发布 `device-change` 通知，不自动切换设备、不枚举或暴露设备标识，也不自动弹出权限申请。

设备异常后的重新申请通过用户再次开启监听触发。浏览器适配器会先等待旧音轨的所有 PCM 帧租约完成停止与释放，再申请新输入，避免旧租约的引用计数误释放新音轨。常见申请错误已归一化为权限拒绝、设备不存在、设备占用/不可读、配置不支持和未知错误。

本阶段仍不实现自动切换设备、后台自动重试或设备选择 UI；用户仍掌握重新授权和恢复时机。

另外，物理麦克风引用计数现在按具体 `MediaStream` 分组；每个消费者释放自己实际取得的流。即使旧流结束后新流已经建立，旧租约的迟到释放也不会减少新流的引用计数或停止新流。终端销毁时每条流只停止一次。

### 手动录音异常收尾

手动录音现在订阅同一麦克风会话的生命周期事件。活动音轨意外结束时，MediaRecorder 会被停止，当前不完整录音块被丢弃，不会作为有效录音交给 ASR；麦克风租约会按原始 MediaStream 释放，页面状态回报录音中断。设备列表变化只提示，不会中止仍然有效的录音。组件销毁时解除订阅。

---

## 历史进度记录（按时间顺序）

以下内容保留当时的历史记录。若其中的状态、提交或验收描述与本文开头的“当前版本与状态”及阶段 6 最终封存记录不一致，以当前基准为准；历史记录不代表当前待办。

- 当前分支：`feature/v0.5.4-speech-gate`。
- 当时的 Draft PR #7 状态记录；当前状态请以本文开头的当前版本与状态为准。
- 此处 `afd1fa6` 为较早历史 head；当前 head 已推进至 `0bab08f0161a3949510d11091df58a12b17fdc3c`。
- 手动录音中断安全收尾代码提交：`f032f327f00cef2923d99c19548c7cd6685e5185`；随后 README、架构文档和 VAD 文档继续提交，最新 PR head 包含这些代码和文档提交。
- 手动录音中断修复自动化：主测试 108/108；VAD 测试通过；TypeScript、Vite 生产构建、Docker 构建/推送及 PR 事件检查通过。
- 本轮最新文档提交后，功能分支镜像标签曾更新为 `sha-afd1fa6`；该镜像包含较早的手动录音中断代码提交 `f032f32`。用户进行本轮手动录音拔麦测试时，使用最新分支镜像或经确认包含该代码的提交镜像。
- 自主监听麦克风断开后进入 stopped、重连并由用户主动重新开启成功：当前设备第一轮验收通过。
- **手动录音中断安全收尾：当前设备真实验收通过。** 拔麦后录音中断并显示错误；不完整音频未提交 ASR；重新连接后录音按键恢复，可再次录音。
- 稳定回滚分支 `backup/v0.5.7-c-stable-2026-12-12` 与其提交 `8342725a3157cca3004fbd6b9f170fbd8e9bfbb8` 保持不变。
- 阶段 5 当前设备验收于 2026-12-12 完成：拔麦中断、无不完整 ASR 提交、重连后可重新录音。
- 本条是阶段 6.4 完成前的历史快照；阶段 6.4 和阶段 6.5 后续均已完成并封存，详见下方最终记录。
- 不改 main、不合并 PR #7、不改分支名、不发布新 Release。

### 后续更新记录模板

每完成一个架构阶段，在这里追加一条记录：

- 日期 / 阶段：
- 涉及模块：
- 代码提交 SHA：
- 自动化结果（主测试 / VAD / TypeScript / Build / Docker / PR CI）：
- 真实设备测试范围与结果：
- 未解决问题：
- 下一阶段：



### 历史记录：阶段 6.5.1 / 6.5.2 控制器生命周期与异步事件边界（2026-12-12）

- 阶段 6.5.1 已完成代码、自动化检查和当前用户设备真实回归；用户确认启动/停止、手动录音与 ASR、自主监听唤醒、刷新后重新申请麦克风均通过。验收范围仅限本次实际设备和浏览器。
- 当时记录为进行中；后续已完成代码、自动化和当前设备真实验收，详见本节最终封存记录。
- 控制器构造期间可能同步触发的播报状态回调先暂存，待所有依赖完成装配后再处理；SpeechInteraction 在创建终端前完成装配，避免终端工厂同步回调访问未初始化对象。
- 控制器销毁后忽略终端、KWS、连续监听、插话和 ASR 状态回调，防止旧运行实例继续修改页面状态。
- 麦克风启动/停止资源操作与控制器销毁共享等待边界；销毁会等资源操作收尾后再释放终端，但不会为了等待云端 ASR 结果而延迟麦克风释放。
- AEC 重新配置期间销毁会等待该次音轨重配置结束，再释放连续监听和终端资源。
- WakeWordSessionCoordinator 在 KWS flush、音频裁剪和 ASR 等异步边界后重新检查 disposed；销毁后的迟到识别结果不得再发往中枢。
- 已新增构造期同步回调、ASR迟到结果、KWS等待期间销毁、ASR等待期间销毁、麦克风申请期间销毁和 AEC 重配置期间销毁测试。
- 代码验证提交 c58963cb4db4d4b19579827ca6d9cd61bfd74bad：主测试 145/145、VAD 测试 81/81、TypeScript 检查、Vite 生产构建、官方 Sherpa 唤醒词 Token 校验、PR Web/VAD 检查和 Docker 构建/推送均成功。镜像标签 sha-c58963c 与 feature-v0.5.4-speech-gate；digest 为 sha256:8bba762a1a049411b2e1128bfa39273007a372553baeb9819e9fc081e7033a02。该提交是阶段 6.5.2 的中间验证点；后续阶段完成情况以最终封存记录为准。

- 用户于 2026-12-12 完成 sha-c58963c 真实设备回归并确认全部通过：手动录音启动期间刷新网页后麦克风可恢复；AEC 切换期间刷新网页后可重新开启自主监听且无资源冲突；正常唤醒、提问、等待回答和播报期间唤醒打断均正常。阶段 6.5.2 当前设备验收通过。此结论限定本次实际设备和浏览器，不代表跨设备全面兼容。


### 阶段 6.5：BrowserSatelliteAudioController 最终职责审查与封存（2026-12-12）

- 阶段 6.5.1 控制器销毁边界、阶段 6.5.2 初始化/迟到事件边界均已完成代码、自动化和当前设备验收。
- 最终只读审查确认：`createBrowserSatelliteAudioDependencies.ts` 是浏览器组合根，负责选择具体实现与工厂；`BrowserSatelliteAudioController` 只协调注入的能力、处理用户动作并维护页面状态投影；麦克风/录音/语音输出资源由 TerminalCapabilities 持有；自主监听由 ContinuousListeningService 持有；KWS 引擎由 WakeWordProvider 持有；唤醒授权和会话计时由 WakeWordSessionCoordinator 持有；ASR 排队与处理状态由 SpeechInteraction 持有；AEC诊断与播报插话分别由专用协调器持有；后端连接与消息传输由 ConversationController 持有。
- 未发现需要再拆出的第二个通用管理器或事件总线。控制器保留少量跨能力流程编排是其职责，不以行数为目标继续拆分；当前结构达到本阶段收敛目标。
- 阶段 6.5 整体完成。未启动 0.5.8，未合并 PR，未修改 main。Release 是否已由用户创建，以 GitHub Releases 页面为准。

### 2026-12-12：Nestor 卫星初始化异常修复并通过设备验证

- 当前设备回归发现：`卫星运行异常：device.identify is declared but the body has no identify()`。
- 原因已定位：`src/adapters/nestor/NestorAdapter.ts` 在 `Manifest.of(..., IDENTIFY)` 中声明了 `device.identify`，但实际 `body` 未实现 `identify()`；SDK 因能力声明与实现不一致，在卫星初始化阶段拒绝启动。
- 修正方向：网页卫星目前没有设备识别动画或硬件反馈实现，因此不应声明 `IDENTIFY`。已从 Manifest 移除未实现的能力声明，不使用空函数伪装能力，也不改变文字输入/输出、配对或语音链路。
- 修复提交：`48d40e3cba797862855bf852148d1159dd89035c`。
- **验收结果：自动化 CI 已通过；用户更新修复版本后确认卫星连接正常并可正常交流。Nestor 初始化异常关闭。**
- 此项属于 Nestor 适配器初始化契约问题，与此前连续交流偶发 ASR 排队/未自动发送现象分开追踪；后者仍保留为待查项。
