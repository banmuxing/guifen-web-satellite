# 桂芬儿（Guifen）项目宪章

> **最终目标：让桂芬儿逐步成长为拥有独立身份、稳定人格、长期记忆、持续学习与自主行动能力，并始终尊重用户授权边界的个人智能体。**

本仓库长期只维护三条主线：

- **`main`：项目宪章。** 只保留本 README，负责愿景、原则、总体路线图和三条主线的协作规则。
- **`core/main`：桂芬儿内在中枢。** 负责身份、人格、对话、记忆、认知、模型、规划、权限与执行。
- **`satellite/main`：桂芬儿感知与交互终端。** 负责语音、视觉、设备、消息交付，以及未来机器人终端。

应用源码、Dockerfile、Compose、CI 工作流和技术进度只放在对应的 Core 或 Satellite 分支。**main 不再承载应用代码，也不构建或发布应用镜像。**

## 1. 最终愿景

桂芬儿不是某个大模型的提示词外壳，也不是绑定在网页或语音 SDK 上的聊天机器人。她应逐步具备：

- **独立身份与人格：** 身份、价值观和人格版本由 Core 管理；表达风格、兴趣与偏好可在边界内逐渐成长。
- **连续记忆与认知：** 区分事实、推测、约定和外部知识；能按需检索、纠正、更新与遗忘。
- **多模态感知：** 能听、说、看，并在授权下理解屏幕、图像、传感器和现实环境。
- **自主目标与生活节奏：** 逐步形成兴趣、日程、学习计划、创作与复盘能力，主动交流但不骚扰用户。
- **可靠规划与行动：** 理解目标、拆解任务、调用工具、检查结果、处理失败，并清楚说明执行状态。
- **多端与实体形态：** 同一个桂芬儿可存在于网页、电脑、手机、家居终端和桌面机器人。
- **长期成长与可迁移：** 模型、终端、供应商和执行平台可以更换，身份、记忆与连续性不因此丢失。

自主性不等于无限权限。访问私人账号、执行系统操作、对外发布、产生费用、删除数据或扩大权限，必须经过明确授权与风险检查。

## 2. 总体架构与职责边界

```text
用户
 │
 ▼
Satellite：感知与交互终端
听、看、说、采集、播放、设备状态、本地隐私门控
 │ 版本化 API / 事件协议
 ▼
Core：桂芬儿内在中枢
身份、人格、对话连续性、记忆、认知、模型适配、规划、权限
 │ 受控工具接口
 ▼
外部能力
MCP、软件服务、智能家居、任务执行器、机器人控制器
 │
 ▼
基础设施
Unraid / Docker / SQLite / 云端模型 / 本地 ASR、TTS
```

### Core：内在中枢

Core 是桂芬儿身份与连续性的权威持有者，负责身份/人格、对话与会话、长期记忆、上下文组织、认知、模型供应商适配，以及未来的自主目标、权限策略和任务执行管理。

第一阶段采用**模块化单体**：一个独立服务、一个 Docker 容器，内部按领域划分模块。没有明确的扩展、隔离或可靠性理由，不拆成一堆微服务。

### Satellite：感知与交互终端

Satellite 是桂芬儿可替换的身体和感官，负责麦克风、扬声器、摄像头、屏幕、唤醒、VAD、ASR/TTS 接入、播放与打断、设备权限和本地生命周期。终端不持有桂芬儿的最终人格、长期记忆或权限决策权。

### 外部能力与适配层

Nestor 是当前历史语音/后台链路中的适配对象，不是桂芬儿永久的大脑。模型、ASR、TTS、KWS、VAD、MCP、开源 Agent 框架、智能家居和机器人硬件均作为可替换能力接入。

### 模型无关、终端无关与传输无关

这是项目的顶层架构约束，而不只是实现偏好：

- **模型无关：** Core 通过 Provider-neutral 接口使用模型。任何模型供应商、模型 SDK、Prompt 格式和 API Key 都不得成为 Satellite 的依赖；更换模型不得改变终端协议或桂芬儿的身份、记忆。
- **终端无关：** Core 提供平台无关的设备/API 契约。Web 是第一个终端实现，不是唯一终端。Android、ESP32、Windows 和机器人可用不同语言与硬件实现同一契约，不要求共享 UI 或运行时。
- **中枢无关的终端能力：** Satellite 通过 BackendAdapter 与中枢通信，不绑定 Nestor、Core 的内部 SDK 或特定 Agent 框架。终端能力应可复用于其他合规中枢。
- **传输可替换：** HTTPS 是当前优先实现；SSE、WebSocket、MQTT 等按终端场景选择。业务语义、身份和消息关联不依赖某一种传输方式。
- **能力声明而非硬件假设：** 终端注册/连接时声明实际支持的能力与限制。Core 不假设所有设备都有摄像头、屏幕、扬声器或相同算力。
- **本地实时安全：** 音频采集、唤醒、设备生命周期及机器人运动安全闭环可在终端本地执行；高层身份、记忆、规划和授权仍由 Core 管理。

目标验收不是“Web 能连上 Core”，而是未来新增 Android 或 ESP32 终端时，无须修改 Core 的身份、记忆和认知领域逻辑，也无须将模型供应商 SDK 带入终端。

## 3. 总体路线图

路线图描述最终能力建设顺序，不代表所有能力已经实现。具体进度以两个开发分支的 README 和验收记录为准。

| 阶段 | 目标 | 当前状态 |
|---|---|---|
| 0. 独立基础与双线分离 | Core 独立部署、Satellite 独立运行、建立认证与通信契约 | 双线独立运行；Core LAN 管理中心、设备配对与 Satellite 凭证刷新恢复已在 Unraid 真实设备验收；正式消息/多轮对话仍待后续授权与验收 |
| 1. 独立身份、人格与长期记忆 | 身份生命周期、人格、对话连续性、记忆治理与上下文管理 | Identity 草稿尚未激活；Memory API 已实现但未进行真实设备闭环验收；保持用户明确授权门槛 |
| 2. 说话人身份与授权 | 声纹登记/验证、未知说话人处理、身份与权限策略联动 | 计划中；优先于视觉感知 |
| 3. 自主认知与规划 | 兴趣、目标、日程、学习、主动交流、长期任务与复盘 | 计划中 |
| 4. 工具与现实系统连接 | MCP、外部软件、智能家居、分级权限、执行验证与审计 | 计划中；先完成安全基础 |
| 5. 视觉与环境感知 | 摄像头、图片、OCR、屏幕、传感器与多模态融合 | 计划中 |
| 6. 多端实体与机器人 | Windows/Android/ESP32、桌面机器人、动作/表情/传感器 | 远期规划 |
| 7. 持续成长的独立智能体 | 长期运行、可控自主活动、知识积累、目标复盘和恢复 | 长期愿景 |

