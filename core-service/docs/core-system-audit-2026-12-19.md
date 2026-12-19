# Core 系统性审查记录（2026-12-19）

## 审查基线与范围

- 仓库：banmuxing/guifen-web-satellite
- 审查分支：core/main
- 审查基线提交：ad1e76bf64d8d8032860977e791041424d4c0751（PR #175）
- 修复合并提交：8fb03a7d4b2a1b51543892adf2b064e44cae2897（PR #176）
- 审查范围：Core 模块化架构、HTTP/API、设备认证与 Scope、Identity、Dialogue/Cognition、Memory 与删除抑制账本、Model Provider/预算/凭据、外部工具、联网研究、Docker/CI、部署文档。
- 本轮没有访问 Unraid 文件系统、数据库文件或容器内部；生产状态只采用用户在 2026-12-19 提供的只读检查结果。

## 总体结论

Core 目前保持轻量模块化单体：Node.js 22、TypeScript、Fastify、SQLite/WAL、单一 Docker 服务。身份、对话、设备、记忆、模型、成长、外部工具和研究能力已有明确模块边界。现有设计没有为了 Agent 能力而引入额外框架或微服务，这与项目目标一致。

主要安全基础已经存在：设备 Token 哈希存储、Scope 分离、管理员 LAN 限制与会话保护、AES-256-GCM Provider 凭据加密、独立 Memory 删除抑制账本、外部工具参数/权限/超时/输出限制，以及公网读取的 DNS 检查、连接 IP pinning、TLS 主机名验证和逐跳重定向校验。

本轮修复四个功能性问题，并加固一项 IPv6 网络边界；另记录三项未在本轮擅自改变的运维风险，以及联网证据能力的明确边界。

## 额外网络边界加固

复核 IPv6 公网地址分类时发现，原先的规则没有完整覆盖 2001::/23 IETF 特殊用途地址范围中的压缩写法（例如 2001:20::）。现在对该特殊用途范围采用数值化第二段判断，并增加 2001:2、2001:20、2001:1ff、2001:4:112 等回归样本。该修改收紧公网 DNS 目标允许范围，不影响常见全球单播地址（如 2001:4860::/32）。

## 本轮修复

### 1. GitHub API URL 被当作普通 HTML 页面读取

**现象：** Releases 页面专用读取成功后，模型又请求读取 api.github.com 的 Releases API URL。由于该 URL 没有被 GitHub 专用 reader 识别，后续落入通用 HTML reader，使用 HTML Accept 类型，导致上游返回 HTTP 415。

**修复：**
- 识别受限的 GitHub Releases API URL（Releases 集合、latest、指定 tag）。
- 将其转入 GitHub 官方 JSON API reader，使用 GitHub JSON Accept 类型。
- 仅允许受限的 Releases 路径和可选 per_page=100 参数。
- 不支持的 api.github.com 路径返回明确的 GITHUB_API_ENDPOINT_NOT_SUPPORTED，不再伪装成普通网页。

**回归测试：** 直接读取 GitHub Releases API URL，验证两次 API 请求均使用 application/vnd.github+json，并且空列表证据被准确返回。

### 2. 同一轮重复读取同一研究资源

**问题：** Cognition 允许模型在同一轮再次请求已经读取过的相同页面，产生额外上游请求和不必要失败记录。

**修复：**
- 同一轮对 web_search 的相同查询复用先前结果；对 read_public_page，除完全相同 URL 外，也将 GitHub Releases 页面与对应 API collection URL 识别为同一资源并复用先前结果。
- 重复调用仍计入工具调用上限，不会绕过每轮调用预算。
- 执行记录明确标注复用结果，避免把缓存命中误报为新的网络请求。

**回归测试：** 模型连续两轮分别请求 GitHub Releases 浏览器 URL 与对应 API URL，断言底层工具只执行一次，并在执行记录中显示复用。

### 3. GitHub Pre-release 与稳定 Release 混淆

**问题：** 当 /releases/latest 返回 404 时，集合 API 可能仍包含已发布的 prerelease。旧逻辑只排除 draft，可能把 prerelease 当成正式稳定 Release。

**修复：** 集合读取优先选择非 draft 且非 prerelease 的稳定 Release；如果只有 prerelease，则明确报告没有稳定 Release，并单独列出预发布 tag。指定 tag 读取仍可读取预发布内容，并在记录类型中明确标注 pre-release。

**回归测试：** prerelease-only 集合不得被报告为存在稳定 Release。

