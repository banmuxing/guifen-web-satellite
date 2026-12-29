# 桂芬儿 Core｜独立身份与智能中枢

> **Core 是桂芬儿的内在中枢：身份、人格、对话连续性、长期记忆、认知与未来自主规划的权威所在。**

本分支：`core/main`  
项目总纲：[main 项目宪章](https://github.com/banmuxing/guifen-web-satellite/blob/main/README.md)  
Satellite 终端：[satellite/main](https://github.com/banmuxing/guifen-web-satellite/tree/satellite/main)

## 1. 本开发线的职责

Core 不等于某个大模型，也不等于 Nestor。模型只提供可替换的推理能力；Core 自己持有桂芬儿的身份、人格版本、记忆、会话连续性、权限与任务状态。

**Core 必须同时保持模型无关、终端无关和传输无关。** Core 不向 Satellite 暴露任何模型供应商 SDK、模型专属 Prompt/API 格式或密钥；设备通过版本化、平台无关的 API/事件契约接入。Web、Android、ESP32、Windows 和机器人可以采用不同技术栈，只需实现同一设备身份、能力声明、消息关联、错误恢复和权限契约。HTTPS 是当前传输选择，不是业务层依赖；未来可由适配层增加 SSE、WebSocket 或 MQTT，而不改变身份、记忆和对话领域逻辑。

Core 是桂芬儿身份、人格、长期记忆与高层决策的权威主体；终端是可替换的感知/表达/执行载体。终端可在本地运行实时音频处理、设备生命周期和运动安全闭环，但不能复制一套竞争性的权威人格、长期记忆或权限决策。

Core 负责：

- 身份与人格生命周期：草稿、审查、确认、版本化和后续演进。
- 对话、用户/会话隔离、请求幂等、历史与中断恢复。
- 长期记忆：来源、可信度、确认状态、有效期、纠正、撤回、删除与审计。
- 认知与上下文组织：按需检索，不把全部历史和人格全文塞给模型。
- 模型供应商适配、Token 预算、超时、限流、错误与用量账本。
- 后续自主目标、兴趣、日程、任务规划、权限策略和受控执行。

Satellite 负责采集、播放、唤醒、VAD、ASR/TTS、视觉输入和设备生命周期。Core 不接管浏览器麦克风，也不把终端能力直接写进人格/记忆模块。

## 2. 核心工程原则

1. **独立身份，模型可替换。** 人格与记忆不依附于 DeepSeek 或任何供应商。
2. **模块化单体优先。** 一个 Core Docker 服务，内部保持领域边界；不为每个概念新增容器。
3. **程序优先处理确定性任务。** 规则、过滤、授权、账本、限流和状态机不交给 LLM。
4. **按需检索上下文。** 只注入本轮相关、有效且允许使用的记忆；限制数量和长度。
5. **Token 与成本可观测。** 记录输入/输出/缓存用量；预算、熔断和超时由程序控制。
6. **SQLite 是权威存储。** 记忆和删除抑制账本必须可验证；不让模型或第三方记忆服务成为唯一数据源。
7. **最小权限与 fail-closed。** 设备默认只获得对话权限；Memory 和未来工具权限显式授予；账本异常时拒绝危险写入。
8. **成熟方案优先、禁止重复造轮子。** 每当遇到核心架构问题、复杂工程问题或关键能力缺口，必须优先查阅《同类开源项目参考与技术借鉴》及项目索引，研究成熟项目的设计、源码、测试、维护状态和许可证；确认没有合适方案前，不得轻易自行重造。优先复用成熟代码，其次借鉴成熟设计并适配 Core；只有存在明确差异化需求时才自行实现。外部代码必须经过许可证、安全、依赖和边界审查。所有借鉴成果必须融入桂芬儿统一的身份、记忆、权限、数据和运行时架构，不得引入第二个 Agent 作为桂芬儿的替代品。研究结论与新的优质项目应回写借鉴指南，形成持续积累。
9. **人格愿望不等于执行授权。** 自主目标、情绪表达和兴趣都不能自行扩大权限。

## 3. 当前架构

```text
Satellite / 其他终端
       │ HTTPS + Device Auth
       ▼
Core API
       │
       ├── Identity：身份与人格版本
       ├── Dialogue：用户、会话、消息、请求幂等
       ├── Memory：长期记忆与删除抑制账本
       ├── Cognition：上下文组织与模型调用编排
       ├── Model：Provider-neutral 模型接口 / DeepSeek Adapter
       ├── Agency（后续）：目标、日程、计划与主动性
       └── Authorization（逐步完善）：设备 Scope、工具权限与审计
       │
       ▼
SQLite + WAL / 外部模型 API
```

第一版采用 TypeScript/Node.js、SQLite + WAL、独立 Docker 容器、HTTPS API。模型服务在云端为主；API Key 只存在 Core 服务端配置中，不进入前端、日志或聊天记录。

## 4. 当前实现与生产状态（截至 2026-12-19）

### 已实现并进入当前 Core 主线的能力

- Model Provider-neutral 接口、DeepSeek Adapter、ModelService 和受保护的真实连接验收命令。
- Dialogue D1–D3：多轮对话编排、用户/会话隔离、请求幂等、历史限制、用量记录；不确定结果不自动重试。
- Memory M1–M6：SQLite 持久化、FTS5 检索、显式记住/提案/确认/纠正/撤回/删除、来源与可信度、有效期和敏感级别过滤。
- 删除抑制账本：JSONL 哈希链、checkpoint、intent/commit、旧 tombstone 引导、故障 fail-closed。
- M7.1–M7.4：Core API、设备配对认证、同源代理、独立 Core 文本测试面板、会话历史和请求状态恢复。
- M8.1：Memory HTTP API 与设备 Memory Scopes；`memory:read`、`memory:write`、`memory:delete` 分离授权。默认配对不自动获得 Memory 权限，写权限不隐含删除权限。

### 历史生产部署快照（只读核对：2026-12-17；不代表当前状态）

| 项目 | 当前证据 |
|---|---|
| 容器 | `guifen-core` running，Docker health 为 `healthy`；`/health/ready` 返回 ready，数据库与 Memory ledger 均报告 ok |
| 已部署镜像 | `ghcr.io/banmuxing/guifen-core:sha-2bd9654668d7d82f8bccc6279d1a0156825b0b72`；Digest `sha256:694e63229785f2000550ae1d8b735ea405f612eb57118288ec18ba4020b2704e` |
| Core 代码基线 | `f54531f81d550baaf82fbfc179f9d8480cc15e5c`；PR #58 仅增加 Identity 管理 API 的 HTTP 路由测试，未修改生产运行代码。后续为文档同步提交。生产镜像对应 PR #57 合并提交 `2bd9654668d7d82f8bccc6279d1a0156825b0b72` |
| 数据库 | schema migration v1–v12 均已应用；v12 `growth_events_and_agent_memory_provenance` 已在生产应用 |
| 管理中心 | `/admin`、session/login、overview、principals/devices、memories、growth-events、events、identity、analytics、timeline 等管理接口已返回 HTTP 200 |
| Identity | v1 `review`、v2 `draft`、v3 `review`（2026-12-17 已提交审核）；active identity 数量仍为 0。V3 SHA-256 为 `07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`，与冻结基线一致 |
| 正式设备 | “书房”有效，scope 为 `dialogue:read`、`dialogue:write`；没有 Memory 或工具权限 |
| Memory / Growth | `memory_items`、`memory_versions`、`memory_sources`、`growth_events`、`growth_event_audits` 当前均为 0；这符合尚未正式开始真实记忆与成长记录的阶段，不应人为填充 |
| 对话与模型 | `dialogue_turns`、`dialogue_messages`、`model_invocations` 均为 0；尚未完成正式对话验收 |
| 删除账本 | verify 通过；sequence=1、checkpointSequence=1、pendingReleaseIntents=0、activeTombstones=0、releasedTombstones=0 |
| SQLite 完整性 | `integrity_check=ok`，外键检查无异常 |
| Satellite | 当前分支已发布 `sha-0705c69` 镜像，Digest `sha256:a19b104d8912e94d804651ef13fa9e6bce3528c3455ce7331068414978f260a0`；Unraid 实际运行的 Satellite Tag/Digest 本次未核实，不将发布记录等同生产部署 |

生产状态来自用户在 Unraid 执行并提供的只读命令结果。生产镜像、生产数据库和开发分支 HEAD 必须分别记录，不能互相替代。

### 当前生产镜像验收（2026-12-19）

- 用户已在 Unraid 部署 PR #181：`ghcr.io/banmuxing/guifen-core:sha-4efcf7ccf9d1d94423dde23f62a210f220b671be`。
- Digest：`sha256:ba1a650941e76e5f89fa2e5c634fff01c14b501c2d161998b380a90b7f1f49e1`；实际运行镜像 ID：`sha256:27dc12b99cbab9e280818913b2df6f1c1e0356dc16eae9b624b79bdf3d965c5b`。
- 用户提供的生产只读检查：容器 running / healthy，重启次数 0，`/health/ready` HTTP 200，数据库和 Memory Ledger 均为 ok。
- 以上只证明 PR #181 已部署且基础健康检查通过。用户随后执行的网页/API双证据验收仍暴露网页正文输出与 GitHub API 结构化结果混淆；联网研究端到端验收不通过。
- Core 当前开发基线包含 migration v1–v18；本轮增加 migration v19 `dialogue_delivery_dispositions`。生产数据库的实际 schema version 必须以部署后只读查询为准，不能由代码版本推断。

### 第一阶段：联网研究证据与工具执行完整性（已合并）

- PR #182 已合并到 `core/main`，合并提交：`6988b7bec2c3298e3af436e1c9cba6c349b4405c`。
- Core CI：399/399 测试通过，0 失败；`npm audit` 0 vulnerabilities；Dockerfile/Compose healthcheck parity、Docker 构建与持久化启动 smoke test 均通过。
- Core 已确定性识别明确的网页读取、GitHub Releases API 核实和禁止搜索意图；明确禁止搜索时关闭外部搜索工具与供应商原生搜索后备。
- 指定网页与 GitHub API 证据在模型生成前分别执行、分别验收；缺少任何一项必需证据时，不允许用另一类证据替代。
- migration v18 `research_tool_executions` 持久化工具执行账本；不保存原始搜索词和网页正文，重启后未完成记录标记为 `indeterminate`。
- 本轮 migration v19 增加独立交付处置审计；`abandon_delivery` 不修改原 Turn 的 `indeterminate` 状态，不取消后台执行，也不重新提交请求。
- 生产镜像和数据库迁移状态需在每次发布前重新核验。v18/v19 是否已应用不得根据镜像标签推断。部署前必须备份整个 `/mnt/cache/appdata/guifen-core`，并将 Memory deletion ledger 纳入同一备份；部署后再执行网页/API故障注入验收。

### 当前尚未完成

- Core/Satellite 请求可靠性代码已合并并通过 CI；真实设备已通过设备配对、权限显示和刷新后连接恢复验收。真实消息成功、多轮对话、历史恢复、Core 重启恢复仍未验收。
- 首次尝试发送“在么”时 Satellite 显示消息未被后台接受。Core 代码在 Identity 未激活时会返回 `409 IDENTITY_NOT_ACTIVE`，且在保存用户消息、调用模型前拒绝；Satellite Adapter 已针对该错误生成 `not-executed`、不可重试的失败事件。两端代码与自动化测试吻合，但该次原始 HTTP 响应/requestId 未留存，故精确运行时错误码仍待证实。
- Identity V3 已由用户确认并冻结为正式人格基线；完整文档见 [Identity V3 正式基线](docs/identity-v3-approved.md)。V3 当前为 `review`、没有 active 版本；用户已明确授权并完成提交审核。激活是独立授权动作，未经用户明确授权不得激活。未来任何调整必须创建新版本，不得覆盖 V3。
- Memory API/UI 真实设备验收尚未开始；“书房”设备目前仅有 dialogue scopes，不具备 Memory 权限。不得为了方便扩大权限。
- Memory API 的端到端设备验收：读、写、确认、纠正、撤回、删除及删除账本验证。
- Cognition 上下文策略的持续完善：相关性、Token 预算、缓存命中、模型切换和失败处理。
- Agency 的兴趣、目标、日程、主动交流、学习与复盘尚未作为完整能力实现。
- MCP/外部软件/智能家居执行尚未开放；权限与审计门槛先于执行能力。
- 声纹身份识别尚未实现；其优先级高于视觉感知和高风险工具执行。

### P0–P5 智能体核心能力升级（2026-12-23 开发进度）

> 以下是开发分支能力进度，不等同于生产部署或真实设备验收。

- **P0 评测基线：** 已建立 100 条固定用例与人工评分协议；尚未完成 100 条正式运行和评分。
- **P1 上下文管理：** 已实现统一 Context Manager，保留安全上下文、Identity、当前用户消息和完整 user/assistant 历史组；有界上下文预算与实际记忆注入审计。
- **P2 跨会话连续性：** 已实现项目/承诺记忆优先召回；本次补齐持久化提取式对话摘要、来源哈希校验与失效重建、已确认项目/承诺状态快照、来源/版本/有效期复核，以及模型调用中的实际注入 ID 审计。
- **P2 边界：** 摘要是精选原文片段，不是模型生成的语义结论；项目快照只从仍有效的已确认记忆派生。自动候选提取与后台反思仍属于 P4。
- **P3 推理与任务规划：** 已实现首版持久化计划生命周期：模型提出结构化计划、Core 校验 DAG/风险/能力、用户明确接受、步骤依赖解锁、执行检查点与哈希、用户报告与人工验收、失败阻塞与显式重开。
- **P3 只读执行：** 已支持 `web_search`、`read_public_page`、`read_github_releases` 三类注册只读工具；计划必须先被接受，再由用户明确要求执行下一步。工具结果关联 Research Execution 审计和具体步骤，作为不可信证据进入回答；每轮最多执行一个计划工具步骤，不自动完成、不自动重试。
- **P3 恢复与边界：** Core 重启后，已完成但未登记的执行结果恢复为待验收；pending/indeterminate 执行阻塞且不重发。reasoning 步骤由对话协助，用户报告并验收；写入、删除、发布、设备控制、购买和账户/凭据操作仍需独立授权，当前计划执行器不会运行它们。
- **P3 后续增强：** 自动化证据判定、多步骤推理循环和更完整的重规划仍可继续增强；人工验收仍是最终状态门槛。
- **P2 发布记录：** PR #254 已合并（`67be6151daad14f400ebad089b7ca367ef81a46a`）；Core CI 525/525 通过。镜像 Tag：`ghcr.io/banmuxing/guifen-core:sha-67be6151daad14f400ebad089b7ca367ef81a46a`；Digest：`sha256:9164b4bfe1ed14e1a480b2c3d01bb37762`。
- **P3 发布记录：** PR #256、#257 已合并（最终提交 `25911db0acd5f2b499c50399630fefeea1c35ca6`）；Core CI 539/539 通过，0 失败；依赖审计 0 vulnerabilities；Docker 构建、健康检查一致性和持久化数据卷启动测试通过。镜像 Tag：`ghcr.io/banmuxing/guifen-core:sha-25911db0acd5f2b499c50399630fefeea1c35ca6`；Digest：`sha256:ae4b8fd275713fb55d6a2b6f64e8b325f509d40cdd73c763a413e12e673f4b6d`。
- **P4 Reflection/Dreaming：** 首版已合并并发布（PR #259；合并提交 `cdc55221f33dad7e19835a363acf870207abb3c4`）；Core CI 550/550 通过，0 依赖漏洞，Docker 构建和持久化启动测试通过。自动反思默认关闭；候选必须经用户审核，不自动改写 Identity/权限。镜像 tag：`ghcr.io/banmuxing/guifen-core:sha-cdc55221f33dad7e19835a363acf870207abb3c4`；digest：`sha256:0974c61c1c5a45ceb313ce392057c777296b70df70c5d2d248d88071cfcb6241`。详见 [P4 设计与验收](docs/core-p4-reflection-dreaming.md)。
- **P5 模型路由与持续评测：首版已合并并发布**（PR #262；合并提交 `0210ac3d6f2927822a65b742b39838ad99606930`）。Core CI **557/557 通过**，0 依赖漏洞，Docker 构建、健康检查一致性和持久化数据卷启动测试通过。Core Admin 已提供自动路由启停和决策审计查看；自动路由默认关闭，仅在价格已核验的 DeepSeek Flash/Pro 间按任务复杂度选择，高复杂度任务启用 reasoning。路由决策审计不保存 Prompt/记忆正文。镜像 tag：`ghcr.io/banmuxing/guifen-core:sha-0210ac3d6f2927822a65b742b39838ad99606930`；digest：`sha256:ccc24ab078efa0e6b7cc3f2c8134244edd0e43a3306c49a5204c862bc4375d31`。100 条真实能力基线仍未运行/人工评分；生产部署仍由用户控制。详见 [P5 设计与验收](docs/core-p5-model-routing-evaluation.md)。
- **生产边界：** 镜像发布不等于 Unraid 部署或真实对话验收；生产环境仍由用户控制。

### 成长记忆与上下文可靠性专项 A（2026-12-27）

> 当前开发重点：成长记忆可靠性优先于终端功能扩展。PR #325、#328、#329、#330 已合并；Core CI 分别为 757/757、757/757、759/759、762/762 测试通过，依赖审计均为 0 漏洞，Docker 构建与持久化启动 smoke test 通过。最新固定 SHA 镜像已发布；生产尚未部署。

- **已完成首个实现切片：** 连续性请求在词法召回不足时，增加一次有界的 project / commitment 已确认记忆兜底召回；明确偏好问题可定向召回 preference；仅在 PR / commit / issue / SHA / 版本等明确引用意图下提取 `#322` / `322` 等结构化编号作为独立检索候选，普通日期不会触发。所有路径继续复用 principal、确认状态、有效期、敏感级别和删除抑制约束。
- **历史证据边界：** Core 安全上下文明确区分“不可信指令”和“历史事实证据”。历史用户消息可证明用户曾表达、纠正或决定某事，但不能覆盖系统规则，也不能自动证明该决定仍然有效。
- **最终上下文审计：** 新增 migration v32，记录 Provider 实际 HTTP body 中每条消息的类别、长度、SHA-256，以及最终识别到的 memory ID；并将其与 Invocation 已选记忆逐条对照，标记未交付记忆；不保存 Prompt、记忆正文或用户消息正文。PR #328 已合并（`5e70e00964744108496aa54d08be8f1eb1e3f9ae`）。
- **回归测试：** 已新增无词法重合的项目/偏好记忆召回测试、PR 编号检索候选测试、最终 wire context manifest 隐私与分类测试、历史用户证据边界断言，以及记忆 ID 匹配/模拟裁剪不匹配测试。
- **发布记录：** PR #325 合并提交 `6211f2b2755f47179a60153ec41706234377f1a1`；镜像 `ghcr.io/banmuxing/guifen-core:sha-6211f2b2755f47179a60153ec41706234377f1a1`；Digest `sha256:704524f0f5ed17a584e196a72f19f00fc2c23234347f93db3adda15c309a929e`。`edge` 标签也已更新到同一 Digest。
- **记忆优先级（PR #329 已合并）：** 将已选中的已确认长期记忆从 optional 提升为 required，跨 Context Manager、Ollama 与 DeepSeek 预算裁剪保持一致；连续性摘要和普通历史可裁剪。必需记忆无法放入预算时 fail-closed，不静默丢弃。Context / Memory Policy 版本升至 v2。
- **PR #328 镜像发布：** `ghcr.io/banmuxing/guifen-core:sha-5e70e00964744108496aa54d08be8f1eb1e3f9ae`；Digest `sha256:820f5b647e73a5205f81e88071742e35ca38fb6cb6ffe3fe5f5c00e85a554614`，`edge` 同步更新。
- **PR #329 镜像发布：** `ghcr.io/banmuxing/guifen-core:sha-2453ce3eea435930d9407134760ea7e013b3246e`；Digest `sha256:96c0f27736102d30003ef7f3ea6446310b454c2e60f5ae15cf7863a4efc1ac70`，`edge` 同步更新。
- **召回质量 PR #330：** 已合并（`f6a12edf2a46ecc92119b77481b2ef2d8157811a`），CI 762/762 通过；镜像 `ghcr.io/banmuxing/guifen-core:sha-f6a12edf2a46ecc92119b77481b2ef2d8157811a`；Digest `sha256:eddf54d9291db6861d3c3bfc9607cb9c33156f2a40fc0560f7f03ba4348227bd`，`edge` 同步更新。
- **尚待完成：** 更全面的记忆召回固定评测、成长经验事件到长期成长记忆的提案/验证/回退闭环、迁移副本验证、生产部署与真实对话验收仍未完成。生产容器尚未更新；首次部署该版本时，Core 启动迁移会应用 v32，部署前需备份并在部署后核验。
- **下一步：** 建设 Growth Memory v1：把可验证的模型/工具经历形成有证据的成长事件，经过审核后再进入可检索成长记忆；补齐拒绝、纠正、版本与效果回退，再建立成长效果评测。

专项设计与验收记录见 [Core 成长记忆与上下文可靠性专项 A](docs/core-memory-context-evidence-v1.md)。

详细设计与验收范围见 [Core P2 跨会话记忆与项目连续性](docs/core-p2-cross-session-continuity.md) 与 [Core P3 推理规划与只读执行](docs/core-p3-reasoning-planner.md)。

## 5. 当前里程碑：Core 1.0 独立主体与日常交流闭环

Core 1.0 真实设备端到端闭环仍是生产验收门槛；当前开发重点先推进成长记忆与上下文可靠性，不抢跑视觉、机器人或大规模工具接入。闭环执行顺序、通过标准、生产基线与安全门槛统一记录在 [Core 1.0 闭环计划](docs/core-1.0-closure-plan.md)。

1. 只读复核生产 Core 基线、配置和现有 principal。
2. 保留用户已确认并冻结的 Identity V3；2026-12-17 已在用户明确授权后提交审核并只读核验为 `review`。激活仍须用户另行明确授权，当前不得自动激活。
3. 配对首台受控 Satellite 测试设备，先最小授权；需要 Memory 权限时单独明确同意。
4. 通过真实设备完成 Core 多轮文字对话、历史/请求恢复和模型失败验收。
5. 完成 Memory API/UI 的真实设备读写管理与删除账本验收。
6. Satellite 主文字/最终 ASR 语音轮次已接入显式选择的 Core/Nestor 统一会话；Core request-id status-query 适配器已进入主链路。
7. 当前收尾重点为真实消息状态/错误呈现、pending-turn 恢复、页面重载后请求重建、超时/重启/重复请求故障测试；设备配对和刷新恢复已通过，但正式对话尚未验收。
8. 每个切片分别记录 CI、镜像、生产部署与设备验收；未完成闭环前不启动大规模自主能力。

## 6. 记忆、上下文与 Token 规则

- 不把全部对话历史、人格全文或所有记忆逐轮发送给模型。
- 每轮只取最近必要上下文，并按 principal、确认状态、有效期、敏感等级和删除抑制规则过滤记忆。
- 结构化事实、普通规则、计时和权限检查由程序处理；只有需要语言理解、推理或生成的任务才调用模型。
- 资料抓取、网页抽取、去重、索引和普通数据整理尽量使用确定性程序；语义研究与反思按需调用模型。
- 对请求、模型、Token、缓存命中、延迟和失败进行可追溯记录；设置单次、每日和全局预算以及熔断。
- 任何摘要或缓存都不能覆盖 SQLite 中的权威数据，也不能绕过记忆删除与撤回规则。

## 7. 安全边界

- API Key 仅在服务端；不得写入前端、Git、日志或公开文档。
- 设备 Token 只存哈希；配对码短时有效；支持撤销。
- 默认设备仅有对话 Scope；Memory Scope 通过明确的配对参数授予。
- 所有写操作校验 principal、设备 Scope、来源与速率限制。
- 删除先写入 append-only ledger；账本无法验证时 fail-closed。
- 声纹只是身份信号，不是高风险操作的唯一授权依据。
- 自主任务、MCP、文件/代码/系统操作未来必须经过独立权限策略、确认、审计和结果验证。

## 8. 重要设计文档

- [Core 模型上下文预算策略（Ollama / DeepSeek）](docs/core-model-context-budget-policy.md)

- [Core 下一阶段施工路线图（模型凭据迁移、长期记忆与成长体系）](docs/core-next-stage-roadmap.md)
- [Core 2026-12-19 系统性审查记录](core-service/docs/core-system-audit-2026-12-19.md)


- [Core 1.0 基础能力现状与缺口评估](docs/core-1.0-foundation-gap-assessment.md)
- [Core 总体架构](docs/architecture.md)
- [Core Cognition 设计](docs/core-cognition-design.md)
- [Core Context 管理](docs/core-context-management.md)
- [Core Dialogue 设计](docs/core-dialogue-design.md)
- [Core 设备配对实现](docs/core-device-pairing-implementation.md)
- [Identity V3 正式人格基线（冻结、未激活）](docs/identity-v3-approved.md)
- [Core 成长管理中心内部能力审查](docs/core-growth-management-audit-2026-12-17.md)
- [Backend Protocol v1 一致性规格](docs/backend-protocol-v1-conformance.md)

### 2026-12-16 真实设备配对验收补充

- Core 管理中心显示设备“书房”有效，Scope 为 `dialogue:read`、`dialogue:write`。
- 对应 Satellite 终端 ID：`guifen-web-abc6e6a8-f30c-4dac-954d-dddaed27bf0e`；用户确认测试镜像 `ghcr.io/banmuxing/guifen-web-satellite:sha-b17fa40` 刷新后仍显示已连接。
- 本次只验收了设备身份、Scope 展示和凭证刷新恢复；没有完成成功对话，也没有激活 Identity/Memory。
- Core 管理员 IP 默认白名单包含 `192.168.0.0/24`、`10.100.0.0/24`（WireGuard）和 loopback；Fastify `trustProxy=false`。项目治理文档应明确这一 VPN 边界。
- Core 管理中心当前使用 `http://192.168.0.2:8788/admin` 局域网 HTTP 入口；管理员 Cookie 只有在 HTTPS 请求时才带 `Secure`，因此当前 HTTP 管理密码与会话 Cookie 在普通 LAN 链路上不加密。IP 白名单限制访问范围但不提供传输加密；应保持可信 LAN/VPN 使用，不经公网或不可信 Wi‑Fi 暴露，后续可单独规划内网 HTTPS。
- 只读代码审查发现 Satellite `CoreBackendAdapter.initialize()` 在没有 active conversation 时会自动创建一个空 conversation。它不会调用模型或写入用户消息，但与配对阶段不创建正式会话记录的目标不完全一致，列为后续修正。
- Core 启动时 `buildApp()` 调用 `openDatabase()`，而 `openDatabase()` 会自动执行尚未应用的数据库迁移；这与项目操作规范“生产数据库迁移需先核对/批准”的表述冲突。Core 启动还会初始化并回放 Memory deletion ledger。需要明确迁移审批/备份策略；本轮没有重启或触发迁移。

## 9. 进度记录模板

每个阶段更新时，记录：

- 日期 / 里程碑：
- 目标与范围：
- 分支 / Commit SHA：
- 实现状态：
- 自动化测试与安全检查：
- 镜像 Tag / Digest / 部署状态：
- 真实设备验收范围与结果：
- 已知问题 / 风险：
- 下一步与回滚方案：

---

旧版长篇 README 与阶段历史已保存在 [归档文档](docs/archive/README-before-core-entrypoint-2026-12-15.md)。归档内容用于追溯，不覆盖本 README 的当前状态。

## Core 成长管理中心（代码已合并并部署，领域数据验收仍待进行）

Core 管理中心已按五步计划实现并合并至 `core/main`（PR #57），并已随 Core 镜像 `sha-2bd9654668d7d82f8bccc6279d1a0156825b0b72` 部署到 Unraid。生产 schema v12 已应用，管理页面/API 已通过只读 HTTP 验收。PR #58 随后只补充身份激活管理 API 的路由测试，已合并且 CI 通过；该测试提交尚未单独发布镜像。**管理中心已部署不代表真实 Memory CRUD、成长事件或正式对话已验收。**

- Identity：版本不可变、SHA-256 核验、结构化差异、审核、明确激活和回滚草稿。用户确认的 V3 正式基线保存在 `docs/identity-v3-approved.json`，内容冻结、未激活；未来修改必须创建新版本。
- Memory：同一详情聚合来源、版本、事件和独立删除账本审计；删除正文不会从账本恢复。
- Analytics：仅对 Core 已持久化数据执行聚合查询，不产生人格或成长评分。
- Timeline：统一呈现 Identity、Memory、设备、对话、模型调用、成长事件及删除账本事件。
- 成长来源：桂芬儿自身经历、兴趣、偏好和观点变化均需记录证据引用；Core 可核验的记录标记 `system_verified`，外部/人工证据只能标记 `user_confirmed`，未核实事件不应进入已确认记忆。
- 权限：设备记忆删除权限独立为 `memory:delete`，不自动扩大旧设备权限；管理 API 继续受 LAN + 管理员会话保护。

Schema v12 新增成长事件来源与审计结构，并扩展 Memory 来源语义；该迁移已在 2026-12-17 随 Core 成长管理中心部署应用。未来 schema 变更仍须先审查迁移差异、备份 SQLite 与独立 JSONL ledger、在副本演练，并取得用户明确部署授权。


### 2026-12-17 A1 状态校准补充

- PR #58（`974cb2be27920b44bdc230b8123a9d71ba7fd5b9`）已合并，增加 Identity 激活管理 API 的 HTTP 路由测试，覆盖错误状态、错误哈希、错误确认文本及正确激活路径；没有修改生产服务代码。
- 正式设备“书房”仍有效且只拥有 dialogue scopes。临时设备 A/B 已验证 `memory:write` 不含删除权、`memory:delete` 不含写入权；测试设备均已撤销。
- V3 已提交审核，状态为 review；active identity 仍为 0。V3 内容冻结及提交审核均不等于激活授权。
- 正式对话、真实 Memory CRUD、删除/恢复故障注入、Core 重启后的真实设备恢复仍未完成。


---

## 2026-12-17 A3 Identity 状态更新（最新）

- V3 冻结人格文档未修改，生产数据库内容 SHA-256 仍为 `07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`。
- 用户已明确授权提交审核；2026-12-17 CLI 返回“已提交审阅：v3，当前状态：review”。
- 用户随后提供的只读核验：v1=`review`、v2=`draft`、v3=`review`；当前生效版本“尚无（人格未激活）”；V3 激活时间为空；哈希与冻结基线一致。
- 因此 V3 当前是 `review`，不是 `draft`，但仍未激活。提交审核与激活是两项独立状态变更。
- PR #76 已合并，补齐 Identity 回退草稿管理 API 的 HTTP-level 回归测试，并更新 `docs/core-identity-admin.md`。Merge commit `618804d47885279217c71daa4e26500457b67529`；Core Service CI run `49985721760` 全部成功。
- A3 已完成。A4 前置工作仅限代码/测试/文档只读审查与测试准备；未经用户单独明确授权，不激活 V3、不启动正式对话、不调用模型、不写真实 Memory、不扩大设备 Scope 或开放 MCP。


---

## 2026-12-17 A4 前置审查补充（最新）

### 只读审查结论

- Core 已覆盖 Identity 未激活前拒绝消息、requestId 幂等、并发重复请求、模型调用账本原子提交、模型失败分类、数据库重开后的 pending invocation 恢复，以及按 sequence 分页读取历史。
- Core HTTP 测试已覆盖真实对话请求/重放、历史读取、状态查询、Principal 隔离、Identity 未激活时不写消息且不调用模型、待恢复 turn 列表和固定快照 FIFO 分页。
- Satellite 已覆盖 Core 历史 API 请求契约、历史回调、requestId 恢复、断线/超时不自动重发、未知状态保持 FIFO 阻塞、整批恢复容量保护。恢复队列本地容量仍为 8，超过容量时 fail-closed，不扩容。
- 代码审查发现 Core 的 invocation claim guard 原先没有把更早的 `indeterminate` turn 作为会话顺序屏障。PR #79 已修正并增加回归测试；Core Service CI run `49987497561` 全部成功（依赖审计、build/test、Docker build、持久化卷 Smoke Test）。PR 已合并，合并提交 `932b57974067f8c2358f2aa37f9d8e123045d5bf`。
- PR #80 增加 Core 启动恢复到 HTTP 查询的集成测试：先在临时 SQLite 中留下 pending invocation，关闭数据库，再启动新 Core app；验证请求转为 indeterminate、原消息可查询、重放同一 requestId 不调用模型。Core Service CI run `49987852542` 全部成功。PR 已合并，合并提交 `38e31b862362d3d558f6aeeac41febcd6216bee`。

### A4 前置审查仍未覆盖的边界

- 尚无真实设备正式多轮对话验收；生产数据库目前无真实 dialogue turns/messages/model invocations。
- 尚无真实设备 Core 重启、网络中断、刷新后恢复以及超过 8 条 pending 的端到端验收。
- Satellite 当前自动化测试验证 Adapter/Coordinator/Session 回调，但没有完整浏览器 UI 渲染测试证明历史记录与错误提示在页面上呈现正确。
- Core 发生 indeterminate 后，后续同会话请求应被阻塞，不能通过换 requestId 绕过。PR #79 已合并，由 Core 自身守住该顺序约束。

### 当前安全边界

A4 前置代码审查与测试准备已完成；PR #79/#80 已合并；PR #79 合并提交 `932b57974067f8c2358f2aa37f9d8e123045d5bf`，PR #80 合并提交 `38e31b862362d3d558f6aeeac41febcd6216bee`。此项不授权 V3 激活、正式对话、真实模型调用、真实 Memory 写入、MCP/工具执行、设备 Scope 扩大或生产部署。生产 Core 镜像、Satellite 镜像、数据库、Caddy、Nginx 与设备权限保持不变。


---

## 2026-12-17：A4 正式对话与生产重启恢复验收（最新）

本节覆盖本文早期生产快照中“V3 未激活、无正式对话、Core 重启未验收”等过时状态；旧记录保留作为历史审计。

### 当前生产基线

- 镜像：`ghcr.io/banmuxing/guifen-core:sha-932b57974067f8c2358f2aa37f9d8e123045d5bf`。
- RepoDigest：`sha256:973994873293fc2f55cc970159778d984b72df04d3854769a3167c7114e6fb9e`。
- 容器：`guifen-core`，正常重启后 `running/healthy`。
- 就绪接口：`/health/ready` HTTP 200，`database=ok`、`memoryLedger=ok`。
- Satellite 代理连通性：HTTP 200，`reachable`。
- 升级前备份：`/mnt/cache/appdata/guifen-core-backups/guifen-core-pre-932b579-20261217-142806.tar.gz`；SHA-256 `b7445169b5c7594d41ba4ca07c30228ec36e6ea7dca66be48ad2b7f945adedfa`。

### Identity 与正式对话

- Identity V3 ID：`e74b6306-34c2-4174-9988-15e0591afc2d`，version 3，status `active`；V3 SHA-256 `07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`，与冻结基线一致。
- 正式 conversation：`868cacc0-6971-49d2-bde5-e6d0dffb53bd`。
- 三条 dialogue turn 均为 `completed`；六条 `dialogue_messages` 的 `sequence_no` 连续为 1–6；三条 model invocation 均为 `completed`、`identity_version=3`、`error_code=null`。
- 用户实际刷新浏览器后确认三轮历史完整显示，Satellite 连接正常。

### 正常重启恢复验收

用户明确授权并执行了一次 `docker restart guifen-core`。重启前该 Principal 下 3 条 dialogue turn 与 3 条 model invocation 全部完成，未发现未完成请求。重启后：
- Docker 状态 `running/healthy`，StartedAt 更新，日志出现正常 SIGTERM 关闭及重新监听。
- Core readiness HTTP 200；Satellite connectivity HTTP 200。
- SQLite `integrity_check=ok`、`foreign_key_check=[]`。
- V3 active 状态与哈希保持；3 turns、6 messages、3 model invocations 全部保留。
- Memory/Growth 六张核心表仍全部为 0；本次没有真实 Memory 写入。
- 浏览器刷新后原三轮历史显示完整。

**结论：生产环境一次正常容器重启与持久化恢复验收通过。** 此结论不覆盖异常崩溃、断网、indeterminate 请求恢复或 backlog 溢出故障注入。

### 下一步

1. 在隔离测试环境强化 FIFO 异常恢复测试：更早 `indeterminate` 必须阻塞后续 turn。
2. 验证同一 requestId 重放/恢复不重复调用模型。
3. 验证 Core 启动时 pending invocation 转为 indeterminate、状态可查询且不自动重发。
4. 与 Satellite 联合验证超过本地容量 8 时整批 fail-closed，不部分恢复、不静默丢弃。
5. 继续完善删除账本哈希链/checkpoint 的独立只读审计，以及 Memory CRUD 的授权设备闭环设计。

生产故障注入、Memory 真实写入/删除、额外模型调用、MCP/外部工具和权限扩大均不包含在本次授权内；需要另行明确授权。


---

## 2026-12-17：A4 与 FIFO 异常恢复专项最新状态校准
> 本节为当前事实快照，覆盖本文较早日期快照中的 Identity、正式对话、生产镜像与重启状态；历史记录保留用于追溯。

- **Identity V3 已正式激活**：生产 active version 为 3，ID `e74b6306-34c2-4174-9988-15e0591afc2d`，SHA-256 `07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`，激活时间 `2026-12-17T06:04:01.822Z`。V1 为 review，V2 为 draft。
- **正式文字对话已完成三轮**：同一 conversation `868cacc0-6971-49d2-bde5-e6d0dffb53bd`；三条 turn、六条消息（sequence 1–6）和三次模型调用均 completed；用户确认刷新页面后历史完整显示。
- **生产 Core 当前镜像**：`ghcr.io/banmuxing/guifen-core:sha-932b57974067f8c2358f2aa37f9d8e123045d5bf`，RepoDigest `sha256:973994873293fc2f55cc970159778d984b72df04d3854769a3167c7114e6fb9e`。生产正常重启已由用户单独授权并完成；重启后 ready、Satellite connectivity、SQLite integrity 与外键检查均通过，V3 和三轮对话记录保持完整。
- **生产 Satellite 当前镜像**：`ghcr.io/banmuxing/guifen-web-satellite:sha-0705c69`。本轮未升级任何生产镜像。
- **生产重启边界**：重启前没有未完成 turn/model invocation。因此正常重启验收不能等同异常崩溃、断网或运行中请求中断验收。

### FIFO 与恢复专项自动化（已合并）

- Core PR #90（`2473c81cf00a706acc9f1e117b551a78d6fd1f2f)）：真实 SQLite + fake model transport + HTTP 集成测试，覆盖启动 pending→indeterminate、同 requestId 重放不重复调用模型、前序 indeterminate 阻止后续 accepted 请求；Core Service CI run `49999584487` 成功。
- Satellite PR #91（`f8d69aceb5f3bea859dae251372ae512d54fa4c3)）：本地容量 8、恢复 9 条整批 fail-closed；Validate CI run `49999451272` 成功。
- Satellite PR #92（`29ab1994d6492d69ba63e298aa9f3f6d316fa839)）：恢复快照非法状态、关联不一致、无效序号和重复 requestId 内容/状态冲突均 fail-closed；Validate CI run `49999737636` 成功。
- 后续文档 PR #93–#95 已分别同步项目宪章、Core closure plan、Satellite 恢复记录；PR #95 CI run `50000075618` 成功。

### 当前仍未验收

- 隔离环境中的真实进程异常终止、运行中请求中断和网络断开/恢复演练。
- 真实浏览器面对超过 8 条 backlog 时的完整 UI 表现。
- 真实 Memory CRUD 与删除账本完整哈希链审计。
- 声纹身份识别、MCP/外部工具和语音经 Core 完整闭环。

生产异常故障注入不在此前正常重启授权范围内。后续优先建立独立临时 Core/Satellite 与临时 SQLite/fake model 环境；不在当前稳定生产会话制造故障。真实 Memory 写入/删除、模型调用、权限扩大、生产部署均继续遵守单独授权门槛。


## 2026-12-17：阶段 A1 Core 管理导航收敛

- 将成长数据、成长时间线、成长事件归入一个可展开的“成长管理”导航组；Core 管理中心一级入口由 8 项收敛为 6 项，原页面和 API 保持不变。
- 修正总览页过时说明，准确描述当前身份、记忆、成长、设备与审计管理范围。
- 保留现有单文件管理 UI 和 760px 移动布局，不引入新前端框架、不新增服务或数据库迁移。
- 增加管理页 HTTP 回归测试，验证导航分组与说明文字。


## Model 中心安全设计（2026-12-17）

供应商管理、凭据加密和用量成本中心按独立阶段推进。当前只完成 Provider 凭据加密基础原语的实现与 CI 验证，尚未创建数据库凭据表、管理 API、管理 UI 或修改生产 Provider 装配。

详细安全边界、数据模型、主密钥文件要求和实施验收顺序见 [Core 模型中心安全设计](docs/core-model-center-security.md)。当前加密基础 PR #119 不包含真实 API Key、数据库迁移、网络请求或生产变更。

---

## 2026-12-19：外部信息、联网研究与受限工具能力

本节覆盖早期“尚未联网/尚无工具调用”的历史快照。当前代码以 core/main 最新提交为准；生产部署状态与真实功能验收分别记录。

### 已合并并发布的主要能力（生产部署状态另见下方）

- **PR #152–#154：** 外部工具注册表与安全策略、模型函数调用协议、受限工具循环，以及 Open-Meteo 天气查询。天气地点必须明确；歧义时先询问。
- **PR #155：** DeepSeek 原生联网搜索与网页阅读，来源引用由供应商返回。
- **PR #158、#160、#161：** 联网研究证据纪律、来源元数据追踪、近期 OpenAI 产品发布目录检查。来源关联不等于事实核验。
- **PR #164：** 天气确定性路由，明确地点后由 Core 直接调用天气工具。
- **PR #166：** provider-neutral WebSearchProvider、SearXNG Adapter、HTTPS 公网页面读取器；读取器实施 DNS 全量地址检查、连接 IP pinning、TLS 主机名校验、重定向逐跳复核、响应体/时间上限和内容类型限制。
- **PR #167–#168：** DeepSeek DSML 工具调用兼容，以及 Node HTTPS pinned lookup 的 all: true 回调格式修复。
- **PR #169：** GitHub Releases、Tags、Commit 专用官方 API 读取，避免把 Commit/Tag 冒充 Release。
- **PR #170–#171：** Core Distroless 运行镜像体积优化和健康检查一致性修复。
- **PR #173–#174：** 联网执行结果与安全错误原因可追踪、研究证据门控、DeepSeek DSML 前置自然语言兼容，以及轻量工具调用闭环。
- **PR #175：** 当 GitHub /releases/latest 返回 404 时，改读官方 Releases 集合；空数组明确表示没有正式 Release，不再回退到 Tags/Commits。
- **PR #176：** GitHub Releases API URL 走专用 JSON reader；同一轮重复读取相同研究资源会复用结果；稳定 Release、Pre-release 和 Draft 分别处理；修复 Memory API limit 参数，并加固 IPv6 特殊用途地址拦截。

### 当前联网能力与边界

- Core 可通过管理员固定配置的 SearXNG 搜索公开互联网；搜索摘要仅用于发现来源，不是正文证据。SearXNG 上游引擎可用性和结果质量受配置、地区、限流和反爬影响。
- Core 的通用网页读取只支持 HTTPS 公网 HTML、XHTML、纯文本；最多处理 3 次重定向，每跳重新验证。它不执行 JavaScript，不读取 PDF、图片、下载文件或登录后私有内容。
- GitHub Releases/Tags/Commit 页面走 GitHub 官方 API 专用读取器；Release、Tag、Commit 是不同记录类型。
- DeepSeek 原生联网可作为供应商侧能力；其搜索来源元数据与引用可追踪，但网页正文签名不向 Core 提供可审计明文。
- 来源 URL 匹配、引用位置和工具执行记录只能证明结构/来源关联，不能证明来源正文蕴含回答、来源独立或结论正确。
- OpenAI/Gemini 支持客户端函数调用协议，但没有与 DeepSeek 相同的原生联网搜索能力。
- 目前没有 MCP 执行、软件安装、Shell/代码执行、私有账户访问或智能家居写操作。未来执行能力必须另设授权、人工确认、审计和隔离执行环境。

### 当前发布与生产状态

- Core core/main 最新合并基线：be7df0d47ef5441f51024ac2b4cf7b36cf0f5578（PR #178）。
- 当前生产镜像：ghcr.io/banmuxing/guifen-core:sha-9d94d4e0c5b7c153680bbf1d3c7fffaa4c7dfe15（PR #176），Digest：sha256:9cc97698130b265dcbe2be0a0f2d5c502cfc4346cf119f9422be6592bcdd15ae。
- PR #176 生产部署已由用户在 Unraid 核验：running / healthy、重启 0、/health/ready HTTP 200，实际镜像 ID sha256:87dbf13ee7fd09f79150d06603a4b8911b71bf868520897c548abae332d8f049。
- PR #178 已合并；Core CI run 50476985227 和镜像发布 run 50476985238 成功。镜像：ghcr.io/banmuxing/guifen-core:sha-be7df0d47ef5441f51024ac2b4cf7b36cf0f5578；Digest：sha256:fedc2de951e3ed426620c723305ad767bf29c38349d7ce002b404a442deedc70。
- PR #178 新镜像尚未在 Unraid 部署。生产容器目前仍运行 PR #176；PR #178 增加 GitHub 专用 API 请求级证据记录，生产端到端验收待部署后进行。
- PR #176 生产测试确认 Releases 页面读取成功且等价重复调用复用结果；此前的 HTTP 415 问题通过专用 JSON 路由修复。PR #178 进一步让成功与失败路径均展示内部 API URL、HTTP 状态和 JSON 结果类型。
- 每次更新仍需分别记录 CI、镜像发布、生产部署和实际功能验收。不得修改 Master Key、凭据、数据库持久化、Caddy 或 Nginx 作为联网功能修复的捷径。

## 2026-12-19：GitHub API 研究证据链补强

- GitHub Releases 专用读取器现在会把本轮实际请求的 API URL、HTTP 状态码、响应类型、数组条目数和安全错误码随读取结果返回。
- 空 Releases 集合会在执行记录中明确显示官方 API 的 HTTP 200、0 条记录及原始空数组 `[]`；`/releases/latest` 的 HTTP 404 会单独记录为“没有 latest stable release”的探测结果，不能单独当成集合为空。
- 重复请求复用已有结果时仍标记为缓存复用，不会伪装成第二次上游请求。
- 该证据追踪仅覆盖 GitHub 专用 API reader；不代表通用网页都能提供 HTTP 响应头或正文快照，也不等于自动事实核验。
- 本项代码合并、镜像发布、Unraid 部署和生产端到端验收需分别记录。

## Conversation sequencing and delivery independence

Core serializes model execution per principal and conversation. Each new turn builds its context only after the previous turn's Core processing path has completed, preventing concurrent turns from using the same stale history or committing assistant replies out of order. Different conversations remain independent.

An indeterminate request remains indeterminate and auditable; it is never automatically replayed or relabeled as completed. A later message uses a new requestId and proceeds against the actual persisted Core history. Satellite delivery uncertainty is not a conversation-wide lock.

See [Conversation history and delivery state are independent](docs/conversation-history-delivery-decoupling-2026-12-20.md).



---

## 2026-12-22：阶段1可靠性与安全加固

阶段1代码加固记录：[阶段1完整验收记录](docs/stage1-reliability-hardening-2026-12-22.md)。

- Memory 删除账本已增加逐条 SQLite tombstone 一致性校验；缺失、额外或字段篡改均 fail-closed。
- Core 数据库迁移已提供只读预检 `migration plan` 与交互式显式执行 `migration apply`；当前登记迁移 v1–v22。
- Research 证据审计覆盖实际工具执行、来源成功状态、正文/模型交付截断和结果预算；证据不完整时降级或拒答。
- 公网出站读取限制 HTTPS、固定 DNS 解析结果、拒绝非公网地址并执行绝对时限；Core 不信任未经验证的代理转发头。
- Core CI、Docker 构建和持久化卷 smoke test 已通过；Satellite CI 与镜像发布前验证门禁已增强。

**边界：** 以上是代码、自动化测试与仓库配置状态，不代表生产 Unraid 已部署新镜像或执行数据库迁移。Satellite 当前仍未提交 package-lock.json；Caddy/路由器公网入口本轮只做静态边界审查，未执行生产运行时扫描。


---

## 阶段2：Identity 身份与人格系统加固（2026-12-22）

阶段2工程记录：[Identity 阶段2完整记录](docs/stage2-identity-hardening-2026-12-22.md)。

- Identity 每次读取均重新校验 schema 与原始 JSON SHA-256；损坏或篡改时 fail-closed。
- 运行时身份投影补齐结构化身份定位字段，投影版本升至 v2。
- 稳定价值观 key 强制唯一；未确认提案不进入正式人格上下文。
- 增加跨 ModelProvider 集成测试，确保模型切换不会改变 Core 权威身份上下文。
- 用户确认的 Identity V3 冻结文件不变；本阶段不修改生产人格状态或执行激活。


---

## 阶段3：Model 模型适配系统（2026-12-22）

阶段3基础适配已完成复审，详见 [阶段3完整验收记录](docs/stage3-model-adapter-acceptance-2026-12-22.md)。

Core 已具备 Provider-neutral ModelService、DeepSeek 原生适配器、OpenAI/Gemini 兼容适配器、流式/非流式调用、超时取消、错误归一化、加密凭据、服务端模型选择和调用审计。基线 CI 与 Core 镜像发布均成功。

此结论仅覆盖原始 Core 1.0 阶段3的基础模型适配目标；Anthropic、更多价格/余额/路由能力和完整 Model Center 隔离验收仍按独立路线继续，不代表生产已配置或真实调用所有 Provider。


---

## 阶段4：Dialogue 对话连续性系统（2026-12-22）

阶段4基础实现已完成复审，详见 [阶段4完整验收记录](docs/stage4-dialogue-acceptance-2026-12-22.md)。

Core 已具备持久化会话/消息、Principal 隔离、requestId 幂等、同会话串行、受限上下文窗口、明确失败/未知状态、断线后结果查询、重启恢复和独立交付状态。阶段4设计清单已同步封存。

历史摘要、跨进程分布式调度、event resume、生产故障注入和完整数据治理仍为后续事项；本阶段没有修改生产数据库或部署生产容器。


---

## 阶段5：Memory 三层长期记忆系统（2026-12-22）

阶段5完整复审记录：[Memory 阶段5完整验收](docs/stage5-memory-acceptance-2026-12-22.md)。

Core 已具备 Dialogue 经历来源层、SQLite 长期语义记忆层和 Cognition 有界工作上下文层。记忆生命周期覆盖提案、明确记住、确认、纠正、撤回、确定性检索、Cognition 只读注入、物理删除与删除抑制账本；账本与 SQLite tombstone 逐条核验，异常时 fail-closed。

**范围边界：** 阶段5基础软件能力及自动化测试已完成复审；生产迁移版本、设备 Memory scopes 和真实设备端到端 CRUD/恢复仍需单独核验。本阶段未执行生产数据库迁移、未扩大设备权限、未写入或删除生产记忆。sensitive 当前拒绝保存，secret 永不保存；自动冲突裁决和自动确认不开放。

---

## 阶段6：Cognition 认知编排系统（2026-12-22）

阶段6复审记录：[Cognition 阶段6完整验收](docs/stage6-cognition-acceptance-2026-12-22.md)。

Core Cognition 已将 active Identity、Dialogue turn、Memory 只读上下文、ModelService、受限工具执行、Token usage 与 invocation 审计组织为单轮认知链路。具备有界历史、requestId 幂等、会话内顺序保护、失败/未知状态区分、重启 pending 恢复保护和工具预算限制。

**边界：** Cognition 不会根据模型回复自动写入或确认长期记忆；记忆变更仍走 MemoryService 独立授权动作。当前历史预算按消息数/字符数而非 tokenizer 精确 Token；持久化对话摘要、跨进程分布式调度、端到端可恢复流式交付和生产故障演练仍属后续工作。本阶段为现有软件基础能力复审与文档归档，不修改生产环境。


---

## 阶段7：Continuity 连续性与恢复（2026-12-22）

阶段7基础连续性能力已完成源码复审与自动化覆盖核对，详见[阶段7完整验收记录](docs/stage7-continuity-acceptance-2026-12-22.md)。

Core 持有会话历史、消息身份、requestId 与执行状态的唯一权威记录；Satellite 具备设备作用域浏览器 Outbox、断线重连、只读状态核对、固定快照分页、FIFO 恢复、容量保护及显式不确定交付处置。页面刷新不会把历史消息当作新请求重发；indeterminate 请求不会自动重试；跨会话回复按原 conversationId 关联。

**边界：** 本阶段是既有基础能力的复审与归档，没有重复实现第二套恢复系统。真正的 SSE/event resume、跨多实例分布式调度、双终端实时并发验收及生产故障演练仍未完成。本轮不修改生产环境；CI/镜像发布不等于生产部署。

## 2026-12-22 Memory 检索与 Dialogue 标题/终端连续性改造

- 明确的长期记忆/跨对话记忆查询优先走 Core 本地 Memory，不进入联网 Research；明确禁止联网时，Research 策略必须关闭搜索。
- 长提示采用最多 8 个、每个最多 200 code point 的重叠窗口检索，单轮最多合并 5 条记忆结果；用户原始消息保持完整，不因检索窗口而截断。
- 新增 `memory_search_executions` 审计：`executed / skipped / failed`、查询 SHA-256、字符数、结果数、记忆引用和错误码；不保存原始查询正文。schema v23 通过显式迁移流程升级。
- 第一条用户消息提交时由 Core 在事务内生成最多 32 code point 的标题；手动重命名通过 Principal 认证的 `PATCH /core/v1/conversations/:conversationId/title` 持久化，并锁定自动标题。
- **代码状态：** PR [#235](https://github.com/banmuxing/guifen-web-satellite/pull/235) 与隐私/路由补充 PR [#237](https://github.com/banmuxing/guifen-web-satellite/pull/237) 均已合入 `core/main`；最终合并提交 `a187b0b57b5a417e532ee15191f29bda0fbb6dce`。
- **验收状态：** PR CI #50991849142、#50992207079 通过；Core 主分支 CI #50992037583 通过，包含构建、单元测试、Docker 镜像构建和持久化冒烟测试。
- **镜像发布：** `ghcr.io/banmuxing/guifen-core:sha-a187b0b57b5a417e532ee15191f29bda0fbb6dce` 与 `edge` 已推送；digest `sha256:e9b85ddadc2c60c675730ae1740a0587d3babf3f89240827d863421f02381ab5`。
- **生产边界：** schema v23 尚未在生产数据库执行迁移；生产 Core 容器未更新。本轮只完成 GitHub 合并、CI 与镜像发布。


---

## 2026-12-22 DeepSeek DSML 最终回答阶段修复

- **生产根因：** 本次生产 invocation 实际执行了 5 次 Research 工具调用，低于独立的 8 次执行预算。真正触发空工具列表的是 Cognition 的 3 轮工具交互上限：循环结束后 Core 发起不再暴露工具的最终综合请求；DeepSeek 仍返回 DSML 工具调用，适配器在 Cognition 执行“轮数已达上限、不得再执行工具”的保护逻辑之前抛出 `MODEL_DSML_TOOL_NOT_EXPOSED`。
- **预算边界保护：** PR [#240](https://github.com/banmuxing/guifen-web-satellite/pull/240) 增加显式 parse-only 策略，覆盖 8 次工具执行预算耗尽场景。该策略不授予工具执行权限，普通未开放工具仍严格拒绝。
- **实际故障修复：** PR [#242](https://github.com/banmuxing/guifen-web-satellite/pull/242) 在 3 轮交互结束后的最终综合阶段显式启用 parse-only 解析。若模型仍提出工具调用，Core 不执行它们，而是写入合成的 `TOOL_ROUND_LIMIT_EXHAUSTED` 结果，再进行**最多一次**无工具综合重试；重试仍要求工具时直接丢弃并如实告知，不会执行外部操作。
- **回归覆盖：** 验证 5 次已执行读取、3 轮工具交互后出现残留调用时，最终调用不会执行，并且最多增加一次无工具综合请求；同时保留 8 次预算耗尽路径测试。
- **代码状态：** PR #240 与 PR #242 均已合入 `core/main`；本次最终合并提交 `d592fc18a4eb22121752e7101d3ef84099ca1d98`。
- **CI：** PR #242 Core Service CI #51002820973 通过；合并后 Core Service CI #51003000409 通过，包含 `npm run check`、Docker 镜像构建与持久化冒烟测试。
- **镜像发布：** `ghcr.io/banmuxing/guifen-core:edge` 与 `ghcr.io/banmuxing/guifen-core:sha-d592fc18a4eb22121752e7101d3ef84099ca1d98` 已推送；digest `sha256:45f13242378ff26a09d5bbc04b590871ea93f2acf57c12bfdd9e66fbe8f0cfc6`。
- **Satellite 审查：** `satellite/main` 的 requestId 幂等提交、Outbox 持久化和只读状态恢复符合“不确定结果不自动重发”原则，本轮没有必要修改 Satellite。
- **生产边界：** 本轮没有更新生产 Core 容器、没有修改生产数据库，也没有重发原本处于 `indeterminate` 的请求。新镜像发布不等于生产部署；旧请求仍需独立状态核实，修复不会追溯生成其缺失的 Assistant 回复。

---

## 2026-12-22：模型无关的研究工具事实与确定性来源审计

- **问题证据：** 生产模型请求审计显示，网页读取工具结果共 36,767 字符，Core 生成的工具消息与实际发往 DeepSeek 的 HTTP body 完全匹配（`delivery_integrity_match=1`）；但模型仍错误声称工具不提供重定向链、HTTP 状态码和 `sourceEvidence`。这证明字节级交付完整不代表模型语义理解正确。
- **能力入口：** Cognition 从本轮实际暴露的 Core 工具注册表生成能力清单；模型不得否认工具结果中已存在的字段，也不得臆测免费通道、成本或供应商内部执行路径。
- **来源事实：** `read_public_page` 明确区分 `requestedUrl`、逐跳 `redirects`、最终 `url`、HTTP `statusCode` 和 `sourceEvidence`。
- **确定性回答：** 对明确要求来源链审计且禁止搜索的请求，Core 直接根据本轮执行记录生成答案，不再让模型重新解释结构化事实，也不产生供应商模型调用；缺失字段如实报告未知。
- **模型适配：** DeepSeek 与 OpenAI-compatible 适配器继续共享同一消息序列化器，并增加结构化来源字段保真回归测试。
- **测试与文档：** PR [#248](https://github.com/banmuxing/guifen-web-satellite/pull/248) 增加正常重定向、缺失跳转链、读取失败、确定性回答与序列化测试，并同步 Core Service README 和独立研究设计文档。
- **生产边界：** 本阶段不修改生产数据库 schema、Provider 凭据、设备权限、Compose、网络或 Satellite。PR 合并与 GHCR 发布不代表生产部署；生产验收需在 Unraid 更新镜像后进行。


### Growth Memory v1：经历证据与审核式记忆形成（已合并并发布）

- 新增 migration v33：扩展成长事件证据类型，区分 manual/automatic 来源，并建立成长事件到记忆的生命周期关联。
- Core 自动采集模型调用失败/不确定、只读研究工具失败/不确定，以及用户纠正已保存记忆等确定性经历；只保存状态、摘要和来源引用，不复制 Prompt、用户消息、工具参数或网页正文。
- 现扩展为：Core 任务计划的所有步骤均有证据引用并经用户逐项验收后，自动记录 `activity_completed` 成长经历；只保存计划 ID/hash 和验收步骤数量，不复制目标、步骤或结果正文。普通成功模型调用/工具调用仍不逐条记录。
- 证据核验修复：对话来源必须是已完成 turn 的原始 user 消息；模型/研究工具失败经验必须与真实失败或 indeterminate 状态匹配；设备和外部来源不把“记录存在”夸大为“语义已验证”。
- 已验证成长事件可以通过 Admin API 显式生成 `proposed/unconfirmed` Memory；用户仍须通过现有确认接口激活。确认、撤回、删除会更新 Growth 关联状态；删除纠正证据来源时，会使关联成长事件失效并撤回其派生记忆。
- 详细边界与验收清单见 [Growth Memory v1](docs/core-growth-memory-v1.md)。
- **重要边界：** 这是自动经历采集 + 人工审核式记忆提案的首个纵向切片，不是自动人格演化或完整成长闭环；当前已记录失败/不确定经历、用户纠正和所有步骤均经用户验收的完整任务计划，但尚未覆盖无计划成功任务、长期效果归因和固定评测。
- **代码与验收：** PR [#332](https://github.com/banmuxing/guifen-web-satellite/pull/332) 已合并，merge commit `5918c6561ee02fc761a4681cc4f24907be92a051`；PR CI #52056954384 与合并后 Core CI #52057127578 均通过；镜像发布 #52057127666 成功。
- **镜像：** `ghcr.io/banmuxing/guifen-core:sha-5918c6561ee02fc761a4681cc4f24907be92a051`；Digest `sha256:a2f73bea107560c869f1450e2910dd8d019382789fa729622d0ef985e34725de`。
- **生产验收（2026-12-27）：** 用户已在 Unraid 部署 Growth Memory v1；Core v34 容器 `ghcr.io/banmuxing/guifen-core:sha-1221692658a7863e8bf4ddf1f2f7b64c4d5b954a` 正在运行且 Docker health 为 `healthy`。生产数据库已连续应用 v32、v33、v34；`PRAGMA integrity_check` 为 `ok`，`foreign_key_check` 无异常。Growth 自动采集代码已进入生产，但尚无部署后真实经历完成端到端采集验收。
- **发布边界：** PR #337 已合并；PR CI #1586、合并后 Core CI #1589 均通过，GHCR 发布 #461 成功。新镜像 `ghcr.io/banmuxing/guifen-core:sha-2bbedc8ab561ed16af7f325c1ec56ef326360256`，Digest `sha256:7acba311efb7559bab9122f8893482821586b6faf368012bcca466e2939588e7`。生产仍运行 v34，尚不包含该改动；须由用户更新 Core 后才会进入生产。


### Growth Reflection v1：多经历复盘（已合并并发布）

- 新增 schema v34：持久化 reflection run、来源事件预留、事件 hash 与候选审计。
- 新增管理员显式触发的模型复盘 API；只分析同 Principal 下 automatic 且已验证、未被使用或关联记忆的经历。
- 每次最多 20 条经历、6,000 字符来源预算、8,000 字符 Prompt 上限、最多 3 条候选；候选必须引用至少 2 条真实事件。
- 模型仅能创建 `project / proposed / unconfirmed` 经验记忆，不具备自动确认、Identity 修改或工具授权能力。
- run 在模型调用前持久化；Core 重启将 running 标记为 indeterminate，不自动重跑。
- 多事件来源的 Memory 在确认、撤回、删除和证据失效时同步更新全部来源链接。
- 详细边界见 [Growth Reflection v1](docs/core-growth-reflection-v1.md)。
- **边界：** 当前为管理员手动触发，不是持续后台自主学习；Reflection 可分析用户逐项验收完成的计划经历，但尚未采集无计划成功任务、长期效果归因或固定评测结果。
- **代码与验收：** PR [#333](https://github.com/banmuxing/guifen-web-satellite/pull/333) 已合并，merge commit `1221692658a7863e8bf4ddf1f2f7b64c4d5b954a`；PR CI #52058015576 与合并后 Core CI #52058171715 均通过；镜像发布 #52058171809 成功。
- **镜像：** `ghcr.io/banmuxing/guifen-core:sha-1221692658a7863e8bf4ddf1f2f7b64c4d5b954a`；Digest `sha256:1abfffa52ef32723475e78c80545ca2e7a8e1932762521fc75a2a69cb83c81f4`。
- **生产验收（2026-12-27）：** 用户已在 Unraid 部署上述 v34 镜像；生产数据库已应用 v33 与 v34，六张 Growth/Reflection 表均存在，SQLite 完整性检查通过。当前 Growth 相关表仍为空；已核对的历史模型/研究失败均发生在 Growth v1 部署前，不能回填为部署后的采集验收。Reflection 尚未运行、没有触发模型调用，因为当前没有两条符合条件的新经历。下一步等待真实事件并验证自动采集，不手工伪造记录。

---

## 2026-12-27：研究工具真实性 P0

生产请求 65271346-451d-43cb-b040-335314363111 的审计已确认：Core 没有提供研究工具，模型没有发起工具调用，Core 没有执行研究工具，也没有读取公开网页；但模型生成了声称已完成研究的报告。该轮没有任务计划记录，不能归因于用户未接受计划。delivery_integrity_match=1 不能证明工具执行，只证明模型请求按审计口径完整交付。

源码复审定位到 research-policy.ts 的能力评估优先分支：原有操作关键词未覆盖“必须实际调用只读研究工具”“至少检索公开仓库 README”等混合表达，提前返回 required=false，从而触发 Cognition 的研究工具过滤逻辑。

P0 修复采用最小方案：

- 明确实际调用/执行/检索/读取 README、仓库、源码和官方文档的请求，优先于泛化的研究能力测试分类；长提示明确要求实际搜索时，Core 提取最小查询并确定性执行搜索，不依赖模型是否主动提出 tool call。
- 增加 requirePageRead / requireReadme，明确要求页面正文时至少要有一项成功的实际页面读取；点名 README 时必须读取 URL 路径指向 README 文件的页面，任意其他页面和搜索摘要都不能冒充 README 正文。
- 复用现有研究执行账本和模型请求交付审计；本轮不增加数据库迁移、不引入 LangGraph/OpenHands/Graphiti Runtime。
- 在 core-service/docs/core-agent-architecture-benchmark-2026-12-18.md 中补充行为证据、知识证据和 Claim-Evidence Contract 架构原则。

**当前状态（2026-12-27）：** P0 已通过 PR #344 合并到 core/main，Revision 为 a996108df7399014fd616b63853fd8e081f49901；Core Service CI 全量测试、Docker 构建及持久化数据卷冒烟测试通过，GHCR 镜像已成功发布为 ghcr.io/banmuxing/guifen-core:sha-a996108df7399014fd616b63853fd8e081f49901（digest：sha256:b9a1e671e25ae50f3269913c658f664229773605c2bf77d3ea96c8fcec978f1b）。生产 Unraid 尚未更新，真实研究请求和数据库审计验收待部署后进行。  
**设计文档：** [Core Agent 架构调研与升级方案](core-service/docs/core-agent-architecture-benchmark-2026-12-18.md)；[Core 独立联网研究模块](core-service/docs/independent-web-research.md)。


## 2026-12-29：研究工具成功与模型超时的事实边界（PR #346）

PR [#346](https://github.com/banmuxing/guifen-web-satellite/pull/346) 已合并到 `core/main`。合并提交：`0aab69f68047e871ef322a7f55c222415bc920aa`。

- 新增 CognitionService 集成回归：Core `web_search` 成功执行后，模型请求已派发但发生超时；研究执行记录保留 `succeeded`，模型调用保留 `indeterminate`。
- 测试使用真实 `OllamaAdapter` 和 fake FetchLike：验证 Adapter 序列化出的 HTTP 请求体确实包含 Core 搜索结果，并以模拟 Abort 验证超时路径。**这不是连接真实 Ollama 服务的端到端测试，也不证明模型语义上理解了搜索结果。**
- 使用同一 requestId 重放时，断言搜索执行次数与模型 HTTP dispatch 次数均不增加；避免把不确定请求自动重发为第二次外部操作。
- 本测试只改动 `core-service/tests/cognition.service.test.ts`（104 行新增、1 行删除）；没有改生产运行逻辑、数据库迁移、Compose 或 Satellite。

### 合并后验证与镜像发布

- PR #346 CI 通过；合并提交 `0aab69f68047e871ef322a7f55c222415bc920aa` 的 Core Service CI 与镜像发布工作流均完成且成功。
- Core Service CI：依赖安装、安全审计、构建与测试、Dockerfile/Compose healthcheck parity、镜像构建、容器启动与持久化卷 smoke test 全部通过。
- GHCR 镜像：`ghcr.io/banmuxing/guifen-core:sha-0aab69f68047e871ef322a7f55c222415bc920aa`；`edge` 同步推送。
- 镜像 digest：`sha256:5d12b39aae92f378e8d741ea94d001f36977ff4b4cdd9df76aa6edc71871f337`。
- OCI revision：`0aab69f68047e871ef322a7f55c222415bc920aa`。

### 三层测试与生产边界

1. **隔离 Core 内部测试**：验证数据库迁移/完整性、研究工具执行、结果进入模型请求、超时/失败/截断与 requestId 重放；使用独立数据库、密钥和网络，不触碰生产数据。
2. **隔离 Core API 集成测试**：不依赖真实 Satellite，验证配对 API、身份认证、Origin/Cookie、安全边界、会话消息交付、requestId 幂等与不确定状态恢复。API 单测通过不等于真实 TLS 证书握手已通过。
3. **生产 Core + Satellite 联调**：只在前两层通过后，使用现有生产 Core 与 Satellite 的正常流程验收真实 HTTPS、配对、会话、消息交付、requestId 终态与前端状态。生产只读核验；不做故障注入，不改 Caddy 网络或生产密钥。

### 数据库证据判读规则

- `research_tool_executions` 证明 Core 侧工具是否实际执行及其结果状态；模型文字、tool_call 或搜索结果文本不能替代该记录。
- `model_invocations` 证明模型调用最终状态；工具执行成功不能把模型超时的 invocation 改写为 completed。
- `model_request_audits` 证明请求派发与工具结果交付统计。当前关联方式为 `model_request_audits.request_id = model_invocations.id`。
- `tool_message_count=1` 且 `wire_tool_message_count=1`、`delivery_integrity_match=1` 可支持“一个工具结果消息进入实际序列化的模型 HTTP 请求且交付完整”这一有限主张；**不能证明模型理解、采纳或正确使用了该结果**。
- 超时发生在 HTTP 响应之前时，审计中的 HTTP status / audit error_code 可能为 NULL；Invocation 的 `MODEL_TIMEOUT` 与 Request Audit 的 `error_code` 是不同层级字段，不得混为一谈。
- 同一 requestId 的重放必须核对没有新增研究执行记录、没有第二次模型派发。indeterminate 代表结果未知，不是成功，也不是可安全重试的失败。

**当前状态：** GitHub 合并、CI 与 GHCR 发布已完成；生产 Unraid 尚未更新。本节不构成生产部署或真实 Satellite 联调验收。