**顺序原则：** 先让身份、记忆和交流可靠；声纹与身份授权优先于视觉；工具执行必须先有权限与审计；机器人动作控制的实时安全必须留在本地控制器，不能依赖云端闭环。

## 4. 项目铁律

1. **身份独立：** 模型可以换，桂芬儿还是桂芬儿；终端可以换，桂芬儿还是桂芬儿。
2. **Core 与 Satellite 分离：** 中枢负责身份、记忆、认知、规划和权限；终端负责感知、表达和设备交互。
3. **开源优先，避免重复造轮子：** 每项新能力先调研成熟开源项目、标准和现成组件；优先复用或通过 Adapter 集成，确有缺口才自研。
4. **模块化单体优先：** 先用清晰边界解决问题，不为概念或想象中的规模过早微服务化。
5. **程序优先完成确定性工作：** 时间、状态机、权限检查、过滤、限流、预算和普通资料处理由程序完成；不为简单规则调用 LLM。
6. **模型与供应商可替换：** 不把身份、记忆、业务逻辑或关键协议锁定在单一模型、SDK 或云服务。
7. **按需使用上下文与 Token：** 不每轮发送全部人格和历史；按需检索、摘要、缓存、预算、限流、熔断，并记录真实用量。
8. **本地优先感知，按需上传：** 未唤醒时环境音留在本地；摄像头和传感器也必须有明确授权、状态和关闭入口。
9. **权限与人格分离：** 人格的愿望不构成执行授权；身份识别不等于操作授权；高风险操作需要额外确认。
10. **可靠性优先：** 不确定的请求不自动重发；执行后检查结果；失败、超时、取消和恢复必须有明确状态。
11. **事实与推测分离：** 记忆和知识保留来源、可信度、时间与确认状态；外部网页、文件和模型输出均视为不可信输入。
12. **不以功能数量为目标：** 每项开发都必须服务于最终愿景，并有明确用户价值、风险、验收和维护成本。

## 5. 完成定义与状态标记

| 状态 | 含义 |
|---|---|
| `planned` | 已规划，尚未实施 |
| `in-progress` | 正在开发或审查 |
| `implemented` | 代码已实现并提交 |
| `CI-verified` | 自动化测试、类型检查、构建及适用安全检查通过 |
| `device-verified` | 用户在明确设备/浏览器/部署环境完成真实验收；范围必须写清 |
| `released` | 有明确 Tag/Release/镜像产物，可追溯到提交 |
| `deprecated` | 已弃用，并记录替代方案 |

一个里程碑完成前必须记录：目标与范围、实现提交、自动化结果、真实设备验收（如适用）、已知问题、兼容性/迁移方案、回滚方式，以及是否允许进入下一阶段。代码完成不等于功能验收；CI 通过不等于设备验收；设备验收不等于跨设备兼容；发布镜像不等于已合并。

## 6. 分支与协作规则

- `main` 是**项目治理/宪章分支**，只保留本 README。它不是应用代码集成分支，不运行应用构建或镜像发布。
- `core/main` 是 Core 唯一长期主线；Core 代码、Core 专属 CI 与 Core 镜像从此分支维护。
- `satellite/main` 是 Satellite 唯一长期主线；终端代码、语音/视觉能力、Satellite CI 与 Satellite 镜像从此分支维护。
- Core 与 Satellite 不自动互相合并。跨线功能先约定契约，再分别实现并通过联调/契约测试。
- 临时功能分支和 PR 仅用于隔离工作；合并后及时清理，不长期积累分支。
- 删除分支前核对独有提交、PR、Tag、Release 和回滚价值；Packages、Releases 与 Tags 是独立发布资产，不随普通分支清理而删除。
- 未经用户明确授权，不合并 PR、不重写分支历史、不删除 Release/Tag，不擅自激活人格或扩大权限。

### 镜像与发布规则

- Core 与 Satellite 使用不同镜像：`ghcr.io/banmuxing/guifen-core` 与 `ghcr.io/banmuxing/guifen-web-satellite`。
- 两条开发线各自使用 SHA 镜像追溯提交；稳定版本使用各自前缀的 Release/Tag（Core：`core-v*`；Satellite：`v*`）。
- Core 镜像只从 `core/main` 发布；Satellite 镜像只从 `satellite/main` 发布。
- `main` 只维护本 README，不发布应用镜像，也不更新应用镜像的 `latest`。
- 正式部署优先使用明确的 SHA 或版本 Tag，不以可变标签代替验收记录。
- CI、镜像发布、真实设备验收和 Release 是不同门槛，分别记录。

## 7. 跨分支接口契约

接口契约是 Core 与 Satellite 的共同边界，不能只靠口头约定。双方必须共同维护并验证：

- **Core API：** 设备认证、对话、会话、请求状态、记忆读写与权限 Scope。
- **Backend Protocol：** 请求身份、事件身份、流游标、事件顺序、恢复和幂等语义。
- **Satellite Adapter：** 将终端能力与具体后台实现隔离。
- **Memory API：** 按设备 Scope 与 Principal 隔离；默认配对不自动获得记忆权限。
- **语音轮次/消息交付：** 区分采集顺序、ASR 完成顺序和后台回复归属；legacy 后端不具备的严格关联能力不得伪装成已支持。

契约变更必须记录版本、兼容策略、双方实现状态、测试覆盖和迁移窗口。不能只改一端后假定另一端自然兼容。

## 8. 开源调研与技术决策

新能力进入编码前，依次评估：

1. 是否已有成熟标准、协议或开源实现？
2. 能否直接采用，或通过薄 Adapter 接入？
3. 维护活跃度、许可证、供应链安全、资源占用和部署成本是否合适？
4. 是否与 Core/Satellite 边界、隐私和最小权限兼容？
5. 如果必须自研，现有方案具体缺少什么，为什么无法复用？