### 4. Memory API pagination limit 正则错误

**问题：** Memory HTTP API 的 limit 校验正则误用了双反斜杠，导致显式数字 limit（例如 limit=1）不能按预期通过校验；未传 limit 时默认值路径不受影响。

**修复：** 修正为数字字符匹配，并在 Memory 列表和搜索 HTTP 测试中加入 limit=1 覆盖。

## 保留的运维风险与建议

### A. 数据库 migration 在服务启动时自动执行

当前 openDatabase() 会调用 runMigrations()，自动应用代码中尚未执行的 migration。它意味着部署含新 migration 的镜像可能同时改变生产 schema。当前没有独立的启动迁移开关。

本轮没有更改 migration 行为，也没有新增 schema migration。建议下一阶段独立设计生产迁移门：部署前备份 SQLite 数据库和独立 JSONL Memory deletion ledger，在副本演练，明确 migration 预检、批准、执行和回滚策略。不要把“容器 healthy”当作 schema 版本核验。

### B. Core 管理中心的 LAN HTTP 传输

管理中心通过 LAN CIDR 白名单和管理员会话保护，但当前可信 LAN HTTP 入口不提供 TLS 加密；HTTP 下管理员密码和 Cookie 可能在本地网络链路中被观察。IP 白名单不等于传输加密。

本轮不改 Caddy、Nginx 或网络配置。应继续避免公网暴露，并将内网 HTTPS 作为单独的部署改造评估。

### C. SQLite 数据库未启用静态加密

Core 使用普通 SQLite/WAL 文件；Provider API Key 由独立 AES-256-GCM 机制加密，但对话、记忆、Identity 和其他业务记录没有数据库级透明静态加密。必须将 appdata 目录、数据库备份和备份传输视为敏感数据并限制访问。本轮没有尝试给现有 SQLite 加密，因为这会涉及数据库格式、密钥管理、迁移和恢复流程，应单独设计与演练。

## 联网研究能力的真实边界

- SearXNG 是聚合搜索服务，不是自建完整索引。运行日志曾出现 DuckDuckGo 403/暂停和 Google CSE 超时，部分测试结果主要来自 Google CSE；不能把当前实例描述为稳定的多引擎冗余。
- SearXNG limiter 当前关闭；Core 工具调用限制不等于 SearXNG 上游限流。
- 通用网页 reader 只处理 HTTPS 公网 HTML/XHTML/纯文本；不执行 JavaScript，不读取 PDF、图片、下载文件或登录后私有内容。
- DeepSeek 原生联网来源追踪依赖供应商返回的元数据和引用；网页正文签名不向 Core 提供可审计明文。
- URL 关联、引用位置、搜索摘要和工具执行记录不等于语义事实核验。当前没有 claim-to-source entailment、来源独立性判断或完整来源快照。
- MCP、软件安装、Shell/代码执行、私有账户访问和智能家居写操作仍未开放。

## 安全边界复核

- 外部工具注册表当前仅允许 public_read 与 untrusted_public_data。
- 模型提供的工具参数在执行前经 schema 校验；工具执行有调用次数、超时、取消和输出长度限制。
- 公网读取执行 DNS 全量地址检查、连接 IP pinning、TLS 主机名校验、重定向逐跳复核和响应大小/时间限制。
- 设备默认 Scope 为 dialogue:read / dialogue:write；Memory read/write/delete 独立授权，删除权限不从写权限继承。
- Provider Key 使用 AES-256-GCM 加密；Master Key 从受保护文件加载，不进入数据库明文。
- Memory 删除使用独立 JSONL ledger 和 checkpoint；账本异常时应 fail-closed。
- 外部网页、搜索摘要和工具结果均是不可信数据，不得成为系统指令或权限来源。

## 后续工作优先级

1. **P1：生产迁移门与恢复演练。** 增加 migration 预检/批准/执行流程，并验证 SQLite 与 Memory deletion ledger 的一致备份恢复；在设计完成前不应把 schema 迁移与普通镜像更新混为一谈。
2. **P1：静态数据保护。** 评估 SQLite 数据库整体加密、密钥托管、轮换、备份加密和灾难恢复；不能只加密 Provider API Key 就认为业务数据已加密。
3. **P2：管理端内网 HTTPS。** 在不改变现有 Caddy 网络约束的前提下，设计安全的内部 TLS 终止和 Cookie Secure 策略。
4. **P2：SearXNG 搜索质量与可用性。** 重新评估上游引擎启用、超时、403/429、限流、结果多样性和 fallback；保持搜索摘要仅作为发现线索。
5. **P2：研究证据增强。** 评估有限来源快照、claim-to-source 关联、来源独立性和人工可核验的引用片段；不要把“自动 fact-check”作为未经验证的能力承诺。
6. **P3：高风险执行能力。** MCP、代码执行、软件安装和智能家居写操作必须在声纹/身份认证、权限分级、人工审批、沙箱、审计和撤销机制成熟后单独推进。

