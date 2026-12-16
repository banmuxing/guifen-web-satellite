# Core / Satellite 浏览器连接与设备配对故障复盘（2026-12-16）

状态：设备配对与刷新恢复已由用户在真实设备确认；正式消息链路尚未验收。
范围：记录 Satellite 浏览器请求故障的定位、修复，以及 Core 设备配对验收证据。本文不代表 Identity / Memory 已激活，也不授权开始正式对话。

## 1. 最终结论

- 浏览器到 Core 的同源 HTTP 通信故障已定位并修复，根因在 Satellite 的原生 `fetch` 调用接收者绑定。
- 修复后的 Satellite 镜像为 `ghcr.io/banmuxing/guifen-web-satellite:sha-b17fa40`，用户确认测试容器运行该镜像。
- Core 管理中心已显示设备“书房”，状态“有效”，权限为 `dialogue:read`、`dialogue:write`。
- 用户刷新 Satellite 页面后，页面仍显示“已连接 Core，可以开始交流”。这证明设备凭证可跨页面刷新恢复，配对闭环在当前设备上通过。
- 用户发送“在么”时，页面显示“未被后台接受；为保持指令顺序，后续消息已暂停”。这不是设备未配对的证据；消息被拒绝的实际 HTTP 错误码仍需从本次请求记录确认。

## 2. 故障现象与定位过程

### 阶段 A：初始请求失败

Satellite 的 Core 配对/设备状态页面显示：

- 主请求 `/core/v1/me` 失败，错误为 `CORE_FETCH_REJECTED`。
- 独立探测 `/core/v1/connectivity` 也失败，错误为 `CORE_FETCH_REJECTED`。
- 同源 `/health` 返回 HTTP 200。

与此同时，用户提供的容器日志显示页面刷新时 Satellite Nginx access log 只有首页请求，没有对应的 `/core/` 请求；Core 日志也没有对应的 `/me` 或 `connectivity` 请求。由此不能把问题归因于 Core 的设备认证逻辑：请求尚未可靠到达 Core。

### 阶段 B：逐层缩小浏览器请求差异

按只读、无敏感数据的方式增加诊断：

1. 比较同源 `/health` 与 `/core/v1/connectivity`。
2. 对同一个 connectivity endpoint 顺序比较最小 GET、`Accept`、`credentials: include`、`cache: no-store`、`redirect: error`。
3. 再测试完整的 CoreApiClient GET 选项组合。

用户实际设备的诊断结果显示：同源 `/health` 返回 200；最小 GET connectivity 返回 200；每个请求选项单独加入以及完整组合均返回 200。但 CoreApiClient 原请求仍然在收到 HTTP 响应前被浏览器拒绝。

这排除了服务端连通性、同源代理路径和单个 fetch 选项作为主要原因，将问题进一步收敛到 CoreApiClient 对 fetch 函数的调用方式。

### 阶段 C：根因与修复

根因：`CoreApiClient` 将注入的原生浏览器 `fetch` 保存为实例属性，再通过 `this.fetcher(...)` 调用。原生浏览器 fetch 需要正确的全局接收者；作为对象方法调用时，接收者可能变成 CoreApiClient 实例，触发浏览器的非法调用/TypeError。

PR #44 修复：

```ts
// Native browser fetch requires the global Window as its receiver.
// Calling it as this.fetcher(...) would otherwise bind this to this client.
this.fetcher = fetcher.bind(globalThis);
```

并增加回归测试，断言 native-style fetch 被调用时 `this === globalThis`。

