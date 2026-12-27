# Core 独立联网研究模块

## 当前实现

- `WebSearchProvider` 契约由 SearXNG 适配器实现；搜索端点通过 `CORE_SEARXNG_BASE_URL` 配置。
- `read_public_page` 是独立于模型供应商的网页正文读取工具，只读取实际网页 HTTP 响应，不执行 GitHub API 路由转换。
- `read_github_releases` 是独立的 GitHub Releases 官方 API 工具；网页正文与 API 结构化证据分别执行、分别缓存、分别记录。用户同时要求两者时必须分别调用，不得将 API 输出标记为网页正文。
- 搜索结果只提供标题、URL、摘要和供应商日期字段；摘要是线索，不是正文证据。
- 阅读器只允许 HTTPS 公网网页，手动处理最多 3 次重定向，每一跳重新验证 URL、解析 DNS 并将 TLS 连接固定到已验证的公网 IP。
- 阅读器只接收 HTML、XHTML 和纯文本；响应体最多 1 MB，正文输出截断；不执行 JavaScript，不读取 PDF、图片、下载文件或浏览器会话。
- 所有网页内容标记为 `untrusted_public_data`，不可信内容不能成为系统指令或权限来源。

## 配置

管理员可以在 Core 容器环境中配置固定的 SearXNG 服务地址。当前 Unraid 部署使用 Core 与 SearXNG 共享的 Docker 网络服务名；SearXNG 没有发布宿主机端口：

```text
CORE_SEARXNG_BASE_URL=http://searxng:8080/
```

这是管理员固定配置，不接受模型或用户动态指定。允许 HTTPS 服务，或仅限管理员明确配置的本机/私有网段/单标签 Docker 服务名 HTTP 地址；不允许 URL 凭据、查询参数、路径或重定向。搜索结果中的网页 URL 仍必须是 HTTPS 公网地址。未设置时不启用 SearXNG 搜索工具；DeepSeek 原生联网仍作为原有供应商能力保留。

## 安全边界

- 公网页面读取：DNS 解析结果中只要有一个地址不是允许的公网单播地址，整次请求即拒绝。
- SearXNG 是管理员固定配置的内部服务端点；模型只能提供搜索词，不能控制其主机、端口或路径；请求禁止自动重定向。
- HTTPS socket 使用已验证 IP 建立连接，同时保留原始主机名用于 TLS SNI 和证书验证，避免校验后再次解析造成 DNS rebinding。
- 底层 HTTP 客户端不自动跟随重定向；Core 阅读器最多手动跟随 3 次，每个 Location 都作为新 URL 重新执行完整公网 URL 与 DNS 校验。
- 公网页面读取不允许 HTTP、非标准端口、URL 用户名/密码、localhost、私有/保留 IP 或内部域名；仅管理员固定配置的 SearXNG 服务端点适用前述内部网络例外。
- 不读取请求中的认证信息或 Cookie，不保存页面原文到 SQLite。
- 当前没有数据库迁移，没有 Master Key、生产凭据、Compose、Caddy 或 Nginx 变更。

## 2026-12-19 运行与验收补充

- SearXNG 与 Valkey 已在 Unraid 部署；SearXNG 仅在 Docker 内部网络可访问，未映射公网/宿主机公开端口。Core 容器可访问 http://searxng:8080/ 并取得 HTTP 200。
- 当前 SearXNG 实例自身 limiter 配置为关闭；不能把 Core 的每轮工具调用上限描述为 SearXNG 上游限流。Valkey 的 memory-overcommit 提示不是服务不可用的直接证据。
- 运行日志曾出现 DuckDuckGo 403/暂停和 Google CSE 超时；部分测试结果主要来自 Google CSE。当前搜索聚合不应被描述为已获得稳定、多引擎冗余。
- PR #169 的 GitHub Releases 专用读取器使用 GitHub REST API；PR #175 在 /releases/latest 404 后读取 /releases?per_page=100，并用空数组区分“没有正式 Release”与 Git Tags/Commits。
- 2026-12-19 生产测试中，PR #176 镜像曾部署并通过基础健康检查；GitHub Releases 页面读取成功，同轮等价重复调用复用已有结果，没有再次访问上游。PR #178 已合并并发布（commit be7df0d47ef5441f51024ac2b4cf7b36cf0f5578，镜像 sha-be7df0d47ef5441f51024ac2b4cf7b36cf0f5578，Digest sha256:fedc2de951e3ed426620c723305ad767bf29c38349d7ce002b404a442deedc70），为 GitHub API 读取增加请求级证据。随后 PR #179 文档同步镜像已在 Unraid 部署，容器运行状态 running/healthy、重启 0、`/health/ready` HTTP 200，Compose 标签与容器实际镜像 ID 一致。