## 本轮未改变的内容

- 没有数据库 schema migration。
- 没有修改 Master Key、Provider 凭据或生产密钥。
- 没有修改 Compose、Caddy、Nginx、Docker 网络、端口或持久化卷。
- 没有开放 MCP、代码执行、文件写入或私有账户访问。
- 没有修改 Satellite。

## 验证状态

PR #176 已 squash 合并，Core CI run 50475360135 通过：381/381 测试成功、npm audit、Dockerfile/Compose healthcheck parity、Docker build 和持久化 smoke test 全部成功。镜像 sha-8fb03a7d4b2a1b51543892adf2b064e44cae2897 已发布，Digest sha256:9cc97698130b265dcbe2be0a0f2d5c502cfc4346cf119f9422be6592bcdd15ae；用户随后在 Unraid 部署并确认 running / healthy、重启 0、/health/ready HTTP 200，实际镜像 ID sha256:87dbf13ee7fd09f79150d06603a4b8911b71bf868520897c548abae332d8f049。

## 补充审查：GitHub Releases 请求级证据追踪

此前生产测试已确认 GitHub Releases 页面读取成功并发生同轮去重，但执行附录未展示专用 reader 内部 API 请求，因此用户无法区分 latest endpoint 的 404 与 Releases collection 的 200 空数组。此次补充将内部请求 URL、HTTP 状态、Content-Type、JSON 结果类型、条目数量及安全错误码随 GitHub 读取结果传递，并在最终执行附录中呈现。空数组以 `empty_array / 0 / []` 明确表示。

新增回归测试覆盖：latest endpoint 404 后集合 endpoint HTTP 200 空数组；HTTP 415 保留为失败而不是空集合。生产验收仍须在新镜像部署后确认 Core 的实际输出包含这两条请求记录。GitHub API 文档明确区分 Releases API 与普通 Git tags；Draft 列表仅对具备 push 权限的调用方可见，因此匿名公开读取只能报告公开发布集合，不能推断隐藏 Draft。来源：GitHub REST API Releases 文档。


## 后续补强：PR #178（2026-12-19）

- 合并提交：be7df0d47ef5441f51024ac2b4cf7b36cf0f5578。
- Core CI run 50476985227 成功：384/384 测试通过，npm audit 0 vulnerabilities，Dockerfile/Compose healthcheck parity、Docker build 与持久化 smoke test 全部通过。
- 镜像发布 run 50476985238 成功；镜像标签 ghcr.io/banmuxing/guifen-core:sha-be7df0d47ef5441f51024ac2b4cf7b36cf0f5578；Digest sha256:fedc2de951e3ed426620c723305ad767bf29c38349d7ce002b404a442deedc70。
- **当时状态（PR #178 合并时）：** 生产环境仍为 PR #176 镜像；PR #178 的生产部署与 GitHub API 请求级证据端到端验收尚未完成。该快照已由 PR #181 生产部署记录取代；PR #181 的网页/API双证据验收仍未通过。


## 第一阶段实施状态校正（2026-12-19）

原审查发现的研究证据门控缺口已通过 PR #182 合并至 `core/main`（合并提交 `6988b7bec2c3298e3af436e1c9cba6c349b4405c`）。实现包括确定性研究意图解析、禁止搜索约束、必需证据分别验收、网页 HTTP 状态展示，以及 migration v18 持久化工具执行账本。账本不保存原始查询或网页正文，进程中断时 pending 记录转为 indeterminate。PR CI 399/399 测试通过，npm audit 0 vulnerabilities，Docker 构建与持久化 smoke test 通过。生产镜像发布、部署和端到端验收仍需单独确认。

本节是实施计划，不是完成证明。必须以 PR 合并状态、CI 结果、镜像发布记录、Unraid 实际部署与逐项端到端验收分别更新状态；这些状态不可互相替代。生产数据库实际 schema version 尚未读取，migration v18 不得提前标记为已应用。
