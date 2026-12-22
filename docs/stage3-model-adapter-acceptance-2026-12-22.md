# 阶段3：Model 模型适配系统验收记录

日期：2026-12-22  
目标分支：`core/main`  
验收基线：`1cd93fc7931c1e1b95d45673fa541674a7b6f401`

## 1. 阶段结论

**阶段3基础目标已由现有实现满足。** 本次复审没有重复创建 Model 层，也没有为“完成阶段”而引入未经验证的供应商或模型。现有 Core 已有 Provider-neutral 契约、三个云模型 Provider、统一 ModelService、流式/非流式请求、服务端策略、调用审计和自动化验证。

本记录确认的是 Core 1.0 原路线中“Model 模型适配”阶段的基础验收，不代表《Core 模型中心完整建设方案》的所有扩展项目均已完成。模型中心路线仍有独立的后续项，见第 7 节。

## 2. 阶段目标逐项核对

| 原阶段目标 | 当前实现 | 结论 |
|---|---|---|
| 供应商无关统一接口 | `ModelProvider`、`ModelRequest`、`ModelResponse`、`ModelStreamEvent` | 通过 |
| 首个云模型适配 | DeepSeek 原生 Chat Completions Adapter | 通过 |
| 第二个模型适配 | OpenAI-compatible Adapter，已注册 OpenAI 与 Google Gemini | 超额满足 |
| 流式与非流式调用 | `generate()` 与 `stream()`；SSE 分块解码 | 通过 |
| 超时与主动取消 | AbortSignal、请求超时、响应流取消/释放 | 通过 |
| 错误处理 | 认证、限流、供应商不可用、拒绝、超时、取消、无效响应、未知错误分类 | 通过 |
| 密钥边界 | Core 服务端读取；AES-256-GCM 凭据保管库；前端不读取已保存 Key | 通过 |
| 服务端调用策略 | 模型 allowlist、输出 Token 上限、超时、reasoning、温度由 Core 控制 | 通过 |
| 调用审计与用量 | 实际 Provider/Model、状态、Token、耗时、错误和调用审计 | 通过 |
| 不确定请求安全 | 不自动重试、不自动跨 Provider 回退；结果不确定保持 indeterminate | 通过 |
| 自动化与镜像 | Mock 测试、依赖审计、TypeScript 构建、Docker 构建及持久化 smoke | 通过 |

## 3. Provider 与运行时边界

当前已注册 Provider：

- **DeepSeek**：原生适配器，支持非流式、SSE、原生联网搜索及供应商特有响应归一化。
- **OpenAI**：固定官方 HTTPS endpoint 的 OpenAI-compatible 适配器。
- **Google Gemini**：固定官方 HTTPS endpoint 的 OpenAI-compatible 适配器。

Core 业务层只依赖 Provider-neutral ModelService。Provider 的 endpoint 由代码固定，不接受终端或普通模型请求传入任意 URL，避免把模型选择变成 SSRF 入口。

模型目录由服务端 allowlist 管理。管理员模型选择持久化并记录审计；缺少非 DeepSeek Provider 凭据时拒绝切换。已开始的请求固定使用进入调用时捕获的 Provider 实例，后续切换只影响新请求；对应非流式和流式回归测试已存在。

## 4. 安全与可靠性

- Provider Key 使用独立 Core credential master key 通过 AES-256-GCM 加密保存；数据库不保存明文。
- 管理 API 只返回凭据配置状态和时间，不返回 Key、密文、nonce 或认证标签。
- Provider Adapter 不记录 Authorization Header、完整 Prompt、私人记忆或原始供应商响应正文。
- 响应体有大小上限；SSE 解码不假设网络 chunk 与事件边界一致。
- 模型调用没有自动重试或静默跨 Provider fallback，避免不确定请求重复计费。
- Token usage 字段保留 nullable 语义；供应商未返回时不补零。
- 模型预算预检查在供应商网络请求之前执行；无法可靠估算的 Provider/usage 在硬预算开启时 fail-closed。

## 5. 自动化验证证据

当前 Core 测试目录包含以下 Model 专项测试：

- `deepseek.adapter.test.ts`
- `openai-compatible.adapter.test.ts`
- `model.service.test.ts`
- `model.validation.test.ts`
- `model.tool-calls.test.ts`
- `runtime-config.test.ts`
- `model-credential.repository.test.ts`
- `model-runtime-settings.repository.test.ts`
- `model-request-audit.repository.test.ts`
- `model-budget.repository.test.ts`
- `model-budget.guard.test.ts`
- `admin.model-selection.routes.test.ts`
- `admin.model-credential-runtime.test.ts`
- `admin.model-usage.routes.test.ts`
- `admin.model-invocations.routes.test.ts`
- `admin.model-budget.routes.test.ts`
- `admin.model-balance.routes.test.ts`
- `model.probe.test.ts`

最新基线提交 `1cd93fc7931c1e1b95d45673fa541674a7b6f401` 的 GitHub Actions 证据：

- Core Service CI run [50977274313](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50977274313)：成功。依赖审计、构建和测试、Dockerfile/Compose healthcheck parity、Docker 构建、容器启动及持久化卷 smoke test 全部通过。
- Core 镜像发布 run [50977274337](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50977274337)：成功。测试通过后构建并推送 Core 镜像。

CI 使用 Mock，不需要真实 Provider Key，也不产生真实模型调用费用。

## 6. 生产边界

阶段3代码与 CI/镜像发布证据不等于所有 Provider 已在生产真实调用验证。

截至本记录：

- 用户已在生产环境实际使用 DeepSeek，并有成功调用及 usage 审计记录。
- 阶段2生产验收已证明新调用使用 Identity V3 与 Projection V2。
- OpenAI/Gemini 的模型切换与 Adapter 行为有隔离测试覆盖；没有把 Mock 测试描述为生产真实请求。
- 本阶段不录入新的生产 API Key，不配置 credential master key，不查询真实余额，不切换生产模型，不执行生产数据库迁移或容器更新。
- 生产中若要使用 OpenAI/Gemini，仍须由管理员在 Core 管理中心配置对应 Key，并由用户明确决定是否发起真实调用。

## 7. 模型中心扩展路线仍未完成的项目

以下属于更完整的 Model Center 产品路线，不是原始阶段3基础适配目标的阻塞项；不能因本阶段基础验收通过而标记完成：

1. Anthropic 原生 Messages Adapter 与连接测试。
2. OpenAI/Gemini 官方价格与币种核验、版本化价格目录。
3. 历史余额快照持久化。
4. 按任务类型的独立模型路由、主备配置和可解释回滚。
5. 模型中心完整隔离浏览器/API/持久化/安全验收。
6. 多币种预算、余额阈值与费用异常通知。
7. Search/Fetch、文件解析、OCR、ASR/TTS 等非模型 Token 成本账本。

上述项目应按官方 API、真实价格和可复现测试逐项推进；未核验的模型能力或价格不得进入可用目录或费用统计。

## 8. 最终验收状态

`STAGE 3 MODEL ADAPTER: COMPLETE`  
`PROVIDER-NEUTRAL CONTRACT: PASS`  
`DEEPSEEK + OPENAI + GEMINI ADAPTERS: PASS (MOCK/CI)`  
`STREAMING / NON-STREAMING: PASS`  
`TIMEOUT / CANCELLATION / ERROR NORMALIZATION: PASS`  
`CREDENTIAL SECURITY / SERVER POLICY: PASS`  
`CI / DOCKER BUILD / PERSISTENCE SMOKE: PASS`

生产真实调用范围按第 6 节限定；Model Center 扩展项按第 7 节继续跟踪。