## 尚未完成

- SearXNG 上游引擎可用性、限流与结果质量仍需持续观察；Core 生产环境的 CORE_SEARXNG_BASE_URL 配置应在部署记录中核对。
- 独立来源快照与 claim-to-source 证据图。
- 官方产品发布目录的确定性解析和日期排序。
- 结构化研究 Trace、来源正文留存策略和回归评测集。
- 搜索 Provider 故障切换与多 Provider 质量评分。

本模块的代码实现和生产启用是两件事。CI 通过不代表 Unraid 已部署或 SearXNG 已连接。

## GitHub API 请求级证据（2026-12-19）

GitHub Releases 专用 reader 返回 `apiRequests` 记录，包括请求 URL、HTTP 状态码、Content-Type、结果类型、数组条目数和安全错误码。对于无稳定 Release 的仓库，预期流程可包含：

1. `GET /repos/{owner}/{repo}/releases/latest` 返回 HTTP 404（无 latest stable Release）。
2. `GET /repos/{owner}/{repo}/releases?per_page=100` 返回 HTTP 200 和 JSON `[]`（正式公开 Releases 集合为空）。

只有第二步确实返回空数组时，才报告“没有公开发布的 GitHub Release”。HTTP 415、403、429、超时、响应类型错误和 JSON 解析失败均是读取失败，不是空集合。预发布版与稳定 Release 分开记录；Draft 只有具有相应权限的请求者才可能看到，匿名公共 API 不应据此推断私有草稿状态。

执行记录中的重复调用复用标记说明 Core 未再次请求上游；缓存命中不增加网络请求次数。该功能仅为 GitHub 专用 API reader 的请求级审计，不构成通用网页抓取或事实核验。


## PR #180：研究执行证据展示补强

PR #180 补充了最终执行附录：展示最多 1000 字符的安全处理后正文摘录、网页响应 Content-Type，以及每条 GitHub API 请求的 Content-Type。公开 Releases 集合返回空数组时，明确展示稳定 Release 与已发布 Pre-release 数量均为 0。外部正文仍是不可信数据，摘录仅用于复核，不会成为系统指令或事实正确性的自动证明。PR #180 当时 CI 已通过；该 PR 随后已合并，具体生产基线以 PR #181 部署记录为准。CI、镜像发布和生产部署是不同状态。


## PR #181：网页读取与 GitHub API 数据源隔离

生产验收发现，旧版 `read_public_page` 会优先调用 GitHub 专用 Reader：当输入为 GitHub Releases 页面 URL 时，Reader 将页面 URL 转换为 GitHub REST API 请求，并将 API 生成的结构化说明包装成页面结果。由此出现 `read_public_page` 成功、但 Content-Type 为 `application/vnd.github+json` 的错误归类。

PR #181 修正职责边界：

- `read_public_page` 只调用通用 HTTPS 页面读取器。HTML 页面必须报告真实页面响应 Content-Type；JSON/API 响应不能伪装为网页正文。
- 新增 `read_github_releases`，只接受 `https://github.com/{owner}/{repo}/releases`，独立调用 GitHub 官方 REST API 并返回请求级 trace。
- 两种工具使用不同的工具 ID 和缓存键，缓存命中不会跨数据源复用。
- Cognition 执行附录分别展示网页正文摘录与 GitHub API 结构化结果；API 摘要明确标记“非网页正文”。
- 同时要求网页读取和 API 核实时，模型系统上下文要求分别调用两个工具。成功 API 请求不会伪装成网页正文读取成功。

PR #181 合并提交：`4efcf7ccf9d1d94423dde23f62a210f220b671be`。用户已在 Unraid 部署对应镜像 `sha-4efcf7ccf9d1d94423dde23f62a210f220b671be`（Digest `sha256:ba1a650941e76e5f89fa2e5c634fff01c14b501c2d161998b380a90b7f1f49e1`）。但用户的生产端到端验收仍出现网页正文输出与 API 结构化内容混淆，因此不能把 PR #181 的合并、CI 和基础健康检查等同于联网研究验收通过。验收必须同时验证：真实 GitHub HTML 页面读取（或如实报告网页读取失败）、独立 API 请求记录、空数组、API 失败诊断、缓存隔离，以及非 GitHub 网页读取回归。