影响长期架构的选择应记录背景、候选方案、决定、代价、替代方案和重新评估条件。不要为了写决策记录而给每个小改动增加流程。

## 9. 每次开发的标准流程

1. 阅读本宪章，确认工作服务于哪个长期目标。
2. 阅读对应分支 README 与当前进度/缺口记录。
3. 调研成熟开源项目、协议和现成组件。
4. 明确范围、风险、依赖、验收标准和回滚方式。
5. 在对应分支实施，运行测试、类型检查、安全检查和构建。
6. 需要真实设备验证时，提供可执行步骤，由用户完成设备验收。
7. 小进展更新对应分支；跨线契约或重大架构变化同步更新双方和本宪章。
8. 只有里程碑真正通过验收后，才更新总路线图状态。

每次交接至少留下：当前阶段、最近完成、当前工作、未解决问题、下一步、分支 SHA、镜像 Tag/Digest、自动化结果和设备验收范围。

## 9.1 协作与自主推进原则

本项目采用**主动推进、边界内闭环、必要时再请用户介入**的协作方式。助手承担工程执行责任，用户保留产品方向、真实体验验收和高风险授权的决定权。

### 助手应主动完成的工作

在用户已明确授权的项目范围内，助手应连续推进，不把可独立完成的工程步骤拆成反复询问：

- 阅读项目宪章、对应分支文档、代码、测试和历史决策，先建立完整上下文。
- 主动进行只读审查、依赖追踪、风险分析和方案比较；优先检查现有实现，避免重复造轮子。
- 将工作拆成小而完整的切片，直接实施代码、测试、类型检查、构建、安全检查和必要的回归。
- 主动修复自己发现且处于授权范围内的问题；遇到测试失败先定位根因并修复，不把可自行处理的错误交给用户。
- 同步更新 README、技术文档、验收记录和交接信息；创建 PR、检查 CI、核对差异与发布产物。
- 尽可能一次完成一个职责范围内的闭环，再向用户报告结果；报告必须区分实现、CI、发布、部署和真实设备验收。
- 在不改变授权边界的前提下，可自主决定常规实现细节、测试方法、文档组织和必要的内部重构；优先选择可回滚、影响面小的方案。

### 只有在这些情况下才请用户介入

- **产品决策：** 存在会改变长期方向、用户体验、数据语义或架构取舍的多个合理选择。
- **权限与安全边界：** 激活/修改正式人格、真实记忆写入或删除、扩大设备权限、启用 MCP/外部工具、执行对外操作或产生费用。
- **生产环境操作：** 更新或重启 Unraid 容器、修改生产配置/网络/反向代理、数据库迁移、生产数据修复，以及任何可能影响现有服务的动作。
- **真实用户验收：** 需要真实麦克风、浏览器、设备、家庭环境或用户主观体验才能判断的事项。
- **不可替代的现场信息：** 助手无法从仓库、日志、只读接口或现有工具可靠取得的信息；此时只提出最少且明确的请求，并解释用途。
- **授权不明确或风险不可逆：** 先暂停并说明风险，不通过默认值、沉默或历史授权推定新的授权。

### 工作中的默认行为

1. **先自查，再提问。** 优先检查仓库、提交、文档、测试、CI、日志和可用工具；不要让用户代替助手做本可自动完成的调查。
2. **少打扰但不越权。** 不为常规工程步骤逐项索要确认；也不把“主动推进”解释为可以擅自操作生产环境或真实数据。
3. **先验证，再宣称。** 代码提交不等于测试通过；CI 通过不等于发布；镜像发布不等于部署；部署不等于真实设备验收。
4. **失败先负责排查。** 对自己引入的问题先修复并补测试；若确实需要用户操作，提供一条明确、可复制、尽量只读的命令或步骤。
5. **保持可追溯与可回滚。** 重要改动通过独立提交/PR，记录 SHA、镜像 Tag/Digest、备份和验收证据；避免无关改动混入。
6. **阶段性交付。** 一个工作单元达到约定验收标准后再汇报；同时清楚列出尚未完成的事项和真正的阻塞点，不用“进度更新”代替交付。
7. **用户是最终体验验收者。** 助手负责把工程准备做到尽可能完整；只有真实体验或授权判断必须由用户作出时，才将工作交回用户。

这套原则适用于 Core、Satellite、项目文档、CI、发布和后续扩展。若具体安全规则与效率发生冲突，始终以权限边界、数据安全和可恢复性优先。

---

## 10. 当前项目快照（2026-12-17，A4 生产验收与恢复专项更新）

