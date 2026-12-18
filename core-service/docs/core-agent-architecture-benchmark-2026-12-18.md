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
