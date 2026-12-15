# 桂芬儿 Core 1.0 Model 模型适配设计

> 状态：阶段 3 实现中；Provider-neutral 契约、DeepSeek Adapter、ModelService 与启动装配已实现；真实模型请求尚未执行；已准备宿主机 TTY 二次确认的最小验收命令
> 分支：`feature/core-1.0`
> 首个 Provider：DeepSeek Chat Completions
> 目标：建立供应商无关的模型调用契约，并以 DeepSeek 作为首个可替换适配器。
> 本文不授权真实 API 调用、写入 API Key、开放聊天 HTTP 路由、接入 Satellite 或启用工具执行。

## 1. 设计目标

Model 是 Core 的外部推理能力端口，不是人格、记忆或对话状态的所有者。

- Core 领域逻辑只依赖供应商无关的模型接口。
- Provider Adapter 负责供应商协议、HTTP、SSE、错误映射和 usage 解析。
- API Key 只在 Core 服务端环境中读取，绝不进入浏览器、日志、数据库或模型上下文。
- 每次请求都有明确的超时、输出上限、取消信号和用量记录。
- 不因供应商异常自动切换模型、无限重试或扩大预算。
- Model 不保存会话历史；每次请求的完整必要上下文由未来 Dialogue / Context Manager 提供。
- 不把供应商返回的 reasoning 内容当作用户可见回答，也不向 Satellite 暴露内部推理字段。

## 2. 第一版范围

### 2.1 本阶段实现

1. [x] Provider-neutral 的消息、请求、响应、流式事件、错误和 Usage 类型。
2. [x] `ModelProvider` 接口及基础 Provider 边界。
3. [x] DeepSeek Chat Completions HTTP Adapter（非流式与 SSE 流式第一版已实现）。
4. [x] 非流式 JSON 与 SSE 流式响应解析。
5. [x] 非流式与 SSE 请求的 AbortSignal 取消、请求超时和响应体大小保护。
6. [x] 非流式 HTTP/网络/响应错误到 Core 标准错误的映射。
7. [x] 非流式与 SSE 最终 usage Token 归一化，包括缓存命中/未命中字段。
8. [x] Mock fetch 自动化测试；不需要真实 API Key，不访问真实供应商。
9. [x] 启动环境配置校验和服务端密钥注入；缺少 Key 时服务仍可启动，调用时返回 configuration_error。
10. [x] ModelService 统一调用编排；Provider 与业务调用方解耦，服务端统一管理 Token 上限、超时、thinking 和温度策略。

### 2.2 暂不实现

- Dialogue、Memory、Cognition 和 Context Manager 的业务流程。
- 对话 HTTP API、用户认证、设备配对和 Satellite 接入。
- 工具调用执行、联网搜索、网页抓取和自动行动。
- 自动模型降级、自动重试和并行竞速。
- 供应商服务端会话状态作为本地历史替代品。
- 在 CI 中使用真实 API Key 或产生真实费用。

## 3. 供应商无关契约

### 3.1 消息

第一版文本消息角色：

- `system`
- `user`
- `assistant`

消息内容为纯文本。工具消息、多模态输入和结构化工具调用留待相应阶段，不为暂未实现的能力提前引入复杂类型。

消息顺序由调用方负责；Adapter 必须按输入顺序序列化，不得自行重排、插入人格或读取数据库。

### 3.2 请求

`ModelRequest` 至少包含：

- `requestId`：Core 生成的不透明请求标识。
- `model`：逻辑模型配置名；Provider Adapter 映射到供应商模型 ID。
- `messages`：有序消息数组。
- `maxOutputTokens`：本次输出上限，必须显式受限。
- `temperature`：可选采样参数。
- `thinking`：明确的思考模式策略，不允许依赖供应商默认值。
- `stream`：是否使用流式输出。
- `timeoutMs`：本次请求最大时长。
- `signal`：调用方取消信号。

调用方不得传入任意 URL、Authorization Header 或 Provider 私有请求体，避免越过配置和安全边界。

### 3.3 响应与流式事件

非流式响应至少返回：

- Provider、实际模型 ID、供应商响应 ID（若提供）。
- 最终用户可见文本。
- finish reason。
- 归一化后的 usage。
- 请求耗时和请求关联 ID。

流式接口以异步事件流表达：

- `text_delta`：新增用户可见文本。
- `completed`：最终结束原因与完整 usage。
- `failed`：标准化错误。

不得向普通对话事件流输出 `reasoning_content`。流式传输中途失败时，必须明确结束为失败/中断，不得伪装成完整回答。调用方取消时应尽快中止底层 HTTP 请求并释放响应流。