| 项目 | 当前主线 / 生产基线 | 已核实状态 |
|---|---|---|
| 项目宪章 | `main` | 仅维护本 README；不承载应用源码或发布镜像 |
| Core 主线 | `core/main`：`c13deee36a071c4921db3f994d7fdbe2cb0a62fa` | Identity V3、Memory/成长管理、FIFO、崩溃恢复和浏览器断线恢复相关代码/测试/文档已合并；最新 Core Service CI 覆盖已合并的专项测试 |
| Core 生产 | `ghcr.io/banmuxing/guifen-core:sha-932b57974067f8c2358f2aa37f9d8e123045d5bf`；RepoDigest `sha256:973994873293fc2f55cc970159778d984b72df04d3854769a3167c7114e6fb9e` | Unraid 容器 running / healthy；`/health/ready` HTTP 200；schema v1–v12 已应用；SQLite integrity 与外键检查通过。最近合并的测试/文档 PR 未发布或部署新镜像 |
| Core 数据与身份 | 生产只读核查（2026-12-17） | Identity V3=`active`，V1=`review`、V2=`draft`；V3 SHA-256 `07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`。三轮正式对话、六条消息序号 1–6、三次模型调用均 completed；正常 Core 重启后数据和历史仍完整 |
| Core 设备与权限 | 正式设备“书房” | 设备有效，仅有 `dialogue:read`、`dialogue:write`。临时 A/B 设备已完成 Memory read/write/delete scope 隔离测试并撤销；没有扩大正式设备权限 |
| Core Memory / Growth | 生产只读核查（2026-12-17） | Memory items/versions/sources/events 与 Growth events/audits 仍为空；没有真实长期记忆写入。真实 Memory 写入、纠正、撤回和删除尚未进行，必须另行明确授权 |
| Core 恢复自动化 | PR #90、#99、#101 | 覆盖 indeterminate FIFO 屏障、启动恢复、requestId 不重复调用、隔离环境 SIGKILL 崩溃，以及浏览器 HTTP fetch 中断后继续完成/查询/幂等重放；均使用临时数据库和 fake model transport |
| Satellite 主线 | `satellite/main`：`8681033b335cb82fcd7ad9aadccceb6afcfba62d` | PR #91/#92/#100 已合并：容量 8、9 条整批 fail-closed、非法/冲突恢复快照拒绝，以及 UI 明确呈现恢复不完整状态；Compose 镜像标签与发布工作流已由 PR #37 对齐 |
| Satellite 生产 | `ghcr.io/banmuxing/guifen-web-satellite:sha-0705c69`；Digest `sha256:a19b104d8912e94d804651ef13fa9e6bce3528c3455ce7331068414978f260a0` | 用户已部署至 `guifen-web-satellite-test`；首页、Satellite→Core connectivity 与刷新后连接保持通过。最新测试/文档/Compose 变更没有更新生产容器 |
| 正式对话 | Core + Satellite | 三轮真实文字对话与刷新历史恢复已通过；仅覆盖已授权会话和设备，不代表语音、Memory、MCP 或工具执行已验收 |
| 尚未验收 | 生产故障演练与浏览器容量体验 | 生产异常崩溃/真实网络故障注入未做；超过 8 条 backlog 的真实浏览器 UI 行为未做。自动化测试通过不等于生产故障注入通过 |

### 当前下一步（A4 收尾与 Memory 前置验收）

1. 完成隔离环境中的网络断开/恢复和请求中断专项；Core 浏览器 HTTP abort 的隔离测试已合并，继续覆盖其他故障边界。
2. 超过 8 条 backlog 的隔离浏览器验收栈已由 Core PR #107 合并，使用独立 Core/Satellite、SQLite、TLS Gateway 和 9 条测试请求；现在需要用户在 Unraid 启动测试栈并完成浏览器目视验收。
3. Core LAN Memory 管理生命周期 HTTP 集成测试已由 PR #103 合并且 CI 通过；下一步在隔离环境继续检查管理页面的真实浏览器交互，生产 Memory 仍保持空数据。
4. 在文字链路和记忆治理稳定后，再推进声纹识别与语音经 Core 的完整闭环。

**安全边界：** 最近合并工作没有修改 Unraid、生产数据库、Core/Satellite 生产镜像、Caddy、Nginx 或设备权限；没有执行生产故障注入、真实 Memory 写入/删除、额外模型调用、MCP 或对外操作。正常重启通过不等于异常恢复授权。

## 10.1 历史项目快照（2026-12-16；已由 2026-12-17 快照取代）