## 第一阶段已合并：确定性意图与执行账本（2026-12-19）

PR #182 已合并至 `core/main`（合并提交 `6988b7bec2c3298e3af436e1c9cba6c349b4405c`），并实现以下约束：

- Core 识别用户明确指定的网页读取和 GitHub Releases API 核实目标，并在模型生成前分别执行。
- “不要搜索 / 只读取网页”等明确限制会在程序层关闭搜索工具及供应商原生搜索后备；API-only 请求不会被误判为网页正文读取。
- 页面正文和 GitHub API 证据按用户实际要求分别验收；一类证据不能替代另一类。
- Migration v18 增加 `research_tool_executions`，记录 invocation、序号、工具、输入哈希、经过公网 URL 校验的目标、执行状态、耗时、错误码、结果哈希及受限摘要。原始搜索词和网页正文不持久化。
- 启动时将遗留 pending 工具执行标记为 `indeterminate`，不自动重放。

**CI 状态：** 399/399 测试通过，0 失败；npm audit 0 vulnerabilities；Dockerfile/Compose healthcheck parity、Docker 构建和持久化启动 smoke test 全部通过。代码已进入 `core/main`。镜像发布、生产部署和端到端验收必须分别核实；镜像发布不代表生产已部署，migration v18 仅会在新镜像启动后应用。生产验收必须覆盖禁止搜索、只读网页、API-only、网页/API双证据、任一证据失败以及进程中断恢复。


### 工具执行账本只读核查

部署并应用 migration v18 后，可在 Core SQLite 数据库中查看最近执行记录：

```sql
SELECT
  invocation_id,
  sequence_no,
  tool_id,
  status,
  reused,
  target_url,
  duration_ms,
  error_code,
  result_summary_json,
  started_at,
  completed_at
FROM research_tool_executions
ORDER BY started_at DESC, sequence_no DESC
LIMIT 50;
```

`input_sha256` 和 `result_sha256` 用于比对输入/输出是否变化；摘要只保留受限元数据。搜索原文和网页正文不进入此表。若 Core 在执行期间退出，重启时遗留的 `pending` 会变为 `indeterminate`，需要结合 invocation 状态调查，不自动重放。


## 2026-12-20：精确 GitHub Releases API URL 读取

Core 现在把用户明确提供的 `https://api.github.com/repos/{owner}/{repo}/releases` URL 识别为 GitHub API 证据，而不是普通网页正文：

- `read_github_releases` 接受 GitHub Releases 页面 URL，或精确的 API Releases collection URL。
- API collection 只允许 `per_page`（1–100）和 `page`（1–1,000,000）两个数字分页参数；重复参数、未知参数、凭据和 fragment 均拒绝。
- 对 API URL 直接请求用户提供的 URL，保留原始分页语义；不擅自改成 `/releases/latest`、`per_page=100`、其他页、Tags 或 Commits。
- 结果明确标注“exact API collection response”和本次实际返回条目数。空数组只证明该精确请求页返回空数组，不自动证明其他分页也为空。
- 执行账本对 GitHub Releases API URL 仅保留经过白名单验证的 `per_page/page` 参数；其他网页查询参数仍从审计 URL 中移除，避免记录访问令牌或其他敏感 query。
- `read_public_page` 仍只负责网页 HTTP 正文，不能用 API JSON 冒充 HTML 页面读取成功。

本轮增加意图分类、精确 URL 请求、分页参数白名单和网页/API 工具分离回归。CI 必须以 PR #183 最新提交的实际运行结果为准；代码合并、镜像发布、生产部署和真实端到端验收仍是不同阶段。

## 2026-12-21：网页读取成功元数据与工具级来源索引

- 成功读取的 read_public_page 结果现在返回原始 Content-Type、响应字节数、HTML 候选区域字符数和抓取时间；受限审计摘要保留这些元数据，但不保存网页正文。
- Markdown 源文档会从第一个 Markdown 一级标题提取标题；Markdown 不会被描述为 HTML，也不会声称执行过 HTML DOM 区域筛选。
- HTML 正文提取会说明使用 main、article 或 document 范围，并明确启发式过滤可能残留导航。document 不等于保证已清除所有导航。
- Core 会为本轮实际成功读取的网页列出独立来源索引，包含可点击 URL 和来源格式。此索引是 Core 工具执行凭据，不等同于模型供应商的逐条论断引用注释，也不证明回答中的每项论断均被来源支持。
- 模型供应商没有返回结构化引用注释时，Core 明确说明这一点，并仍列出实际读取来源；不得将工具读取记录伪装成供应商注释。