- PR：[ #44 Fix Core browser fetch receiver binding](https://github.com/banmuxing/guifen-web-satellite/pull/44)
- 合并提交：`b17fa406174152936429960c25ba306800938c08`
- 合并后 CI：run #1654 成功
- Docker 发布：run #972 成功
- 镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-b17fa40`
- Digest：`sha256:008e01751e2950b71b13a181fb6224b9af6befc89177a5b6d47549ac9e446193`

## 3. 修复后的证据链

部署修复镜像后，用户依次观察到：

1. Satellite 不再显示 `CORE_FETCH_REJECTED`，而是收到 Core 返回的 HTTP 401 `DEVICE_AUTH_REQUIRED`。这表示浏览器请求已到达 Core，Core 正确识别当前浏览器尚未配对。
2. 用户在 Core 局域网管理中心完成设备创建与配对。
3. Core 管理中心显示设备名称“书房”、状态“有效”、权限 `dialogue:read` 和 `dialogue:write`。
4. Satellite 页面显示“已连接 Core，可以开始交流”。
5. 用户刷新页面后，该连接状态仍然存在。
6. 当前 Satellite 终端 ID：`guifen-web-abc6e6a8-f30c-4dac-954d-dddaed27bf0e`。

以上第 2–5 项为用户真实设备反馈。设备凭证由 Core 通过 Secure、HttpOnly、SameSite=Strict Cookie 管理；Satellite 客户端不读取或保存凭证明文。

## 4. 本次代码审查发现：消息拒绝与 Identity 门槛

Core 当前代码路径具有明确保护：

- `core-service/src/dialogue/dialogue.routes.ts` 将 `COGNITION_ACTIVE_IDENTITY_REQUIRED` 映射为 HTTP 409、错误码 `IDENTITY_NOT_ACTIVE`。
- `core-service/src/cognition/cognition.service.ts` 在 `respond()` 的最前面检查当前 Identity 是否存在且状态为 `active`；检查失败立即抛出错误，发生在 `acceptUserMessage()`、模型调用和消息持久化之前。
- `core-service/tests/cognition.service.test.ts` 验证 Identity 未激活时拒绝消息、不调用模型、对话历史保持为空。
- `core-service/tests/dialogue.routes.test.ts` 验证 HTTP 409 `IDENTITY_NOT_ACTIVE`，且模型调用数为 0、历史消息数为 0。
- `src/adapters/core/CoreBackendAdapter.ts` 已显式识别 HTTP 409 `IDENTITY_NOT_ACTIVE`，转换为 `request.failed` 事件，标记 `outcome: not-executed`、`retryable: false`，并显示“Core 当前人格未激活，拒绝执行本轮请求。”

因此，“在么”被拒绝与 Identity 未激活的设计门槛高度吻合，但用户当时的界面只提供了通用“未被后台接受”摘要，当前证据还不足以断言那一次请求实际收到的就是 `IDENTITY_NOT_ACTIVE`。后续应从对应 requestId / Core 响应记录确认，不应为了验证而激活 Identity 或重发消息。

## 5. 额外待审查项：连接时创建空对话

当前 `CoreBackendAdapter.initialize()` 在设备认证和权限检查通过后，会读取会话列表；若没有 active conversation，会调用 `createConversation("桂芬儿")`，随后报告连接成功。

这不会发送用户消息或调用模型，但会在用户尚未主动开始对话时创建一个空的 conversation 记录。它与“设备配对阶段不启动正式对话”的项目约束存在语义边界，需要在后续设计中明确是否改为首次用户主动发送时才创建 conversation。本文只记录发现，不在本次故障复盘中改变运行行为。

### 5.2 确定性 HTTP 拒绝未统一转成失败事件

当前 `CoreBackendAdapter.submit()` 特殊处理了 `409 IDENTITY_NOT_ACTIVE`，会发出 `request.failed`；但对其他提交阶段 HTTP 错误的处理不完整：

- `401/403` 会断开连接并报告错误，但没有先给当前 requestId 发出确定的 `not-executed` 失败事件；消息管理器可能把正在发送的消息转为 `uncertain`。
- `422` 和其他非瞬态 4xx 目前主要走 `reportError()`，没有终结对应请求；消息可能等待超时，再因状态查询 404（unknown）继续保持 FIFO 阻塞。
- 提交阶段的 `404 DIALOGUE_RESOURCE_NOT_FOUND` 表示提交没有进入 Cognition，应该与恢复查询阶段的 404 区分；后者仍必须保持 unknown，不能推断未执行。

Core 路由明确对凭证/Scope、Origin、会话状态、幂等冲突和消息验证返回 401/403/409/422 等响应。后续应按 HTTP 操作阶段和错误码建立明确分类：确定拒绝映射为 `request.failed`、`outcome: not-executed`、`retryable: false`；传输失败/5xx/恢复查询 404 仍保持不确定。需为 401、403、409、422、提交阶段 404 和恢复阶段 404 分别增加回归测试。

### 5.3 刷新后尚未恢复可见聊天历史

`CoreApiClient` 已实现 `getMessages(conversationId)`，Core REST API 也提供会话历史读取接口；但当前 `CoreBackendAdapter.initialize()` 只读取会话列表与 pending turns，没有调用 `getMessages()`。`App.vue` 的 `messages` 初始值为空，未从本地存储恢复聊天内容。因此当前用户验收的“刷新后仍已连接”只证明设备凭证与连接恢复，不证明历史消息在页面刷新后仍可见。后续需在 Adapter/会话层加载当前会话历史，并与 pending request 恢复合并，验证分页、重复消息去重、序列顺序和失败请求展示。

### 5.4 Pending request 恢复顺序可能违反 FIFO

Core `DialogueRepository.listPendingTurns()` 当前按 `updated_at DESC, id DESC` 返回 pending turns（新记录优先）；Satellite `CoreBackendAdapter.initialize()` 只请求 `listPendingTurns(8)`，并按服务端返回顺序直接构造 `pendingRequests`。`CorrelatedMessageDeliveryManager` 的恢复流程按传入数组顺序重建消息队列。因此当有多条待恢复请求时，可能先恢复较新的请求；超过 8 条时，较旧请求可能完全未进入本地恢复队列。当前单条设备验收未触发此问题，属于源码确定的多请求恢复风险。后续应按原始 conversation/sequence 顺序恢复，明确分页/容量溢出处理，并增加 2+ 条请求乱序、超过 8 条和跨会话恢复测试。

## 6. 安全边界与未完成验收

本次故障修复和配对验收没有要求：

- 激活 Identity；
- 启动 Memory 写入或注入长期记忆；
- 调用模型完成正式对话；
- 启用 MCP、系统命令或其他工具执行；
- 修改 Core 生产数据、Core 容器、Caddy 网络或现有反向代理配置。

尚未验收：

- “在么”那次请求的精确 HTTP 状态、错误码与 requestId 对照；
- Identity 未激活时 Satellite 对 `IDENTITY_NOT_ACTIVE` 的用户界面呈现是否清晰、是否正确解除/保持 FIFO 阻塞；
- 首次主动发送前是否应避免创建空 conversation；
- 设备撤销后 Satellite 是否立即失去认证，以及设备凭证过期/重启等边界场景。

## 7. 时间线与关键提交

| 阶段 | 变更 / 证据 | 结果 |
|---|---|---|
| PR #40 | 显示失败路径、独立 connectivity 探测 | 已合并，`0030e4d` |
| PR #41 | 显示 Origin、组件挂载、检查阶段 | 已合并，`51b64ae` |
| PR #42 | 加入最小同源 GET 对照 | 已合并，`19a6dd8` |
| PR #43 | 逐项隔离 fetch 请求选项 | 已合并，`9225a1a` |
| PR #44 | 将 fetch 绑定到 `globalThis` 并增加回归测试 | 已合并，`b17fa40` |
| 用户设备验收 | 收到 401 未配对状态；随后 Core 显示“书房”有效；刷新后仍连接 | 配对与刷新恢复通过 |
| 消息链路 | “在么”未被后台接受，FIFO 后续消息暂停 | 待查精确错误码，不重发、不绕过 Identity 门槛 |

## 8. 复盘方法：以后遇到类似故障

1. 先确认请求是否真正到达服务端，不要看到 `fetch rejected` 就先改服务端配置。
2. 使用不含凭证和请求正文的只读探测建立对照。
3. 一次只改变一个变量，逐步排除 URL、代理、请求选项和调用方式。
4. 浏览器原生 API 的绑定/调用语义要纳入检查；为定位出的语言运行时问题添加回归测试。
5. 用服务端设备记录、Cookie 恢复后的状态和用户设备刷新验证配对闭环；终端 ID 本身不是认证凭证。
6. 将“网络可达、设备已认证、权限已授予、消息已接受、Identity 已激活、模型已调用”视为不同验收层级，绝不混为一个“已连接”状态。
7. 对未知消息结果保留原 requestId，不自动重发；对明确的 `IDENTITY_NOT_ACTIVE` 不做重试，不通过激活人格来掩盖配对或协议问题。
