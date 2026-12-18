# Core 独立联网研究模块

## 当前实现

- `WebSearchProvider` 契约由 SearXNG 适配器实现；搜索端点通过 `CORE_SEARXNG_BASE_URL` 配置。
- `read_public_page` 是独立于模型供应商的网页正文读取工具。
- 搜索结果只提供标题、URL、摘要和供应商日期字段；摘要是线索，不是正文证据。
- 阅读器只允许 HTTPS 公网网页，手动处理最多 3 次重定向，每一跳重新验证 URL、解析 DNS 并将 TLS 连接固定到已验证的公网 IP。
- 阅读器只接收 HTML、XHTML 和纯文本；响应体最多 1 MB，正文输出截断；不执行 JavaScript，不读取 PDF、图片、下载文件或浏览器会话。
- 所有网页内容标记为 `untrusted_public_data`，不可信内容不能成为系统指令或权限来源。

## 配置

当管理员部署了可通过公网 HTTPS 访问的 SearXNG 实例后，可在 Core 容器环境中设置：

```text
CORE_SEARXNG_BASE_URL=https://search.example.net/
```

配置值必须是 HTTPS 公网主机，不允许 URL 凭据、查询参数或路径。未设置时不启用 SearXNG 搜索工具；DeepSeek 原生联网仍作为原有供应商能力保留。公开网页阅读工具仍可用于用户提供的公开 HTTPS URL，以及非原生联网 Provider 的研究流程。

## 安全边界

- DNS 解析结果中只要有一个地址不是允许的公网单播地址，整次请求即拒绝。
- HTTPS socket 使用已验证 IP 建立连接，同时保留原始主机名用于 TLS SNI 和证书验证，避免校验后再次解析造成 DNS rebinding。
- 重定向不自动跟随；每个 Location 都会作为新 URL 重新执行完整验证。
- 不允许 HTTP、非标准端口、URL 用户名/密码、localhost、私有/保留 IP、内部域名。
- 不读取请求中的认证信息或 Cookie，不保存页面原文到 SQLite。
- 当前没有数据库迁移，没有 Master Key、生产凭据、Compose、Caddy 或 Nginx 变更。

## 尚未完成

- SearXNG 运行实例的部署和生产配置。
- 独立来源快照与 claim-to-source 证据图。
- 官方产品发布目录的确定性解析和日期排序。
- 结构化研究 Trace、来源正文留存策略和回归评测集。
- 搜索 Provider 故障切换与多 Provider 质量评分。

本模块的代码实现和生产启用是两件事。CI 通过不代表 Unraid 已部署或 SearXNG 已连接。
