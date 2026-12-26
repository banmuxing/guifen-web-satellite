# Core 模型上下文预算策略

状态：首版实现，待 CI 与 PR 验收。本文定义 Core 的应用层输入预算，不把模型厂商标称的最大上下文当成每次请求都应使用的额度。

## 目标与原则

- Provider 与任务类型分别设预算；不把本地 Ollama 的硬件限制套用到云端模型。
- 预算由 Core 服务端控制，终端和用户消息不能自行扩大。
- 先丢弃较旧的可选历史/连续性上下文；保留安全策略、身份、当前用户请求、工具调用协议与工具证据。
- 必需上下文仍超限时，在模型网络请求前 fail-closed，并记录可审计的预检拒绝。
- Token 数是保守估算值，不伪装成模型 tokenizer 的精确计数；应用层上限低于推理服务窗口，留出模板与协议开销。

## Ollama（Windows LAN）

Windows Ollama 桌面应用的 Settings → Context Length 必须与 Core 的 OLLAMA_CONTEXT_WINDOW_TOKENS 保持一致。当前用户已通过 ollama ps 确认 qwen3.5:9b-q4_K_M 实际运行上下文为 16384。

建议生产配置：

| 配置 | 值 | 作用 |
|---|---:|---|
| OLLAMA_CONTEXT_WINDOW_TOKENS | 16384 | Ollama 服务端实际 context window；必须与桌面设置一致 |
| OLLAMA_CONTEXT_SAFETY_MARGIN_TOKENS | 384 | 保留模板、协议与估算误差余量 |
| OLLAMA_MAX_INPUT_TOKENS | 12288 | Core 应用层输入上限 |
| Core Ollama 最大输出 | 512 | 所有本地任务统一上限，避免输出挤占输入窗口 |

有效输入上限 = min(OLLAMA_MAX_INPUT_TOKENS, contextWindow - maxOutputTokens - safetyMargin)。

在 16K / 512 / 384 的组合下，Core 输入上限为 12,288 Token。若 Ollama 服务端窗口被调低，Core 会自动按较小窗口收紧输入预算；若窗口配置错误，启动配置校验会拒绝安全余量大于或等于窗口的设置。

默认值仍是 4K，保持旧部署兼容。生产 Compose 必须显式添加上述三个环境变量；不要只改 Core 环境值而不确认 Windows Ollama 服务端设置。

## DeepSeek 云端

DeepSeek 的模型目录标注 1M 上下文，不意味着 Core 每轮都应使用 1M。Core 首版应用层输入上限：普通聊天采用 20,480 Token，而不是最初拟定的 8K：现有 Dialogue 契约允许单条用户消息达到 16,000 个字符，中文内容接近一字符一个 Token，8K 会让合法长消息在模型调用前失败。20K 为这类消息保留必要的系统上下文空间；日常短消息不会自动填满预算。

| 任务 | 输入上限 | 输出预留 |
|---|---:|---:|
| 普通聊天 / 流式聊天 | 20,480 | 使用服务端普通输出预算 |
| 研究与多来源证据综合 | 32,768 | 8,192 |

DeepSeek 继续使用既有人民币日/月费用估算、告警和可选硬拦截。上下文 Token 预算与人民币费用预算是两道独立保护：前者限制单次请求规模，后者控制累计成本。价格未知、usage 未知或费用账本异常时，沿用现有 fail-closed 规则，不以提高上下文额度绕过费用保护。

## 保留与裁剪顺序

1. 必须保留安全规则、身份、当前用户消息。
2. 必须保留工具调用协议与工具返回证据；不得为了通过预算静默丢弃已执行工具的证据。
3. 从较新的可选上下文向更旧历史逐组尝试保留；超限时移除该组，避免只保留孤立的 user/assistant 半轮。
4. 必需上下文或工具证据本身仍超限时，拒绝发送模型请求，并提供预检错误；不能把工具已执行说成模型已成功分析。

## 运维与验收

- 修改 Ollama 桌面 Context Length 后，用 ollama ps 确认运行实例显示 16384。
- Core Compose 的三个 Ollama 环境变量需要在 Unraid 的 Compose Manager 中配置；不是在 Terminal 中输入 YAML。
- 发布镜像不等于生产部署。部署后必须核对容器环境变量、模型实际运行 context、模型请求审计中的预算与最终交付状态。
- 研究端到端验收必须分别记录来源读取成功、模型请求是否真正 dispatch、模型回答是否完成、Satellite 是否成功交付。任何一项缺失都不能标记整体验收通过。
