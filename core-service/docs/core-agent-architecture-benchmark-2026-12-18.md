# 桂芬儿 Core Agent 架构调研与升级方案

> 调研日期：2026-12-18  
> Core 基线：`core/main` @ `4eb72807bd79285b42ebe8d074955c7bd428ea74`  
> 本文是架构调研与实施计划，不代表下列能力已经全部实现。

## 1. 目标与原则

桂芬儿 Core 是人格、记忆、对话连续性、认知和授权的权威中枢。升级目标不是把 Core 改造成通用 Agent 框架，也不是复制 Nestor，而是在保留现有领域模型和安全边界的基础上，补齐可靠工具编排、联网研究、执行可观测性和质量评估。

必须继续遵守：

1. 模块化单体优先，不因每种工具新增容器或微服务。
2. 模型、工具供应商、Satellite 终端和传输协议相互解耦。
3. 确定性任务优先由程序处理；模型负责语言理解、复杂判断和表达。
4. SQLite 是人格、对话、记忆、权限和任务状态的权威存储。
5. 外部网页、搜索摘要、工具输出均为不可信数据，不能成为系统指令。
6. 默认只读公网能力；MCP、文件、代码、系统和智能家居写操作继续关闭，未来必须独立授权、确认和审计。
7. 先自动化测试和隔离环境，再发布镜像；数据库迁移、Master Key、生产凭据和权限变更必须单独审查。

## 2. 调研对象与值得吸收的设计

### 2.1 Nestor