## 4. DeepSeek Adapter

### 4.1 API 形态

第一版使用 DeepSeek Chat Completions：

- 默认 API Base URL：`https://api.deepseek.com`。
- 路径：`/chat/completions`。
- 认证：服务端 Bearer API Key。
- 请求与响应格式由 DeepSeek Adapter 单独维护。
- 模型 ID 从配置读取；初始默认值可使用官方当前文档列出的 `deepseek-flash`，但不得在领域层硬编码。

Base URL 仅允许来自服务端受信任配置，不接受用户请求动态覆盖，避免 SSRF。

### 4.2 思考模式与 Token 控制

DeepSeek 当前 API 在未指定思考参数时可能默认启用 thinking。普通聊天默认应显式设置为非思考模式；只有调用策略明确要求时才开启。

- `thinking` 必须显式序列化，不依赖供应商默认值。
- `max_tokens` 必须显式设置，并受 Core 配置上限约束。
- 不在第一版启用供应商工具调用。
- 不虚构固定费用；价格表和成本计算由后续 Usage Ledger 阶段完成。
- 不为降低成本而删掉当前任务必要上下文或安全规则。

### 4.3 SSE 流式解析

- 处理任意网络分块边界；一个 SSE event 可能跨多个读取块。
- 仅解析合法的 `data:` 行；忽略注释和无关字段。
- 正确识别 `data: [DONE]`。
- 合并文本 delta，读取最后一个 usage chunk。
- 对非法 JSON、缺少结束标记、网络断开和超时返回明确错误。
- 不能假设每个网络 chunk 对应一个完整 JSON 或一个完整字符。
- 设置最大响应体/缓冲上限，防止无界内存增长。

### 4.4 Usage 归一化

内部 Usage 采用可空字段：

- `inputTokens`
- `outputTokens`
- `totalTokens`
- `cacheHitInputTokens`
- `cacheMissInputTokens`
- `reasoningTokens`
- `rawProviderUsage`（仅保留经筛选的结构化字段，不保存整个响应正文）

DeepSeek Chat Completions 的 `prompt_tokens`、`completion_tokens`、`total_tokens`、`prompt_cache_hit_tokens`、`prompt_cache_miss_tokens` 和可选 `completion_tokens_details.reasoning_tokens` 映射到内部字段。

供应商未返回某项数据时记为 `null/unavailable`，不能用 0 代替未知值。流式请求应从最终 usage chunk 读取完整用量；若连接中断且未收到 usage，标记 unavailable。

缓存前缀组织遵守 `docs/core-context-management.md`。缓存只是供应商优化，不是本地会话存储或隐私边界。

## 5. 错误与重试边界

标准错误类别至少包括：

- `configuration_error`：缺少或非法配置。
- `authentication_error`：供应商认证失败。
- `rate_limited`：供应商限流。
- `provider_unavailable`：供应商服务暂不可用。
- `request_rejected`：请求参数或上下文被拒绝。
- `timeout`：请求超时。
- `cancelled`：调用方主动取消。
- `response_invalid`：响应格式不符合契约。
- `unknown`：无法可靠分类的异常。

安全规则：

1. 第一版不自动重试任何模型请求。
2. 不自动切换模型或 Provider。
3. 错误日志不记录 API Key、Authorization Header、完整 Prompt、私人记忆或原始响应正文。
4. 对外错误消息不得包含密钥、内部路径或供应商原始敏感响应。
5. 请求发出后若结果不确定，交由未来 Continuity 记录 unknown；不能把超时等同于“供应商一定没执行”。
6. 任何后续重试策略必须先区分确定未发送、供应商明确拒绝和结果未知三种状态。

## 6. 配置与密钥管理

建议服务端环境配置：

- `DEEPSEEK_API_KEY`：可选的直接环境变量注入方式。
- `DEEPSEEK_API_KEY_FILE`：推荐的绝对路径只读秘密文件注入方式；文件必须为普通文件且大小 1–4096 字节。两种 Key 来源同时设置会拒绝启动。
- `DEEPSEEK_BASE_URL`：可选，默认官方 API Base URL；仅管理员部署配置可改。
- `DEEPSEEK_MODEL`：可选，默认模型 ID。
- `MODEL_DEFAULT_TIMEOUT_MS`：请求超时。
- `MODEL_DEFAULT_MAX_OUTPUT_TOKENS`：输出上限。
- `MODEL_DEFAULT_THINKING`：默认关闭。
- `MODEL_DEFAULT_TEMPERATURE`：可选采样参数。