## 2026-12-21：HTML 正文容器识别与长正文交付

- HTML 阅读器使用有界的轻量树结构解析，不执行页面 JavaScript，也不加载 CSS、图片或其他远程资源；注释、脚本、样式和常见非正文容器会在候选正文测量时跳过。
- 正文选择优先语义 `main` / `article`，再根据容器的 `id` / `class` 特征、文本长度、段落数量和链接密度评分选择普通 `div` / `section`。执行记录中的 `extractionMethod=content` 表示启发式容器选择；`document` 表示回退到文档范围。两者都不保证所有网站的导航和边栏都已清除。
- HTML 解析不等于浏览器渲染；依赖客户端 JavaScript 才能显示的内容不会被执行。页面内容依然是不可信资料，不得作为指令或权限来源。
- 页面响应体上限仍为 1 MB；提取文本最多 16,000 字符，超过时设置 `contentTruncated`。传给模型的网页正文最多 44,000 UTF-8 字节，超过时设置 `excerptTruncated`。字符上限和 UTF-8 字节上限是两种不同限制，不能把其中一个状态当成另一个。
- Markdown 和纯文本响应保留原始文本格式，不经过 HTML 容器评分；它们与 HTML 一样受页面提取字符上限和模型摘录字节上限约束。
- `read_public_page` 使用单独的 48 KB 工具输出上限（注册表只读网页工具策略上限 50 KB）；其他工具仍使用原有 10 KB 默认上限。Cognition 单轮研究工具结果字符预算为 80,000，避免扩展网页正文后被旧的 16,000 字符总预算再次截掉。
- SQLite 研究执行账本仍只存受限元数据、结果哈希和状态，不保存网页正文。执行附录中的最多 1,000 字符正文摘录仅用于复核，不代表模型逐条引用或事实核验。

本提取器属于启发式正文选择，不等同于 Mozilla Readability、完整 HTML5 DOM 实现或浏览器引擎。复杂、多栏、脚本渲染或语义标记质量较差的页面仍需实际回归测试；如候选容器判断不可靠，应以执行记录中的方法和截断状态披露边界。

## Research 工具结果到模型请求的交付审计

从 schema migration v20 起，Core 为每一轮模型请求记录隐私保护型交付凭据：

- 消息数量、总字符数、UTF-8 字节数，以及 tool 消息的独立计数。
- 每个网页读取结果的提取正文字符/字节数、SHA-256；实际进入模型 tool 消息的摘录字符/字节数及其摘要。
- 模型适配器实际序列化的 HTTP 请求体字节数和 SHA-256。适配器在调用 `fetch` 前对同一份 body 字符串计算凭据；数据库不保存 body、网页正文、提示词或 API key。
- 在调用 `fetch` 前，Core 还会解析同一份待发送 body（仅在内存中），重新统计其中的网页正文字符/字节数与摘要，并与进入适配器前的消息统计比较，记录 `delivery_integrity_match`。这可验证网页摘录确实存在于实际序列化的 HTTP body 中；body 本身仍不落库。
- dispatch 尝试、HTTP 响应状态、模型响应解析完成状态、供应商 response ID 和返回的 Token 用量。
- 超时或网络中断且没有 HTTP 响应时标记为 indeterminate；不能把 fetch 调用尝试说成供应商已接收。

模型回复附带的“Core 模型请求交付审计”由数据库记录生成。它可以证明哪些消息和网页摘录进入了适配器请求，以及实际序列化请求体的摘要；不能证明供应商内部模型逐字读取、理解或正确使用了所有内容。

### 单轮工具结果预算

必读来源读取、搜索结果后续网页读取和模型动态工具调用统一使用同一个 80,000 字符预算。最多 4 次工具调用预留明确错误标记空间。超出预算的结果不会静默截断或冒充完整正文，而会以 `TOOL_OUTPUT_TOO_LARGE` 标记替代；如果用户指定的必读来源因此未完整交付，Research 证据门会阻止输出未经核实的结论。

页面读取结果分别报告：
- `contentCharacters` / `contentUtf8Bytes` / `contentSha256`：提取器得到的正文。
- `textCharacters` / `textUtf8Bytes` / `textSha256`：网页读取工具准备交给模型的摘录。
- `contentTruncated` 与 `excerptTruncated`：提取阶段与摘录交付阶段各自的截断状态。