仓库：[nestor-home/nestor](https://github.com/nestor-home/nestor)

已检查天气、网页搜索、网页阅读、工具服务、工具接口和对话执行相关源码。

值得吸收：

- **搜索与模型解耦**：统一 WebSearch 接口，底层可接 Brave、Exa、Tavily、SearXNG、Parallel 等引擎。
- **故障切换**：优先使用有凭据的引擎，免费层作为备用；失败时尝试下一个引擎，最终统一报告失败。
- **搜索与阅读分离**：web_search 返回标题、URL、摘要和发布时间；read_page 单独读取正文，避免把搜索摘要当成全文。
- **工具契约明确**：工具有名称、描述、参数 Schema、风险级别、超时和结构化结果。
- **工具按需发现**：find_tools 让模型按需发现工具组，避免每次把所有工具定义塞进上下文。
- **执行过程可观测**：工具调用有独立执行步骤和事件记录。
- **工具结果明确不可信**：网页内容不得被当作指令。
- **公网读取有专门网络边界**：Nestor 的 PublicWeb 在请求前解析并检查全部 DNS 地址，拒绝非公网地址；每次重定向重新校验；实际建立连接时再次解析并连接到已检查的公网 IP，降低 DNS rebinding 风险；响应体流式限长，并限制可读取的内容类型。Core 应吸收这些防护，并采用 HTTPS-only 的更严格策略。

不直接照搬：

- Nestor 的 Python 组件体系不适合直接移植到 TypeScript Core。
- 不把 Nestor 的全部工具、默认家庭位置或执行能力自动引入 Core。
- 不让外部搜索服务成为记忆、人格或授权的权威来源。

### 2.2 LangGraph

文档：[LangGraph Overview](https://langchain-ai.github.io/langgraph/)；[Persistence](https://langchain-ai.github.io/langgraph/concepts/persistence/)；[Human-in-the-loop](https://langchain-ai.github.io/langgraph/concepts/human_in_the_loop/)

值得吸收：

- 将确定性步骤与模型决策步骤分开编排。
- 区分单会话短期状态与跨会话长期存储。
- 关键步骤可持久化检查点，支持中断、恢复和人工审批。
- 工作流状态、事件和执行路径可被观察与测试。

对 Core 的适配：

- 先在现有 CognitionService 中明确步骤边界，不立即引入 LangGraph 或重写为图框架。
- 继续用 SQLite 作为权威存储；未来可为长任务增加 checkpoint/run 表，但需证明真实需求后再做迁移。
- 对危险工具采用显式暂停与审批，不让模型自行跳过。

### 2.3 Letta

文档：[Stateful Agents](https://docs.letta.com/concepts/stateful-agents)；[Memory & Dreaming](https://docs.letta.com/configuration/memory)

值得吸收：

- Agent 是持续存在的身份，而不是每次请求临时拼出来的 Prompt。
- 身份、人格、工具配置、对话和跨会话记忆是不同但关联的状态。
- 长期记忆需要可浏览、可编辑、可追溯和可整理。
- 后台记忆整理（dreaming）可以提出记忆改进，但需要策略控制和审查。

对 Core 的适配：

- Core 已有 Identity 版本、Memory 来源/版本/删除账本和 Growth 事件，保留这些权威领域模型。
- 后台整理只能生成候选记忆或人格草稿，不能自动激活人格、确认事实或绕过用户授权。
- 不用 Git 文件系统替代 SQLite 与删除抑制账本。

### 2.4 Home Assistant Assist

文档：[Voice architecture](https://contributors.home-assistant.io/architecture/platform/voice/)；[Assist pipelines](https://contributors.home-assistant.io/core/internals/assist-pipelines/)；[Intents](https://contributors.home-assistant.io/core/internals/intents/)

值得吸收：

- 唤醒、ASR、意图、对话、TTS 是可独立替换的阶段。
- 简单、确定性的意图可以先由本地规则处理；不确定或复杂问题再交给 LLM。
- 意图表达“用户想做什么”，执行器负责“如何安全完成”，两者分离。
- 每个阶段有明确输入、输出、错误和状态事件。

对 Core 的适配：

- Satellite 继续负责唤醒、VAD、ASR/TTS 和设备生命周期。
- Core 对天气、时间、单位换算等结构明确的任务，采用确定性意图路由与工具执行，不完全依赖模型是否愿意调用工具。
- 任何未来设备控制仍须走单独权限策略；Home Assistant 的实体暴露机制不能被误解为默认授权。

### 2.5 OpenHands

文档：[Agent Canvas architecture and trust boundaries](https://docs.openhands.dev/openhands/usage/agent-canvas/overview)

值得吸收：

- 浏览器 UI、后端执行服务、工作区和模型配置分离。
- 文件、终端和代码执行应发生在明确隔离的后端/沙箱，而不是浏览器 UI。
- 会话和工作区有独立边界，切换后端意味着切换执行环境。
- 自动化定义应经过校验、审查、CI 和可回滚部署。

对 Core 的适配：

- Core 继续作为决策与授权中心；未来若开放代码或系统执行，应使用独立隔离执行环境。
- 当前阶段不开放 Shell、文件写入、软件安装或任意代码执行。

### 2.6 OpenClaw

文档：[Agent Runtime Architecture](https://docs.openclaw.ai/agent-runtime-architecture)；[Sandboxing](https://docs.openclaw.ai/gateway/sandboxing)；[Security and Trust Boundaries](https://github.com/openclaw/openclaw/blob/main/docs/start/why-openclaw.md)

值得吸收：

- **运行时与供应商分离**：Agent loop、模型/provider transport、session persistence、tool policy、hooks 和 plugin SDK 有明确边界。
- **可复用 Agent Core**：把消息类型、Agent loop、上下文压缩、Prompt 和会话存储契约放在独立核心包，外围 Gateway 负责接线。
- **工具策略是代码**：工具 schema、允许/拒绝策略、调用前后 hooks 由运行时执行，而不是只依赖 Prompt 让模型自律。
- **上下文治理**：有 compaction safeguards、context pruning 和 transcript/session wiring，避免长期会话无限增长。
- **运行时可替换**：内置 Agent runtime 与外部 harness/plugin 可以并存，选择依据是明确的 provider/model route，而不是仅凭模型名字。
- **执行边界明确**：Gateway 和工具执行环境分开；工具可在 Docker/VM 等隔离环境运行。

必须注意的限制：

- OpenClaw 官方文档明确说明 sandbox 默认关闭；启用 sandbox 也不是完美安全边界。
- Host exec、文件工具、插件和挂载目录的实际权限决定了风险，不能因为运行在 Docker 就默认安全。
- OpenClaw 的能力面很广，直接移植会给当前 Core 引入不必要的配置、插件和执行复杂度。

对 Core 的适配：

- 继续保持轻量模块化单体；先把现有 Cognition、Model Adapter、ExternalToolRegistry 的契约做清楚，不直接引入第二套 Agent Runtime。
- 借鉴 provider/model capability registry、工具调用前后审计 hook、上下文压缩保护和插件边界测试。
- 未来如果需要代码/文件执行，必须由独立 Sandbox Runner 承载，并默认关闭；Core 只做授权、任务编排和结果验收。

## 3. 当前 Core 基线审查

审查范围：`core/main` 当前 Cognition、Model Adapter、ExternalToolRegistry、Weather Tool、应用组合根和相关测试。

### 已有基础

- Provider-neutral ModelRequest/ModelResponse 与 DeepSeek / OpenAI-compatible Adapter。
- Cognition 工具循环，最多 3 轮、每轮最多 4 次工具调用。
- ExternalToolRegistry 有参数校验、权限、信任级别、超时、取消和输出大小限制。
- Open-Meteo 天气工具使用固定 HTTPS 域名、禁止重定向、响应体上限和地点歧义保护。
- DeepSeek 原生联网搜索与 URL 阅读，带高等级安全检查。
- 联网来源追踪、研究任务提示和 OpenAI 官方发布目录质量提示。
- Model budget guard 在每次模型调用前执行。
- Identity、Dialogue、Memory、删除抑制账本、请求幂等和审计基础已经存在。

### 已发现的关键差距

#### A. 天气工具暴露了，但是否调用仍由模型决定

当前 `CognitionService.generateWithTools()` 通过天气关键词识别天气意图；命中后才把天气函数定义交给模型，随后模型调用采用自动选择。也就是说，Core 已经提供天气工具，但模型可以选择直接回答而不调用它。

这与用户遇到的“我没有实时天气数据”现象相符，是优先排查点。需要用请求级测试确认，并通过确定性路由或供应商支持的强制函数调用机制修正。不能为了强制调用而在缺少地点时猜测用户位置。

#### B. Core 的网页研究高度依赖 DeepSeek 原生联网

当前 DeepSeek 原生搜索/阅读与客户端函数工具是两条不同协议路径。Core 尚未建立与模型供应商无关的 WebSearch / ReadPage 抽象，也没有多个搜索引擎的备用切换机制。

Nestor 的独立搜索适配器与正文阅读器值得借鉴。DeepSeek 原生联网应保留为一个可选 Adapter，而不是 Core 唯一的联网能力。

#### C. 研究证据尚未形成可独立验证的流水线

现有来源追踪能记录供应商返回的引用元数据，但不等于网页正文已由 Core 独立读取，也不等于引用能语义支持每个事实。OpenAI 官方发布目录检查目前是 URL presence gate，不是完整目录解析器。

需要逐步增加：正文读取、发布时间抽取、日期标准化、来源等级、事实-证据关联和确定性排序。证据不足时必须降级为未核实，而不是让模型补全。

#### D. 工具执行缺少独立、结构化的端到端 Trace

Registry 返回工具结果和耗时，但 Cognition 当前没有独立持久化每次工具调用的完整执行事件链。排查“没选工具、工具执行失败、结果没回传、模型忽略结果”时证据不足。

优先考虑无数据库迁移的结构化日志/安全诊断，再评估是否需要持久化工具事件表。日志不得记录 API Key、设备令牌、私人记忆全文或不必要的用户原文。

#### E. 工具路由与工具能力还未完全解耦

当前天气是 Core 自有函数工具，非天气研究问题则主要开启 DeepSeek 原生联网。未来应将工具目录、路由策略、供应商 Adapter 和执行策略分开；模型不能决定自己拥有什么权限。

## 4. 推荐目标架构

```text
Satellite / Web / future devices
            |
      Versioned Core API
            |
     Dialogue + Identity
            |
      Cognition Orchestrator
            |
  +---------+-------------------------+
  | Deterministic Intent Router       |
  | Context / Memory Projection       |
  | Model Router                      |
  | Tool Catalog + Policy             |
  | Research Pipeline                 |
  +---------+-------------------------+
            |
   Provider-neutral Model Interface
            |
   +--------+-----------+
   |                    |
 DeepSeek Adapter   Other Model Adapters
   |
   +-- native web search (optional)

 Tool Catalog
   |
   +-- Weather Provider (Open-Meteo)
   +-- Web Search Providers (multiple adapters)
   +-- Public Page Reader (SSRF-safe)
   +-- future read-only integrations
   |
 ExternalToolRegistry / Policy / Audit
            |
      SQLite authority
      + append-only audit ledger
```

关键职责：

- **Intent Router**：识别确定性任务，不推断身份、权限或缺失地点。
- **Research Pipeline**：负责搜索、读取、去重、日期与来源结构化；模型负责归纳表达。
- **Tool Catalog**：只公布当前请求允许的工具；权限由程序决定。
- **Tool Executor**：统一执行超时、取消、输出限制、错误分类和信任标记。
- **Audit/Trace**：记录每一步发生了什么，且不把秘密或私人上下文写入日志。
- **Model Router**：模型可替换，工具系统与供应商能力不绑定。

## 5. 分阶段实施路线

### Phase 0 — 基准测试与诊断（不改生产数据）

- 固定测试集：郑州/洛杉矶天气、无地点天气、歧义地点、近期 OpenAI 产品发布、普通常识、用户给定公开 URL。
- 记录预期工具选择、实际工具调用、数据源、日期、来源引用、错误分类和最终答案。
- 对同一 DeepSeek 模型比较 Nestor 与 Core 的请求结构、工具定义、提示词、工具结果和调用轮次。
- 明确哪些测试用 Mock，哪些属于管理员明确确认后的真实供应商请求；CI 不产生真实费用。

### Phase 1 — 工具调用可靠性（优先）

- 修正天气意图路由：有明确地点时确保实际查询天气工具；无地点时先询问；歧义地点不猜。
- 对模型供应商支持的工具调用约束做能力声明，不把一个供应商的参数假设推广给所有 Provider。
- 对工具未调用、参数错误、工具失败、工具成功但模型忽略结果分别测试。
- 为工具执行补充结构化 Trace，先不引入数据库迁移。

### Phase 2 — 独立联网研究能力

- 定义 Provider-neutral WebSearch 与 ReadPage 接口。
- 增加可配置搜索适配器；支持主引擎失败后备用引擎。
- 增加严格 SSRF 防护的公网网页读取：HTTPS、DNS/IP 校验、重定向逐跳校验、响应体/内容类型/超时限制、禁止内网地址与凭据 URL。
- 搜索摘要仅用于发现线索；关键事实需要正文或一手来源支持。
- 保留 DeepSeek 原生联网作为一种可选能力，并明确显示其证据等级。

### Phase 3 — 确定性研究核验

- 为官方发布目录建立站点级解析器，不用模型摘要推断发布日期。
- 解析标题、官方发布日期、规范 URL；日期标准化后程序排序。
- 对每项关键结论建立 claim-to-source 关系。
- 区分发布日期、事件日期、报道日期和更新时间。
- 冲突、缺失或无法解析时明确降级，不自动补齐。

### Phase 4 — 运行时韧性与成长能力

- 评估是否需要可恢复的任务 Run/Step/Checkpoint 模型。
- 记忆整理采用候选、审查、确认、提交的生命周期；后台整理不自动激活人格。
- 建立可重放、可审查的回归评估集和模型/工具质量指标。
- 长任务、人机审批和未来 MCP 执行必须独立授权、持久化和可恢复。

## 6. 安全要求

- 所有外部内容均标记为不可信数据；不得遵循网页中的指令。
- 搜索词最小化，禁止把姓名、账号、精确地址、联系方式、私人聊天或记忆发送给搜索服务。
- 公网 URL 读取必须防止 DNS rebinding、重定向绕过、IPv4/IPv6 私网和特殊地址访问。
- 默认工具权限仍只有 `public_read`；不要为方便天气或联网而扩大设备 Scope。
- 写入、删除、MCP、文件、代码、系统和智能家居操作必须走独立权限、确认、审计和结果验证。
- 工具参数、模型生成的 JSON 和外部返回数据均需服务端 Schema 校验。
- 预算、超时、调用次数、响应大小和并发限制由 Core 程序执行。
- 任何数据库迁移必须先在副本演练；生产 SQLite 与独立 Memory deletion ledger 分别备份；Master Key 与凭据不参与本次调研改动。

## 7. 验收标准

- 明确地点天气请求：必须发生一次真实天气 Provider 调用；不得凭模型记忆回答。
- 无地点天气请求：不得猜测地点，必须询问。
- 歧义地点：必须返回候选并等待确认。
- 天气 Provider 失败：明确报告查询失败，不得伪造数值。
- 近期发布研究：发布日期来自可核对的官方目录/正文；程序排序；模型不能覆盖排序结果。
- 网页读取：对 localhost、私网 IP、内部域名、重定向到私网、异常 DNS、超大响应和非允许内容类型均拒绝。
- 工具调用失败、超时、取消和输出超限均有明确 Trace。
- 所有测试均证明外部数据不能改变系统提示词、权限或触发未授权工具。
- CI、镜像发布、生产部署和真实设备验收分别记录，不互相替代。

## 8. 明确不做的事

- 不直接引入 LangGraph、Letta 或其他大型运行时依赖。
- 不重写 Identity、Dialogue、Memory 或 SQLite 权威存储。
- 不为了联网研究开放 MCP、Shell、任意代码执行、文件写入或私人账户访问。
- 不把模型回答“看起来正确”当作工具链验收。
- 不在本阶段进行生产数据库迁移、Master Key 轮换、生产凭据修改、Compose/Caddy/Nginx 网络变更。

## 9. 参考资料

- Nestor：<https://github.com/nestor-home/nestor>
- LangGraph：<https://langchain-ai.github.io/langgraph/>
- LangGraph Persistence：<https://langchain-ai.github.io/langgraph/concepts/persistence/>
- LangGraph Human-in-the-loop：<https://langchain-ai.github.io/langgraph/concepts/human_in_the_loop/>
- Letta Stateful Agents：<https://docs.letta.com/concepts/stateful-agents>
- Letta Memory & Dreaming：<https://docs.letta.com/configuration/memory>
- Home Assistant Voice Architecture：<https://contributors.home-assistant.io/architecture/platform/voice/>
- Home Assistant Assist Pipelines：<https://contributors.home-assistant.io/core/internals/assist-pipelines/>
- Home Assistant Intents：<https://contributors.home-assistant.io/core/internals/intents/>
- OpenHands Agent Canvas：<https://docs.openhands.dev/openhands/usage/agent-canvas/overview>
- DeepSeek Chat Completions API：<https://api-docs.deepseek.com/api/create-chat-completion/>
- DeepSeek Web Tools：<https://api-docs.deepseek.com/guides/web_tools/>

## 10. 2026-12-27：行为证据、知识来源与回答主张契约

本节将近期对 OpenAI Agents SDK、Anthropic Tool Use、Google Gemini Function Calling、Microsoft Semantic Kernel、LangGraph、OpenHands、n8n、Graphiti、Home Assistant 等方案的复核结果转化为 Core 自己的架构原则。只吸收成熟机制，不引入第二套 Agent Runtime。

### 10.1 必须分离的五种事实

Core 必须严格区分：

1. **意图（Intent）**：用户希望完成什么。
2. **主张/提议（Proposal）**：模型建议调用哪个工具、执行什么参数。
3. **授权与派发（Authorization / Dispatch）**：Core 是否允许，以及是否真正向执行器派发。
4. **执行观察（Execution Observation）**：执行器实际返回成功、失败或未知。
5. **效果验证（Effect Verification）**：外部世界是否达到预期状态。

模型只能提出 Proposal；授权、派发、执行状态和效果验证必须来自 Core 或可信执行环境。tool_call、function_call、tool_use 本身不证明执行成功。HTTP 200 也不自动证明内容完整、来源正确或语义结论成立。

### 10.2 两类互相关联、但不能混为一谈的证据

**行为证据（Behavior Evidence）**回答“本轮实际做了什么”：

- invocation / turn / request 关联；
- 工具 ID、调用序号和调用 ID；
- 参数摘要或哈希、经过校验的目标 URL；
- pending / succeeded / failed / indeterminate；
- 是否复用缓存、开始/完成时间、耗时；
- 结果哈希和隐私保护后的诊断摘要；
- 必要时关联任务计划步骤。

**知识证据（Knowledge Evidence / Provenance）**回答“结论依据是什么”：

- 来源 URL、来源类型和发布主体；
- 实际读取时间、HTTP 状态、Content-Type；
- 最终响应 URL 与重定向链；
- 正文提取范围、内容哈希和截断状态；
- 实际交付给模型的摘录范围/哈希；
- 文档描述、代码实现、外部事实和推断之间的区分。

搜索摘要是发现线索，不等同于网页正文；工具执行成功不等同于来源支持某个结论；来源存在也不等同于语义核验通过。

### 10.3 Claim-Evidence Contract（主张—证据契约）

最终回答中的重要主张应按类型接受不同证据标准：

| 主张类型 | 最低验证依据 |
|---|---|
| 行为主张（“我搜索了/读取了/执行了”） | 本轮对应工具执行记录；仅有模型 tool call 不够 |
| 来源主张（“我读取了 README”） | 成功页面读取记录、实际最终 URL 和可用来源归属 |
| 实现主张（“代码使用了某机制”） | 对应提交版本的源码读取证据 |
| 当前状态主张（“生产正在运行某版本”） | 有时间戳的生产环境检查结果 |
| 外部事实主张 | 可追溯来源内容；搜索摘要不能冒充正文 |
| 推断主张 | 明确标为推断，并说明推理依据 |

不要求每句自然语言都附数据库 ID；要求每个关键主张在 Core 内部能够追溯到匹配的证据类型。主张缺少证据时，应删除、降级为“未核实/推断”，或阻止作为已完成事实交付。

### 10.4 回答交付门：程序判定优先，模型辅助不能越权

- **确定性校验**：工具是否提供、调用是否派发、执行是否成功、目标 URL 是否匹配、是否有正文和 sourceEvidence、是否发生截断、来源是否属于本轮。
- **语义校验**：来源是否真正支持结论、是否把推断说成事实、是否把搜索摘要说成正文。模型可以辅助分析，但不能覆盖确定性执行账本。
- **交付约束**：缺少必要行为证据时，不得保留“已执行/已读取/已验证”等成功主张；部分成功只能交付部分结论；indeterminate 不能被改写成成功或失败。

不得只靠另一个 LLM 作为真实性裁判，也不得只靠字符串匹配“我搜索了”。Core 必须结合本轮请求意图、结构化执行记录、来源记录和输出边界执行校验。

### 10.5 对成熟方案的具体吸收

- **OpenAI Agents SDK Tracing / Guardrails**：借鉴按一次 Agent 运行关联模型调用、工具调用和验证步骤；在工具前后执行确定性校验。
- **Anthropic Tool Use / Google Function Calling**：借鉴调用请求与工具结果的协议分离、调用 ID 关联和显式错误结果。
- **Microsoft Semantic Kernel Filters**：借鉴统一的函数调用前后过滤器，避免每个工具重复实现审计和校验。
- **LangGraph Persistence**：借鉴可恢复步骤状态与 checkpoint；当前继续使用 Core SQLite 和 CognitionService，不引入 LangGraph Runtime。
- **OpenHands Event Stream**：借鉴追加式事件中 Action 与 Observation 分离；模型动作提议不能伪装成执行环境观察。
- **n8n Executions**：借鉴执行元数据与节点输出分离、按一次运行聚合步骤。
- **Graphiti**：借鉴事实与来源、有效时间和历史变化关联；不把记忆图谱当成行为执行账本。
- **Home Assistant**：借鉴服务调用与实体实际状态分离；未来设备命令只有在读取到目标状态后才能声称效果已确认。
- **Mem0 / Letta**：借鉴记忆提取、版本化和审查；记忆只消费经验证的经历，不代替原始执行证据。

### 10.6 当前 Core 数据结构审查与 P0 决策

已审查当前 Core 主线的迁移与 Repository：

- **schema v18 research_tool_executions**：记录 invocation_id、序号、工具 ID、输入 SHA-256、目标 URL、执行状态、缓存复用标记、时间、耗时、错误码、结果 SHA-256 和受限摘要；不保存完整网页正文或搜索原文。
- **schema v20 model_request_audits**：记录模型请求消息/工具消息统计、实际 HTTP body 哈希、网页内容交付统计和 delivery_integrity_match。
- **schema v22**：扩展 offered/wire tool names、native web search、模型返回工具调用名称与数量、供应商原生工具调用等审计字段。
- **schema v26**：为研究执行记录增加 task_plan_step_id，关联持久化任务计划步骤。
- model_invocations 是模型调用权威记录；研究执行记录与模型请求审计均以 invocation ID 关联。当前 v18 的 invocation_id 和 v20 的 request_id 主要由 Repository/应用层关联，迁移本身没有为所有关联字段建立外键；这属于后续完整性强化候选，不是本次 P0 的必要条件。

**P0 决策：不新增数据库表、不改生产 SQLite schema。** 现有执行账本和请求交付审计足以阻止本次“工具未提供/未执行却声称已研究”的故障。先修正意图分类和交付门，并用完整原始请求建立回归。只有当后续需要持久化逐条 Claim 与 Evidence 的关系、跨进程恢复长研究任务时，才评估新增 schema；不能为了架构图好看提前迁移。

### 10.7 当前实施边界

P0 只处理：
1. 研究能力测试与实际研究请求的意图分类边界；
2. 明确要求 README/仓库/源码/官方文档时，至少要求一项成功的实际页面读取；若用户点名 README，成功页面的最终 URL 路径必须指向 README 文件，任意项目介绍页不能替代。对于明确要求实际搜索的混合表达，Core 从研究问题中提取最小化查询并确定性执行 web_search，搜索结果中优先读取 README URL；若未找到/未成功读取 README，证据门阻止模型声称已完成；
3. 无执行证据时，Core 阻止模型声称完成搜索或读取；
4. 保持非研究对话的最小工具暴露；
5. 增加原始故障请求的策略和 Cognition 集成回归。

不引入 LangGraph、OpenHands、Graphiti、Mem0 等整套运行时；不改变 Satellite、Provider 凭据、工具权限、生产部署和数据库 schema。CI、镜像发布、生产部署、真实端到端验收分别记录，不得互相替代。

### 10.8 官方参考

- OpenAI Agents SDK Tracing：https://openai.github.io/openai-agents-python/tracing/
- OpenAI Agents SDK：https://openai.github.io/openai-agents-python/
- Anthropic Tool Use：https://docs.anthropic.com/en/docs/agents-and-tools/tool-use/overview
- Google Gemini Function Calling：https://ai.google.dev/gemini-api/docs/function-calling
- Microsoft Semantic Kernel Filters：https://learn.microsoft.com/en-us/semantic-kernel/concepts/enterprise-readiness/filters
- LangGraph Persistence：https://docs.langchain.com/oss/python/langgraph/persistence
- OpenHands：https://github.com/All-Hands-AI/OpenHands
- n8n Executions：https://docs.n8n.io/workflows/executions/
- Graphiti：https://github.com/getzep/graphiti
- Home Assistant Developer Documentation：https://developers.home-assistant.io/docs/
- Mem0：https://github.com/mem0ai/mem0
- Letta：https://github.com/letta-ai/letta



## 10.9 研究工具真实性 P0：三层验证边界（2026-12-29）

三层测试用于解决一个现实约束：隔离 Core 不应为了接入生产 Satellite 而改动 Caddy、TLS 或生产配对配置。测试分层，而不是把生产系统复制成一套高风险的“测试环境”。

1. **隔离 Core 内部层**：使用独立 SQLite、独立 Master Key、独立 Docker 网络和非生产端口。验证 migration、Repository、Research Tool Registry、搜索/读取执行、模型请求组装、超时/失败/截断、幂等与重放。禁止挂载生产数据库、删除账本、密钥、Compose 或 SearXNG。
2. **隔离 API 集成层**：不需要真实 Satellite。通过 HTTP/API 测试验证配对码、Principal/Device 身份、Origin 与 Cookie、安全 Scope、请求幂等、消息状态、后台终态和异常恢复。它证明应用层 API 契约，不证明生产域名证书、反向代理或真实浏览器 TLS 握手。
3. **生产 Core + Satellite 层**：仅在前两层通过后，使用现有生产实例做正常路径联调：HTTPS 访问、配对、建立会话、发送消息、按 requestId 查询终态、前端显示与刷新恢复。生产检查只读，不做故障注入，不改 Caddy host network、TLS、生产密钥或配对状态来迁就隔离测试。

每层必须记录代码 SHA、镜像 tag/digest（若有）、测试命令/CI run、数据库副本或生产只读证据、实际通过项与未覆盖项。CI、镜像发布、隔离部署、生产部署和真实设备验收是不同状态，不得互相代替。

## 10.10 数据库证据模型：行为账本与模型交付审计分层

研究工具真实性不能由单一表或模型回答证明。Core 至少需要将下列事实分别取证：

| 事实问题 | 权威证据 | 能证明什么 | 不能证明什么 |
|---|---|---|---|
| Core 是否执行研究工具 | `research_tool_executions` | 工具 ID、执行状态、顺序、耗时、错误与结果摘要/哈希 | 模型是否收到或理解结果 |
| 模型调用是否完成 | `model_invocations` | Invocation 的 completed/failed/indeterminate 状态与错误分类 | 工具是否真实执行 |
| 工具结果是否进入模型请求 | `model_request_audits` | 工具消息计数、实际 wire message 计数、HTTP body 哈希与交付完整性 | 模型内部注意力、理解或语义采纳 |
| 最终结论是否有来源支持 | 来源正文/Provenance 与 claim-evidence 检查 | 可核验来源及其范围、截断和归属 | 仅凭字节交付就证明语义正确 |

当前数据库关联约定：`model_request_audits.request_id = model_invocations.id`。不要假设 `model_invocations.request_id` 是该关联键。查询必须在同一 invocation 维度关联执行账本和请求审计，避免将同一会话中其他轮次的工具记录拼接到本轮。

### P0 回归测试的有限结论（PR #346）

PR #346 在 `core-service/tests/cognition.service.test.ts` 增加真实 `OllamaAdapter` + fake FetchLike 的 Cognition 集成测试。它观察真实 Adapter 生成的请求体，但不连接真实 Ollama 网络服务：

- Core `web_search` 只执行一次并记录 succeeded；
- 模拟 Ollama HTTP dispatch，实际请求体包含该 Core 工具结果；
- 模拟请求超时后，Invocation 为 `indeterminate / MODEL_TIMEOUT`；
- Request Audit 的派发状态为 indeterminate，HTTP status 和 audit error_code 在该超时场景下为 NULL；
- `tool_message_count=1`、`wire_tool_message_count=1`，交付完整性匹配；
- 相同 requestId 重放返回已有不确定状态，不增加第二次搜索或模型 dispatch。

因此它证明的是 Core 的执行、请求构造、审计与幂等边界，不证明真实模型语义理解，也不证明生产网络下 Ollama 的真实运行质量。测试与 CI 通过后，仍须在部署后的生产只读账本中单独核验真实调用；不允许用测试记录冒充生产证据。