配置必须在启动时校验。缺少 API Key 时，Core 仍可启动并提供健康检查，但模型调用应返回清晰的 configuration_error；不得在启动时为了验证密钥而产生真实 API 请求。

API Key 不得写入 SQLite、人格文档、Context Package、Docker 镜像层、GitHub Actions 日志或前端构建变量。部署时优先通过 Unraid/Docker 只读挂载文件并设置 `DEEPSEEK_API_KEY_FILE` 注入；也支持服务端环境变量。不要在 Compose YAML 中硬编码真实值。

## 7. 用户隔离与供应商字段

- Core 自己负责用户/会话隔离；不能依赖 Provider 缓存隔离。
- 不把用户邮箱、姓名、设备名或其他个人信息传给供应商作为标识。
- 若未来使用供应商 `user_id` 等隔离字段，只允许使用服务端生成的非个人、不可逆伪名标识，并经独立隐私审查。
- 当前没有多用户认证，不提前假设已有可信 userId。

## 8. 依赖与模块边界

- Model 契约不得导入 Fastify、SQLite、Vue、Nestor SDK 或浏览器 API。
- DeepSeek Adapter 只实现 Model 契约，不读取 Identity/Dialogue/Memory 数据库。
- Context Manager 负责组织消息；Model 不自行拼接人格、历史或记忆。
- Cognition（未来）决定是否调用、调用目的和预算；Model 只执行一次明确请求。
- Continuity（未来）负责关联请求生命周期；Model 提供响应 ID、耗时、取消和结果状态。
- Provider 配置与密钥由启动组合根装配，不能在模块 import 时读取环境变量或创建网络连接。

## 9. 自动化测试与验收

使用注入式 `fetch` 或等价 HTTP 传输端口进行测试，不需要真实 API Key：

- [ ] Provider-neutral 请求/响应类型不包含 DeepSeek 私有字段。
- [ ] DeepSeek 请求 URL、Bearer Header、模型 ID、messages 顺序和显式 thinking 参数正确。
- [ ] API Key 不出现在日志、异常消息和序列化结果中。
- [ ] 非流式文本、finish reason 和 usage 映射正确。
- [ ] 缓存命中/未命中 Token 正确归一化；字段缺失标记 unavailable。
- [ ] SSE 事件跨任意 chunk 边界仍可正确解析。
- [ ] `[DONE]`、最终 usage chunk、空 delta 和多段 delta 正确处理。
- [ ] 网络中断、非法 JSON、HTTP 错误、超时和主动取消均返回标准错误。
- [ ] 不自动重试、不自动切换模型。
- [ ] reasoning 内容不进入用户可见文本。
- [ ] 响应大小受限，失败时释放响应流。
- [ ] 无 API Key 时健康检查可用，模型调用明确失败。
- [x] CI 不访问真实 DeepSeek API，不产生真实 Token 费用。
- [x] ModelService 不允许调用方覆盖服务端 Token 预算、模型选择或供应商连接配置。

## 10. 实施顺序

1. 只新增 Provider-neutral Model 类型和接口，先写契约测试。
2. 实现 DeepSeek 非流式 Adapter 与错误/usage 映射。
3. 实现 SSE 解析、取消和超时。
4. 接入启动配置与密钥校验，但不开放聊天路由。
5. 完成架构测试、依赖审计、Docker 构建和 CI。
6. 实现 ModelService，将服务端预算、默认参数、取消和错误策略统一封装；不向业务层暴露供应商实现。
7. [x] 增加仅限宿主机 TTY 的 `model probe` 命令：固定短文本、64 输出 Token、关闭 thinking、无自动重试；执行需显式参数和二次确认。CI 只用 mock，不调用真实 API。
8. 由用户在 Unraid 配置服务端 API Key 后，单独确认是否进行一次真实最小请求；未经确认不发起真实 API 调用。
9. Model 阶段验收后，再进入 Dialogue，把用户、会话、消息和轮次持久化接入 Model。

**阶段结论（2026-12-15）：Provider-neutral 契约、DeepSeek 非流式与 SSE 流式 Adapter、标准错误映射、Token usage 归一化、启动配置、ModelService 统一调用编排和全 mock 测试已实现；最新提交 CI 78 项测试通过，依赖审计、Docker 构建和容器持久化冒烟测试通过。尚未执行真实供应商请求；已准备受宿主机 TTY 保护的单次最小验收命令，必须由用户显式执行并二次确认。仍没有聊天 HTTP 路由或 Dialogue 接入；完成当前代码不代表 Core 已能独立聊天。**