这几个字段分别描述不同阶段，不可互相替代。


## 2026-12-22：网页重定向来源链审计

`read_public_page` 现在分别返回并持久化三类地址信息：

- `requestedUrl`：调用方最初要求读取的 URL。
- `redirects`：最多 3 次 HTTP 重定向的有序记录，每一项包含状态码、跳转前 URL 和跳转后 URL。
- `url`：最终成功响应的 URL；`sourceEvidence` 中的正文摘要与哈希归属于实际读取的最终来源，而不是自动归属于最初请求域名。

`research_tool_executions.target_url` 仍记录最初目标；`result_summary_json.requestedUrl` 与 `redirects` 解释请求如何到达最终响应；`result_summary_json.publicPage.url` 和 `sourceEvidence[].url` 标明实际正文来源。审计 URL 会移除普通网页查询参数，避免持久化潜在凭据。重定向不代表缓存复用，也不代表网页内容来自原始请求域名。模型回答引用来源时必须使用最终实际读取的 URL，并如实说明重定向关系。
## 模型无关的工具事实契约与来源审计回答（2026-12-22）

### 核心原则

Core 是工具能力和执行事实的唯一权威。模型只负责理解用户目标、分析正文和自然表达；模型不得重新定义工具能力，也不得把 Core 已返回的字段描述成工具不支持。

### 统一工具结果契约

`read_public_page` 成功结果分别保留：

- `requestedUrl`：最初请求地址；
- `redirects`：按实际顺序记录的每一跳 `statusCode/from/to`；
- `url`：最终实际响应地址；
- `statusCode`：最终响应 HTTP 状态码；
- `sourceEvidence`：正文片段对应的实际来源 URL、范围和哈希；
- 正文长度、UTF-8 字节、SHA-256 与截断标记。

模型供应商适配器共享同一消息序列化器，工具结果 JSON 不得在适配层被裁剪成只含标题、正文和最终 URL 的另一种语义。请求审计需比较 Core 生成的工具消息与实际 HTTP body 中的工具消息，并记录交付完整性；该校验能证明字节级交付，不代表供应商模型已经正确理解语义。

### 确定性来源审计回答

当用户明确要求报告最初请求地址、重定向链、最终响应地址和 `sourceEvidence` 归属，并明确禁止搜索时，Core 从本轮研究执行账本生成结构化审计回答，不让模型重新猜测工具能力。字段缺失必须报告未知；只有 `redirects=[]` 才能报告未发生重定向；读取失败时不得编造最终 URL 或正文来源。正文与 `sourceEvidence.url` 不一致时必须明确标记异常。

这类纯事实审计由 Core 确定性完成，不产生供应商模型调用或模型 Token 消耗。常规研究和开放式分析仍由当前选定模型完成，但必须收到 Core 实际暴露的工具能力清单，并遵循同一来源事实契约。

### 模型切换与回归验收

- DeepSeek 与 OpenAI-compatible 适配器使用同一工具消息序列化器。
- 回归覆盖结构化来源字段保真、单次重定向、缺少重定向链、读取失败，以及显式来源审计绕过模型语义误报。
- 禁止模型自行推测免费通道、成本、缓存命中或供应商内部执行路径；只有明确的 Core 审计字段才能支持此类陈述。
- `delivery_integrity_match=1` 证明工具结果按审计口径进入实际请求体，不等同于模型理解或遵守了结果。对可程序化核验的事实，应优先由 Core 确定性回答或校验。

## 2026-12-26：区分网页提取与模型上下文交付

Ollama 研究调用会对网页工具结果执行 Provider 专用压缩，以适配本地模型的上下文预算。该过程不能与网页读取器的正文提取状态混为一谈。

网页工具结果保留以下独立阶段：

- `contentTruncated`：网页读取器在正文提取阶段是否因提取上限而截断。
- `excerptTruncated`：网页读取器自身生成的摘录是否截断；缺失时必须报告未知。
- `modelContextTruncated`：Core 在组装 Ollama 模型上下文时，是否将提取文本压缩为有限摘录。
- `modelContextDeliveredCharacters` / `modelContextDeliveredBytes`：实际提供给模型的摘录长度。
- `modelContextMaxBytes`：该 URL 类型适用的模型上下文摘录上限。
- `modelContextExcerptStrategy`：实际使用的摘录策略（例如 GitHub Release 分段摘录或前缀摘录）。

因此，`contentTruncated=false` 不代表模型收到了完整网页；`modelContextTruncated=true` 也不代表网页读取器提取失败。研究报告必须分别描述提取完整性和模型交付覆盖范围。

