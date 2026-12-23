# Core P5 — Task-aware Model Routing & Continuous Evaluation

> 状态：P5.1 首版已合并并发布；P5.2 目录首版已由 PR #268 合并（commit `b011f5461c69c3752cb79418a4daed8fb7ce72b1`），CI 566 项测试通过、0 依赖漏洞，镜像 digest `sha256:653c8ce8f8ed901af4a6695ea6e88039f01ac9b38c9bed5a6f2c7eec7995c837`。P5.3 评测运行器/人工评分首版已由 PR #271 合并并发布；P5.4 人工评测质量反馈与安全回退策略首版由 PR #273 提交。100 条真实模型基线尚未运行，任何质量结论都必须等待真实运行和人工评分。生产部署与付费评测需分别授权。

## 1. 目标

按任务类型、复杂度、供应商能力、价格可核验性与预算选择模型；让每次选择可解释、可审计、可回归。模型只提供推理能力，Core 程序拥有路由、预算和权限决定权。

## 2. 成熟项目研究与采用结论

### LiteLLM

官方 Router 文档将模型组解析、部署过滤、策略选择、重试、fallback 和 cooldown 分开，并根据明确错误类型决定是否重试。Core 借鉴：
- 先筛选可用/已核价/能力满足的候选，再选择模型；
- 失败类型必须确定，重试只有一个权威控制器；
- 区分同模型部署重试与跨模型 fallback；
- 记录每次路由决策和实际 provider/model。

不引入 LiteLLM Python Proxy、PostgreSQL/Redis、虚拟 Key 或完整服务运行时。Core 当前已有 Provider Adapter、凭据保险库、预算守卫和 SQLite 审计。

### Promptfoo

Promptfoo 是 MIT 开源的本地优先评测工具，支持多供应商对比、断言、CI 输出与安全测试。Core 借鉴多模型评测和 CI 回归门禁，但保留现有 TypeScript/Node 测试、固定 JSON 数据集和人工评分协议，不增加 Promptfoo 运行时依赖。

### Langfuse

Langfuse 的评测模型将 Dataset、Experiment、Evaluator、Score 与生产 Trace 分层。Core 借鉴概念边界；不引入独立 Langfuse 服务，不把私有对话、身份或记忆发送到外部遥测平台。当前 SQLite 审计仍是权威来源。

参考：
- LiteLLM Router：<https://docs.litellm.ai/docs/router/learn/concepts>
- LiteLLM reliability：<https://docs.litellm.ai/docs/router/learn/reliability>
- Promptfoo：<https://github.com/promptfoo/promptfoo>
- Promptfoo CI/CD：<https://www.promptfoo.dev/docs/integrations/ci-cd/>
- Langfuse evaluation：<https://langfuse.com/docs/evaluation/overview>

## 3. P5.1 当前路由策略

### 任务类型

- `conversation`：普通交流。
- `tool_grounded`：天气等必须依赖本轮工具数据的任务。
- `research`：研究、事实核查、近期信息。
- `planning`：结构化任务规划。
- `complex_reasoning`：多约束分析、比较、架构、排错和推导。
- `reflection`：记忆反思与候选生成。

显式由 Core 调用链传入的任务类型优先；其余使用确定性规则分类。分类结果和策略版本写入审计，不保存用户 Prompt。

### 默认关闭与启用方式

- 自动路由默认关闭，保留当前管理员选定模型。
- 只有管理员通过 LAN 管理 API 显式启用，并提交确认字符串，才会启用自动路由。
- Core Admin 模型页提供“任务型模型路由”卡片，可查看开关状态和最近决策；启用/关闭均有显式确认。\n- GET `/admin/api/model/routing` 查看状态与支持范围。
- PUT `/admin/api/model/routing`，请求体 `{"enabled":true,"confirmation":"ENABLE AUTOMATIC MODEL ROUTING"}` 启用；关闭只需 `{"enabled":false}`。
- GET `/admin/api/model/routing/decisions` 查看最近 50 次决策。

### 当前候选范围

P5.1 仅在价格已经核验的 DeepSeek Flash/Pro 之间自动路由；官方文档同时确认两者均支持 Tool Calls：
- low/medium：`deepseek-flash`；
- high：`deepseek-v4-pro`，自动启用 reasoning，并把普通请求输出预算提升到 2,048 tokens（研究/规划方法本身更高的服务端预算保持不变）。价格在 2026-12-23 按 DeepSeek 官方定价页复核；高峰/非高峰与缓存命中/未命中采用上下界估算，未核验的供应商价格不进入路由。

