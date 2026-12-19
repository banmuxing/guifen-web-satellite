# Core 独立联网研究模块

## 当前实现

- `WebSearchProvider` 契约由 SearXNG 适配器实现；搜索端点通过 `CORE_SEARXNG_BASE_URL` 配置。
- `read_public_page` 是独立于模型供应商的网页正文读取工具。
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
- 重定向不自动跟随；每个 Location 都会作为新 URL 重新执行完整验证。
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

PR #180 补充了最终执行附录：展示最多 1000 字符的安全处理后正文摘录、网页响应 Content-Type，以及每条 GitHub API 请求的 Content-Type。公开 Releases 集合返回空数组时，明确展示稳定 Release 与已发布 Pre-release 数量均为 0。外部正文仍是不可信数据，摘录仅用于复核，不会成为系统指令或事实正确性的自动证明。PR #180 当前 CI 已通过；合并、镜像发布和生产部署须分别记录。