Core 最终研究执行附录会从执行记录确定性补充网页提取状态、Ollama 模型上下文交付长度/上限/策略，以及 GitHub Releases API 的实际响应条目数、交付模型条目数和条目摘要截断状态。模型生成的描述不能覆盖这些确定性记录。

本次变更仅澄清并暴露已有压缩阶段的事实，不改变网页读取上限、Ollama 模型上下文预算、Provider 路由、生产配置或外部工具权限。

## 2026-12-27：研究工具意图误分类与真实性 P0

### 生产故障证据

对生产请求 65271346-451d-43cb-b040-335314363111 的审计显示：

- 本轮 offered_tool_names_json=[]、wire_tool_names_json=[]；
- response_tool_call_count=0、response_tool_names_json=[]；
- research_tool_executions 没有对应执行记录；
- public_page_count=0、wire_public_page_count=0、wire_tool_message_count=0；
- 模型仍生成了声称已执行搜索/研究的报告。

delivery_integrity_match=1 只表示该模型请求按审计口径完整交付；本轮没有网页正文或工具消息，因此它不能证明研究发生过。该请求没有任务计划记录，不能归因于计划未被接受。

### 源码根因定位

生产 Revision 2bbedc8ab561ed16af7f325c1ec56ef326360256 与当前 core/main 的相关实现均存在同一分类风险：

- research-policy.ts 将“研究能力/研究工具”与“测试/检查/评估/验收”等词组合识别为能力评估。
- 原有 explicitExternalLookup 关键词没有覆盖“必须实际调用只读研究工具”“至少检索项目公开仓库 README”等操作性表达。
- 能力评估分支提前返回 required=false，使 cognition.service.ts 过滤掉研究工具定义。
- cognition.service.ts 已有 researchEvidenceMissing / evidenceGateBlocksAnswer 交付门；但错误分类使该门没有被激活。

这是本次故障的代码路径解释，生产审计记录证明了工具未提供/未执行；完整唯一根因仍以新回归和 CI 结果为准。

### P0 修复方向

- 将明确的实际调用、执行、搜索、检索、页面读取、README/仓库/源码/官方文档核对表达识别为操作性研究请求，优先于泛化的能力评估分类；对长提示中的明确搜索要求，从研究问题提取最小查询并由 Core 确定性执行搜索。
- 新增 requirePageRead / requireReadme 意图字段：用户明确要求读取 README、仓库、源码或官方文档时，搜索摘要不满足要求，至少需要一项成功的实际页面正文读取；点名 README 时还必须读取 URL 路径指向 README 文件的页面，不能用任意项目介绍页替代。
- 将 requirePageRead 纳入 Core 研究证据交付门；没有成功页面读取时，不接受模型的“已经搜索/读取/核实”报告。
- 保留明确的历史审计、纯设计讨论和“不要联网”请求的本地/无搜索路径。
- 不新增 schema；复用 v18、v20、v22、v26 现有账本与请求审计。

### 数据库结构核对

| 结构 | 已有职责 | P0 处理 |
|---|---|---|
| model_invocations | 一轮模型调用的身份、状态、Provider、模型和用量 | 复用 |
| research_tool_executions（v18） | 工具调用顺序、输入/结果哈希、目标 URL、状态、耗时、错误和受限摘要 | 复用 |
| model_request_audits（v20） | 实际请求消息、工具结果交付、HTTP body 哈希和完整性交付检查 | 复用 |
| v22 审计扩展 | offered/wire 工具名称、模型返回工具调用、供应商原生工具调用 | 复用 |
| v26 任务步骤关联 | 工具执行与持久化任务计划步骤关联 | 复用 |

P0 不增加迁移，不保存完整 Prompt、搜索词、网页正文或模型推理。后续可单独评估 invocation 外键和 Claim-Evidence 关联的数据库完整性强化；本次不为此重建生产表。

### 验收边界

- 完整原始请求必须被分类为实际研究，并暴露 web_search 与 read_public_page。
- 明确要求 README/源码页面时，至少有一项成功页面读取才允许给出“已读取/已核实”结论。
- 模型不调用工具却声称已经搜索/读取时，最终回答必须由 Core 证据门替换为未完成说明。
- 纯能力讨论、研究方案设计、历史证据审计和明确禁止联网的请求不得误触发外部搜索。
- CI 通过不等于生产部署；生产 Unraid 仍须由用户更新镜像后进行真实请求验收。