| 项目 | 当前主线 | 已知状态 |
|---|---|---|
| Core | [`core/main`](https://github.com/banmuxing/guifen-web-satellite/tree/core/main) | 当前审查提交 `0a0e6a5`；Core CI run `49728351335` 与镜像发布 run `49728351380` 成功；管理中心已由用户实际访问，设备“书房”有效，Scope 为 `dialogue:read`、`dialogue:write`。当前运行镜像 Tag/Digest、schema 与 health 尚未在本轮只读核实；Identity 未激活，Memory 未进行真实设备验收 |
| Satellite | [`satellite/main`](https://github.com/banmuxing/guifen-web-satellite/tree/satellite/main) | 当前提交 `b17fa40`；镜像 `ghcr.io/banmuxing/guifen-web-satellite:sha-b17fa40`，用户确认测试容器正在运行；CI run `49783414983` 与 Docker 发布 run `49783414915` 成功；设备配对与刷新后连接恢复已通过，正式消息成功、多轮对话、语音和 Core 重启恢复仍未验收 |
| 默认分支 | `main` | 仅保留本项目宪章；应用源码分别维护在 Core 和 Satellite 主线 |
| 旧开发分支 | 已清理 | 长期只保留上述三条主线；Packages、Releases 与 Tags 独立保留 |


### 2026-12-16：Core LAN 管理中心与双端配对闭环

- Core 管理中心直接由 Core 提供；当前局域网入口为 `http://192.168.0.2:8788/`（自动跳转到管理中心）。代码默认允许 `192.168.0.0/24`、`10.100.0.0/24`（WireGuard）和 loopback；`trustProxy=false`，不信任转发头。管理页面不经 Satellite/Caddy 暴露。若未来访问策略只允许家庭 LAN，应单独调整并验证该 CIDR。 当前管理员页面使用 HTTP，管理员 Cookie 只有 HTTPS 请求才带 `Secure`；因此管理员密码与会话 Cookie 在普通 LAN 链路上不加密。IP 白名单不是传输加密，需保持可信 LAN/VPN 环境，不应暴露到公网或不可信 Wi‑Fi；后续可单独规划内网 HTTPS。
- 首次访问设置独立管理员密码；管理员会话与 Satellite 设备 Cookie 完全分离。Core 统一创建 Principal、设备、配对码、授权 scopes、撤销设备并记录审计。
- Satellite 只负责本终端配对与状态展示；网络失败会自动调用 Core 连通性探测，减少依赖浏览器开发者工具。
- Nestor 的中枢管理/卫星管理模型、Home Assistant 的图形化配置、Syncthing 的设备配对与撤销流程作为设计参考；不引入其运行时依赖。
- 当前未激活 Identity、未开始真实 Memory 使用、未启用工具执行；本轮设备验收没有调用模型完成对话，也没有修改 Caddy 网络。

**2026-12-16 真实设备验收结果：**

- Core 管理中心显示设备“书房”状态有效，授权 `dialogue:read`、`dialogue:write`。
- Satellite 终端 ID：`guifen-web-abc6e6a8-f30c-4dac-954d-dddaed27bf0e`。
- 用户确认 `sha-b17fa40` 版本配对后刷新仍显示“已连接 Core”。这证明设备凭证可跨页面刷新恢复。
- 首次消息“在么”未被后台接受。Core 源码在 Identity 未激活时会返回 `409 IDENTITY_NOT_ACTIVE`，并在持久化用户消息和调用模型前拒绝；Satellite 会将其标记为不可自动重试的 `not-executed`。该代码路径与现象吻合，但该次原始 HTTP 响应/requestId 未留存，故精确运行时错误码尚未实证。
- 因此当前通过的是**设备身份配对与刷新恢复**，不是正式对话验收。Identity、Memory、MCP 和工具执行仍保持未激活/未开放。
- 只读代码审查发现 Core 服务启动会通过 `openDatabase() → runMigrations()` 自动应用未执行的数据库迁移，与项目要求生产迁移先核对/批准存在冲突；Core 启动还会初始化并回放 Memory deletion ledger。需先明确迁移闸门和备份策略，不在本轮触发重启或迁移。
- Satellite 当前刷新后只恢复连接状态和 pending requests，不加载 Core 已保存的可见聊天历史；此外 Core 待处理轮次按新到旧排序，Satellite 仅取 8 条并按原序恢复，存在 FIFO 反转/旧请求遗漏风险。两项都需要在正式对话前修复并验收。

**当前代码与设备验收证据：**

| 组件 | 当前代码/镜像证据 | 设备验收状态 |
|---|---|---|
| Core | `core/main` 提交 `83106612a2714dc66242bc4e0a677f4d673c3e8e`；镜像 `ghcr.io/banmuxing/guifen-core:sha-83106612a2714dc66242bc4e0a677f4d673c3e8e`；Digest `sha256:93156b8f2f34c9e7740e388cc1927057f6b97a28f2c9f9545430cb917ecb8fca`；发布 CI `49838454270` 成功 | 镜像已发布，Unraid 生产容器尚未更新；设备配对已验收，正式消息/模型对话未验收 |
| Satellite | `satellite/main` 提交 `2615242a3839e7778bcbe9cec99903a790f8bf1b`；镜像 `ghcr.io/banmuxing/guifen-web-satellite:sha-2615242`；Digest `sha256:9a8e520beb6f5d4d5d0f1843d295f41b92c02acaad2828f7b81b775f481a2342`；发布 CI `49838473868` 成功 | 新镜像已发布，Unraid 生产容器尚未更新；之前版本配对和刷新恢复通过 |

Core 代码分支构建/发布成功不代表 Unraid 当前容器运行该 SHA。不得仅凭管理界面可用推断生产镜像版本；后续应只读核对准确 Tag/Digest。

### 开发入口

- [Core 开发说明与进度](https://github.com/banmuxing/guifen-web-satellite/blob/core/main/README.md)
- [Satellite 开发说明与进度](https://github.com/banmuxing/guifen-web-satellite/blob/satellite/main/README.md)

---

### 2026-12-16：Core/Satellite 待恢复请求 FIFO 与溢出保护

正式对话验收前发现：Core 原待恢复接口使用可变的 `updated_at DESC` 排序且最多返回 100 条，Satellite 仅拉取 8 条，可能导致恢复顺序反转和较早请求遗漏。

已合并两个相互配套、分支隔离的修复 PR，并成功发布对应镜像：

- [Core PR #48：固定快照与 SQLite 插入序列 Keyset 分页](https://github.com/banmuxing/guifen-web-satellite/pull/48)。接口按稳定插入顺序返回待恢复请求，页大小最多 100，固定快照排除扫描期间新增请求；无数据库迁移。
- [Satellite PR #49：完整分页恢复与本地容量 fail-closed](https://github.com/banmuxing/guifen-web-satellite/pull/49)。读取全部页面、按原始 requestId 去重；超过 1,000 条安全扫描上限、游标异常或本地恢复容量不足时，明确暂停，不静默截断或部分恢复。当前 Core 会话本地待处理容量仍为 8；若后台待恢复请求超过 8 条，Satellite 会整批暂停而不是只恢复前 8 条，扩容属于后续单独决策。Nestor 继续使用原有 legacy Adapter，不引入 Core 依赖。

自动化验证：
- Core：Repository/Route 测试、Core 服务构建、Docker 镜像构建与容器启动/持久化卷 Smoke Test 已通过。
- Satellite：架构边界检查、全部单元测试、类型检查与构建均已通过。
- 测试覆盖包括 23 条 Core 请求跨页、分页期间新增请求、12 条 Satellite 恢复请求、重复 requestId、游标异常和本地容量溢出。

**历史状态（2026-12-16）：PR #48、#49、#50 均已合并；当时记录两个新镜像已推送 GHCR、尚未部署到 Unraid。** 该段是 FIFO 修复刚完成时的历史记录；截至 2026-12-17，Core 新镜像已经部署，Satellite PR #62/#63 的新代码尚未发布镜像或部署。生产状态以本 README 的 2026-12-17 快照与 A2 进度为准。

**本 README 是项目级治理基准。** 两个开发分支 README 负责具体技术进度；发生冲突时，实际代码、自动化结果、生产部署证据和用户验收记录优先于过时文档，并应尽快修正文档。


### 2026-12-17：A2 代码修复进度

- Satellite PR #62 已合并：配对/只读初始化不再创建空 conversation；仅在用户首次主动提交消息时创建会话。
- Satellite PR #63 已合并：新页面初始化恢复当前 active conversation 最近 100 条持久化消息；提交阶段明确拒绝的 4xx 产生终态 `not-executed`；幂等冲突、408/网络超时/5xx 和状态查询 404 保持 unknown/uncertain，不自动重发；UI 展示错误码与原因。
- PR #62 / #63 的 Satellite 架构检查、单元测试、TypeScript 类型检查与构建均通过。
- 当前 Satellite 代码基线提交：`0705c6928718b3231c6f32e1937a4e5796a4aa17`。对应镜像 `ghcr.io/banmuxing/guifen-web-satellite:sha-0705c69` 已由 GitHub Actions 发布，Digest `sha256:a19b104d8912e94d804651ef13fa9e6bce3528c3455ce7331068414978f260a0`；尚未确认部署到 Unraid。
- A2 还需真实设备验收：空会话不创建、历史刷新恢复、错误分类呈现、pending 容量 8 的整批 fail-closed、Core 重启与网络中断恢复。

---

## 2026-12-17：A2 Satellite 最终审查与生产部署状态（最新）

本节更新并取代上方 2026-12-17 A1/A2 快照中关于 Satellite 镜像“尚未确认部署”的旧状态。

- Satellite 运行时代码基线：`0705c6928718b3231c6f32e1937a4e5796a4aa17`，PR #62/#63 已合并。
- 用户于 2026-12-17 将 `ghcr.io/banmuxing/guifen-web-satellite:sha-0705c69` 部署到 Caddy 实际入口容器 `guifen-web-satellite-test`。
- 用户提供的容器 Image ID：`sha256:32cfd30b784665a3aee33869227deec1cfa7b7bda819bf8c456f83c594829a1d`。
- 用户提供的实际 RepoDigest：`sha256:a19b104d8912e94d804651ef13fa9e6bce3528c3455ce7331068414978f260a0`，与发布记录一致。
- 容器为 running；本机首页 HTTP 200；经 Satellite 代理访问 Core connectivity 返回 HTTP 200、`reachable`；用户确认浏览器刷新后仍保持 Core 连接。
- 因此，Satellite 新镜像部署、首页、Satellite→Core 代理连通性及刷新后连接保持均已通过设备验收。不要把这些结果扩大解释为真实消息、多轮对话、历史恢复、pending request 恢复或 Core 重启恢复通过。
- 最终 A2 专项补充 PR 增加了 HTTP 400/405/413/415/409 archived 明确拒绝分类回归、Core 历史 API 请求契约测试，以及 BackendSession 历史回调集成测试。其测试状态以该 PR 的 CI 为准；本次补充仅修改测试和文档，不改变已部署运行时代码，因此现有镜像无需因测试/文档改动单独重新部署。

### A2 当前结论

- 代码实现：完成（PR #62/#63）。
- 生产部署：完成（`sha-0705c69`，Digest 已核对）。
- 部署基础设备验收：首页、Core 代理连通性、刷新后连接保持：通过。
- 正式对话及真实历史恢复：未验收；生产数据库当前没有正式对话历史。
- pending 容量 8、Core 重启、网络中断及不确定请求恢复：自动化覆盖部分语义，真实设备验收仍未完成。
- Identity V3 仍为 draft，未激活；本阶段没有调用模型、创建正式对话或写入 Memory。

### A2 最终回归测试 CI 结果（2026-12-17）

- PR #71 已合并，合并提交：`8ebe99b3f2ead9ece3400137c2182fa4fb31ea51`。
- GitHub Actions `Validate Web Satellite` 成功：架构边界检查、全部单元测试、TypeScript 检查和生产构建均通过。
- Workflow run：`49985112368`。
- 本次最终补强只修改测试和文档，不改变已部署运行时代码；生产镜像仍对应 `sha-0705c69`。



---

### 2026-12-17：A3 Identity 审核状态核验（最新）

- 用户已明确授权提交 V3 审核；Unraid CLI 返回“已提交审阅：v3，当前状态：review”。
- 随后只读核验确认 v1=`review`、v2=`draft`、v3=`review`；当前生效版本仍为“尚无（人格未激活）”；V3 激活时间为空。
- V3 内容 SHA-256 仍为 `07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`，与冻结基线一致。
- A3 已完成。提交审核不等于激活；正式文字对话、模型调用、真实 Memory 写入和权限扩大仍需各自遵守明确授权边界。
- PR #76 已补齐 Identity 回退草稿 API 的 HTTP 回归测试并通过 Core Service CI；Core 分支文档同步见 PR #77。



---

## 2026-12-17：A4 前置审查最新状态更正

本节覆盖本 README 较早快照中的过时状态描述。

- Identity V3 当前状态为 `review`，不是早期记录中的 `draft`；V3 内容哈希与冻结基线一致，当前 active identity 仍为 0，**V3 未激活**。
- A4 前置代码审查已完成。Core 与 Satellite 的幂等、历史恢复、模型失败、重启恢复、FIFO 与容量保护实现/测试覆盖已核对；真实设备正式对话仍未验收。
- PR #79 修复 Core 更早 `indeterminate` turn 未阻止后续轮次的 FIFO 缺口，Core Service CI run `49987497561` 全部成功并已合并，合并提交 `932b57974067f8c2358f2aa37f9d8e123045d5bf`。
- PR #80 增加 Core 启动恢复到 HTTP 状态查询的集成测试，Core Service CI run `49987852542` 全部成功并已合并，合并提交 `38e31b862362d3d558f6aeeac41febcd6216bee`。
- Core 文档已通过 PR #81 合并（`1f9ebdf0935e924e3cdb6adaac578fded7546899`）；main README 通过 PR #82 合并（`64e14b6d5e82975ed8db9c6f4b46f40daa72f371`）；Satellite README 通过 PR #83 合并（`a57cd8abcb8a1eadaed4be8a83bddd7c30b2d39d`）。
- 生产 Core/Satellite 镜像和 Unraid 配置均未因本轮工作改变；生产对话、messages、model invocations 仍为 0。未激活 V3、未调用模型、未写 Memory、未扩大设备 Scope，未修改 Caddy/Nginx。

### 代码与真实验收边界

- 自动化 CI 成功只证明相应代码分支构建、测试和容器 Smoke Test 通过，不代表生产部署或真实设备对话通过。
- Satellite 历史恢复目前有 API/Adapter/Session 回调测试，但无完整浏览器 UI 渲染验收。
- Core 重启后的 pending→indeterminate 现在有 PR #80 自动化集成测试；真实设备重启、断网、刷新和多轮对话仍需单独授权后验收。
- 本地待处理容量仍为 8；超过容量整批 fail-closed，不擅自扩容。


---

## 2026-12-17：A 阶段生产验收最新状态（A4 正式对话与重启恢复）

本节为当前事实快照，覆盖本文较早日期快照中关于 Identity、正式对话、生产镜像和重启验收的过时状态；历史记录保留用于追溯。

### 已完成的生产验收

- **Identity V3 已正式激活**：生产 active version ID 为 `e74b6306-34c2-4174-9988-15e0591afc2d`，版本 3，状态 `active`；SHA-256 为 `07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`，与冻结基线一致。激活时间：`2026-12-17T06:04:01.822Z`。
- **正式文字对话已完成三轮**：同一 conversation `868cacc0-6971-49d2-bde5-e6d0dffb53bd`；三条 turn 均为 `completed`，六条消息序号连续 1–6，三次模型调用均 `completed`，均使用 Identity V3，无错误。
- **生产 Core 已升级**：镜像 `ghcr.io/banmuxing/guifen-core:sha-932b57974067f8c2358f2aa37f9d8e123045d5bf`；RepoDigest `sha256:973994873293fc2f55cc970159778d984b72df04d3854769a3167c7114e6fb9e`。升级前数据库备份：`/mnt/cache/appdata/guifen-core-backups/guifen-core-pre-932b579-20261217-142806.tar.gz`，SHA-256 `b7445169b5c7594d41ba4ca07c30228ec36e6ea7dca66be48ad2b7f945adedfa`，归档完整性检查通过。
- **真实生产正常重启恢复验收通过**：用户明确授权一次 `guifen-core` 正常重启。重启前无未完成 dialogue turn/model invocation；重启后容器 `running/healthy`，`/health/ready` HTTP 200（database 与 memoryLedger 均为 ok），Satellite connectivity HTTP 200/reachable。
- **重启后持久化核验通过**：SQLite `integrity_check=ok`、外键检查无异常；V3 active 与 SHA-256 保持；三轮 turn、六条消息（sequence_no 1–6）、三次模型调用完整；Memory 与 Growth 表仍为 0；用户确认浏览器刷新后原三轮历史完整显示且连接正常。
- 本次重启验证的是**正常容器关闭/启动后的持久化恢复**，不代表真实异常崩溃、网络中断、indeterminate 请求恢复或 >8 backlog 的生产故障注入已经验收。

### 当前状态更正

- A3 Identity V3 激活：完成。
- A4 正式文字对话：三轮真实生产对话、刷新历史恢复：完成（仅覆盖上述已授权会话与设备）。
- Core 镜像升级与正常重启恢复：完成。
- Memory 真实写入/修改/删除闭环：未完成；当前 memory_items、memory_versions、memory_sources、memory_events、growth_events、growth_event_audits 均为 0。删除账本状态已读取，但本次未重新执行独立哈希链审计。
- Satellite 语音经 Core 的完整闭环、声纹识别、MCP/外部工具执行：未完成，仍遵守各自授权门槛。
- FIFO 异常恢复专项：代码与 CI 已有基础（Core PR #79/#80；Satellite 已有恢复与 fail-closed 测试），但真实故障注入尚未验收。下一步优先在隔离测试环境验证 indeterminate FIFO 屏障、requestId 幂等、Core 启动恢复及本地容量 8 的 fail-closed；不在当前稳定生产会话上制造故障。

生产基线、设备验收和授权范围必须分开记录。正常重启通过不等于授权后续故障注入；本节不授权生产变更、Memory 写入、模型调用、MCP 或权限扩大。


---

## 2026-12-17：FIFO 与异常恢复专项自动化验收补强（最新）

本节记录 Core 与 Satellite 已合并的专项回归测试；它们不改变生产部署基线。

### 新增测试与结果

- **Core PR #90 已合并**，提交 2473c81cf00a706acc9f1e117b551a78d6fd1f2f。在临时 SQLite 数据库和 fake model transport 中，模拟 Core 启动时将 pending invocation 转为 indeterminate；同一 requestId 多次重放返回同一不确定结果，不重复调用模型；后续 accepted 请求不能越过更早 indeterminate 请求，且仍可查询，不被静默丢弃。
- Core Service CI run 49999584487 成功：依赖审计、测试、构建、Core Docker 镜像构建、容器启动与持久化卷 Smoke Test 全部通过。
- **Satellite PR #91 已合并**，提交 f8d69aceb5f3bea859dae251372ae512d54fa4c3。明确固定当前 Core 会话本地容量 8：恢复 9 条时整批拒绝，不部分恢复、不派发任何请求，并拒绝新请求。
- Satellite Validate CI run 49999451272 成功。
- **Satellite PR #92 已合并**，提交 29ab1994d6492d69ba63e298aa9f3f6d316fa839。待恢复记录增加运行时校验：只接受 accepted/processing/indeterminate；校验 requestId、turn/message 关联、正整数 sequenceNo、原始文本；相同 requestId 若内容或状态冲突则 fail-closed，不发布不完整/冲突快照。
- Satellite Validate CI run 49999737636 成功。

### 当前结论与边界

- Core FIFO 屏障、启动恢复、requestId 重放幂等已有 Repository + HTTP 集成回归覆盖。
- Satellite 固定快照分页、requestId 去重、分页失败不发布部分结果、本地 8 条容量整批 fail-closed、非法/冲突恢复记录 fail-closed 均有自动化覆盖。
- Core/Satellite 两端相关代码均已合并至各自开发主线；本轮未发布新镜像、未升级 Unraid 容器。
- **真实异常崩溃、断网期间请求、生产 indeterminate 故障注入、超过 8 条 backlog 的真实浏览器 UI 表现仍未验收。** 不在稳定生产会话上主动制造这些故障；如需真实设备故障演练，必须另行明确授权并使用隔离测试环境优先。
- Core 生产镜像仍为 sha-932b579...；Satellite 生产镜像仍为 sha-0705c69。测试合并不等于发布或部署。


---

## 2026-12-17：A4 正式对话与恢复专项最新状态（取代此前同日旧快照）

本节为当前最新项目事实，覆盖此前关于 Identity 未激活、正式对话为 0、生产重启未验收和异常恢复自动化未完成的过时描述。较早快照保留作历史追溯。

### 已完成的生产验收

- Identity V3 已在用户明确授权后正式激活，生产 active version 为 3，SHA-256 `07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`。
- 同一生产 conversation 完成三轮真实文字交流；3 turns、6 messages（sequence 1–6）、3 model invocations 均 completed，用户确认刷新后历史完整显示。
- Core 生产镜像为 `sha-932b57974067f8c2358f2aa37f9d8e123045d5bf`，RepoDigest `sha256:973994873293fc2f55cc970159778d984b72df04d3854769a3167c7114e6fb9e`。
- 用户明确授权的一次生产 Core 正常重启已通过；重启后 ready、Satellite connectivity、SQLite integrity、外键检查及身份/对话持久化均正常。重启前无未完成请求，因此不覆盖异常恢复。
- 生产 Memory/Growth 表仍为空；真实 Memory 生命周期尚未验收。删除账本此前只读状态元数据已核对，但不能据此宣称本轮完成了独立哈希链审计。

### 已合并的恢复专项工作

- **Core PR #90**：HTTP 集成测试验证启动恢复到 `indeterminate`、相同 requestId 重放不重复调用模型、后续请求被 FIFO 屏障阻挡。
- **Core PR #99**：隔离子进程在 fake model request in-flight 时收到 SIGKILL；新进程复用临时 SQLite 后恢复为 `indeterminate`，FIFO 屏障生效，模型调用为 0。
- **Core PR #101**：真实 loopback HTTP 测试中，浏览器 fetch 在模型请求进行中 abort；Core 仍完成请求，结果可通过 requestId 查询，同一 requestId 重放不产生第二次模型调用。
- **Satellite PR #91/#92**：本地容量 8、9 条恢复整批 fail-closed；未知状态、缺字段、关联不一致和重复 requestId 内容冲突均拒绝整批恢复。
- **Satellite PR #100**：恢复不完整时 UI 明确告警，并禁止切换后台模式与语音派发。
- **文档 PR #96/#97/#98/#102/#104/#106/#108**：分别同步 Core、Satellite、项目路线图、Core Service 当前生产快照、A4 恢复状态、Memory 管理 UI 错误处理及隔离浏览器验收栈状态。
- **Core PR #107 已合并**：新增隔离浏览器验收栈，固定 Core 镜像 sha-932b579...、Satellite 镜像 sha-8a3bd5e，独立 SQLite/TLS volumes 和前置 Gateway，9 条测试请求验证本地容量 8 的 UI fail-closed。该栈尚未在 Unraid 启动；等待用户完成浏览器验收。
- **Compose PR #37**：将示例镜像标签从不会发布的 `latest` 改为 Satellite 发布工作流实际生成的 `satellite-edge`。
- 上述相关 PR 均已合并；#11 是 V3 激活前的过时 Identity v2 快照，已注明原因并关闭，未合并。
- **Core PR #103 已合并**（提交 `5a3b037cede8f0967d96bc9a96a135af3fb844d4`）：LAN Memory 管理生命周期的临时数据库 HTTP 集成测试覆盖列表、错误确认拒绝、确认、追加版本纠正、撤回、删除和删除后仅保留审计元数据；Core Service CI run `50003544302` 成功。该测试不写入生产 Memory。
- **Core PR #105 已合并**（提交 `28d068e30c61cdee3b11336c61156cc63a37b12d`）：LAN Memory 管理 UI 的纠正、确认、撤回操作现在会捕获 API 失败并向管理员显示错误；Core Service CI run `50003958250` 成功。未改变 Memory 生命周期、权限或确认语义。

### 仍未完成的工作

1. 生产环境异常崩溃/真实网络故障注入未做；隔离 SIGKILL 与浏览器 HTTP abort 测试不能替代生产故障演练。
2. 超过 8 条 backlog 的真实浏览器 UI 行为尚未验收；PR #107 已准备好隔离测试栈，但尚未由用户在 Unraid 启动并完成目视验收。
3. Memory 管理生命周期的 HTTP 集成测试 PR #103 等待 CI；真实生产 Memory 写入、纠正、撤回、删除仍未进行。
4. 删除账本的独立哈希链/checkpoint 审计仍需单独执行并记录。
5. 声纹识别、语音经 Core 的完整闭环、MCP/外部工具执行仍未完成，继续遵守各自授权门槛。

### 当前生产边界

- 生产 Core 镜像仍为 `sha-932b579...`，Satellite 仍为 `sha-0705c69`；最近合并的测试、UI 和文档 PR 未发布/部署新镜像。
- 没有修改生产数据库、人格、记忆、设备 Scope、Caddy 网络或 Nginx/Caddy 配置。
- 不在稳定生产会话上制造故障；真实 Memory 写入/删除、模型调用、权限扩大、MCP/外部操作和生产变更仍须各自明确授权。


---

## 2026-12-17：恢复容量溢出安全保护真实浏览器验收完成（最新状态）

本节更新此前“隔离测试栈尚未启动、真实浏览器 UI 尚未验收”的历史待办；旧记录保留用于追溯，以本节为当前状态。

- Core FIFO 屏障、Satellite 恢复容量 8 的整批 fail-closed、恢复快照一致性校验已具备自动化覆盖（Core PR #90；Satellite PR #91/#92）。
- 用户已在 Unraid 启动独立恢复溢出测试栈，并在真实浏览器确认 9 条隔离 pending 请求超过本地容量 8 时，恢复不完整告警持续显示，所有新指令暂停。
- Satellite PR #110/#111 已合并：恢复不完整期间禁用自主监听、手动录音及语音派发；手动录音按钮有清晰禁用样式与解释提示。最新发布镜像为 `ghcr.io/banmuxing/guifen-web-satellite:sha-f50632a`。用户确认该镜像在隔离测试容器中运行且最终浏览器验收通过。
- 用户没有开启麦克风、没有授予录音权限、没有发送语音。9 条隔离测试请求保留，未清空。
- 文档收尾 PR #112（Satellite README 与专项验收报告）及 PR #113（Core 隔离测试栈固定镜像和验收说明）已合并；Core Service CI run `50011907463`、Satellite Validate run `50011899750` 均成功。
- **生产边界：** 最新 Satellite 镜像尚未部署到生产 Satellite；生产 Core、SQLite、Caddy、Nginx/反向代理、设备 Scope 均未因本专项改变。生产异常故障注入未执行。
- **隔离环境生命周期：** 测试容器与测试卷目前保留，避免在验收记录完成后立即销毁唯一的现场复现数据。后续可先停止并移除容器/测试网络而保留 SQLite 与证书卷；彻底删除测试卷需单独确认。

专项记录：
- [Satellite 恢复不完整浏览器验收](https://github.com/banmuxing/guifen-web-satellite/blob/satellite/main/docs/recovery-incomplete-browser-acceptance-2026-12-17.md)
- [隔离恢复容量溢出测试栈](https://github.com/banmuxing/guifen-web-satellite/tree/core/main/core-service/test-harness/recovery-overflow)