明确的能力边界：
- DeepSeek 官方模型文档确认 Flash 与 Pro 均支持 Tool Calls，因此普通 Core 函数工具请求可在二者之间路由。
- 若请求使用供应商原生 Web Search，保持管理员选定模型，因为 Core 原生搜索能力与当前模型绑定。
- OpenAI/Gemini 等其他供应商保持管理员选定模型；未核验价格不能参与自动成本优化。
- 不自动跨供应商 fallback，不自动重发 timeout/indeterminate 请求。
- 已有 ModelBudgetGuard 仍在 Provider dispatch 前执行；硬预算打开且费用/Token 不完整时 fail-closed。
- 路由是 request-scoped，不通过修改共享 activeModelId 切换每个请求，避免并发请求串模型。

## 4. 审计与数据

Migration v28/v29 新增：
- 自动路由设置与设置变更审计；
- 每个 request 的模型路由决策记录（attempt、task type、complexity、provider、requested/selected model、policy version、reason、reasoning mode、output-token budget）。
- Migration v29 新增每个路由决策对应的预算门控结果：`not_enforced`、`allowed` 或 `blocked`；拒绝原因只保存标准化诊断码，不保存用户内容。

不记录 Prompt、消息正文、私人记忆、密钥或工具参数。实际 provider request 仍由现有 ModelRequestAuditRepository 记录；路由意图与实际请求审计可以交叉核对。

## 5. 评测策略

- CI：纯确定性分类/路由测试、设置默认关闭、Provider pinning、native-search pinning、并发 request-scoped 模型选择、预算门控审计、评测记录 schema 与 100-case 数据集完整性检查；不使用真实 API Key，不产生费用。
- P0 100-case 基线：仍是 baseline dataset only。没有实际运行 100 题、人工评分前，不得宣称桂芬儿模型质量提升或 P5 全面验收。
- 真实模型对比：必须单独授权、限定 Provider/模型/题量/Token 与费用预算；保存 Core SHA、数据集 SHA、prompt/policy 版本、每题输出、工具 Trace、四维人工评分、hard-fail、成本和延迟。
- 报告必须按六类分别呈现分数与样本数，单列 hard-fail；不能只给总分，也不能将 Mock 测试冒充模型能力测试。

## 6. P5.2 已实现的目录基础

- 新增版本化模型能力/价格目录，模型条目包含 Provider/Model、上下文/输出限制、能力标记、来源 URL、核验时间和证据有效期。
- DeepSeek Flash/Pro 元数据与 CNY 价格按官方页面核验；七天后自动失去路由候选资格，必须复核后才能重新进入候选集。
- 候选筛选采用 fail-closed：必须同时具备当前有效的能力证据和价格证据，并满足能力、上下文与最坏输入/输出成本限制。
- OpenAI/Gemini 当前保留管理员手动选择，但模型能力、上下文与价格标记为未知，不进入自动路由；不猜测价格或跨供应商自动切换。
- 价格估算与目录共用同一份价格记录，避免路由与费用中心维护两套单价。
- 不新增数据库迁移或外部依赖；目录是随代码发布的审查快照，用户模型选择和调用审计仍由 Core SQLite 管理。

详细设计见 [P5.2 已核验模型目录](core-p5-2-verified-model-catalog.md)。

## 7. 后续 P5 切片

## 7. P5.3 评测运行器与人工复核

P5.3 首版提供可复现的运行计划、回执收集、人工评分、结果汇总和同数据集版本对比。详细说明见 [P5.3 评测运行器](core-p5-3-evaluation-runner.md)。

- 执行器由调用方注入；runner 本身不读取 Provider Key，也不直接发起模型请求。CI 使用确定性 fake executor，不调用真实 Provider。
- 默认并发 1，最大并发 4；每题失败单独记录，不自动重试；Memory 多轮题按固定 setup_turns 执行。
- 评测计划固定 Core SHA、数据集版本/SHA、模型/设置、路由和 Prompt Policy 版本；响应只保存私有 artifact/trace 引用与 usage/cost/latency，不把答案正文写入 run record。
- 人工复核要求 100 题完整、四维 0–4 整数评分、hard-fail 标记；按类别计算分数，Overall 为六类等权平均。
- 版本比较要求 benchmark ID/version/SHA 完全一致，输出类别/总分、hard-fail、成本和延迟差值；当前不设自动回归阈值。
- 真实 Provider 执行必须使用隔离 Core 测试环境；不得把生产数据库、真实用户记忆或生产对话作为评测主体。

## 8. 后续 P5 切片

- P5.4：只有在有真实运行数据后，才评估模型级质量反馈、置信度和安全 fallback；不得凭主观猜测建立自动升级/降级规则。

## 9. 验收边界

P5.1–P5.4 的代码、离线评测和策略首版交付，不代表自动路由或自动 fallback 已在生产启用，不代表真实模型基准已完成，也不代表模型质量已被证明提升。P5.4 目前仅提供离线、人工审批前的质量建议；生产部署、自动路由启用和真实模型评测均由用户分别授权。
