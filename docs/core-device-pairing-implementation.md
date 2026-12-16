# Core M7：设备认证、对话 API 与 Satellite 接入实施记录

> 状态：M7.1–M7.4 Core API、设备配对和 Satellite Core 文本测试通道已实现；M8.1 Memory API/Scopes 已部署到 Unraid，生产 Core healthy；M8.2 Satellite 记忆管理界面代码已实现，生产浏览器验收仍需单独确认。
> 当前维护分支：`core/main`（下文早期阶段记录中的旧分支名和旧部署状态仅作历史追溯）

> **2026-12-16 当前状态校正：** 用户已在 Unraid 实际完成 Core 管理中心图形配对。设备“书房”在 Core 管理中心显示“有效”，权限为 `dialogue:read`、`dialogue:write`；对应 Satellite 终端 ID 为 `guifen-web-abc6e6a8-f30c-4dac-954d-dddaed27bf0e`。用户确认运行 `sha-b17fa40` 的 Satellite 刷新后仍显示已连接。本文后续早期段落中“最近尚无配对设备”“真实配对尚未验收”等均为历史状态，已由本补充取代。正式消息尚未验收；Identity 未激活时 Core 代码会拒绝消息，具体首次请求的原始 HTTP 响应/requestId 未留存。当前 Core 生产镜像 Tag/Digest 与 schema 本轮未重新核实，不得把代码分支 head 当作生产镜像证据。

## 1. 已实现

> **生产状态校正（2026-12-15）：** 本文后续早期阶段记录中“生产仍为 M7.4/schema v8”“M8.1 尚未部署”等描述已过时。当前生产 Core 已部署 `ghcr.io/banmuxing/guifen-core:sha-98f6eac7f969e54d7c778ec007c05e3682d1e786`，用户已验收容器 `running / healthy`；生产数据库为 schema v9，M8.1 Memory API 与设备 Memory Scopes 已部署。Identity v1 仍为 `review`、未激活；最近已知尚无配对设备。M8.2 Satellite Memory UI 已有代码和镜像，但不得据此推断生产浏览器已验收。

### SQLite v8
- `device_pairing_codes`：只保存配对码 SHA-256、principal、设备名、创建/过期/使用时间和创建者。
- `device_tokens`：只保存设备 Token SHA-256、principal、设备名、固定 scopes、创建/最后使用/过期/撤销时间。
- `device_events`：记录 principal 创建、配对码创建、配对和撤销；metadata 不保存配对码或 Token 明文。
- 复合外键保证 device event 的 device_id 与 principal_id 一致；token hash 唯一。
- 迁移名称：`device_pairing_tokens_and_audit`。

### DeviceService
- principal ID 由服务端 `randomUUID()` 生成，不接受 HTTP 客户端指定。
- 配对码使用 24 字节密码学安全随机数，base64url 编码；有效期 5 分钟。
- 设备 Token 使用 32 字节密码学安全随机数，base64url 编码；默认有效期 365 天，可通过数据库撤销。
- 数据库只存 SHA-256；明文配对码只在 CLI 创建时显示一次，明文设备 Token 只在配对成功时返回给后续 HTTP 层设置 Cookie。
- v8 初始设备权限只有 `dialogue:read` 和 `dialogue:write`。
- v9 增加配对码权限快照；默认配对仍只有 dialogue scopes，只有本地管理员显式使用 `--memory` 才授予 `memory:read` 和 `memory:write`。不包含 Identity、Model 配置或工具执行权限。
- 配对码消费、principal 创建、配对码创建、设备撤销均使用 `BEGIN IMMEDIATE` 事务，避免一次性码并发重放。
- 设备认证通过 Token 哈希查找数据库记录；撤销/过期设备即时失效；最后使用时间最多每分钟更新一次。
- 设备列表不返回 Token 哈希或配对码。

### HTTP 配对会话
- `POST /core/v1/pair`：校验精确 HTTPS Origin、一次性配对码与 20 次/5 分钟的进程内固定窗口限流；成功只通过 `Secure; HttpOnly; SameSite=Strict; Path=/core/` Cookie 交付 Token，JSON 不返回 Token 或 principalId。
- `GET /core/v1/me`：校验 Cookie Token，返回最小设备信息，不暴露 principalId。
- `POST /core/v1/logout`：校验 Origin、撤销当前设备并清除 Cookie。
- Cookie 使用已锁定的 `cookie@2.0.2`；重复同名 Cookie、格式错误 Token 一律拒绝；认证与撤销通过 SQLite `BEGIN IMMEDIATE` 串行化。
- 所有配对/身份响应设置 `Cache-Control: no-store`；日志对 Cookie、Set-Cookie 和 pairingCode 做字段脱敏。
- Fastify `trustProxy: false`，不信任客户端传入的 `X-Forwarded-For`。由于当前 Nginx 反代请求会共用直接上游地址，配对限流也会共用该上游桶；当前每 5 分钟 20 次足够用于偶尔配对。若将来多实例部署或需按真实客户端 IP 精细限流，应先配置并实测可信代理边界，再采用成熟共享限流方案。
- Compose 新增 `CORE_ALLOWED_ORIGIN`；必须配置成精确 HTTPS Origin（例如部署域名及端口，不带路径或尾部斜杠）。未配置或配置为 HTTP 时配对失败关闭。

### 本地 CLI
- `node dist/src/admin.js principal list`
- `node dist/src/admin.js principal create`
- `node dist/src/admin.js device list <principalId>`
- `node dist/src/admin.js device pair-code <principalId> "<deviceName>"`（仅 dialogue scopes）
- `node dist/src/admin.js device pair-code <principalId> "<deviceName>" --memory`（额外授予 Memory 读写 scopes）
- `node dist/src/admin.js device revoke <principalId> <deviceId>`

写操作要求交互式 TTY 和二次确认。CLI 不自动迁移数据库；当前设备管理要求 schema v9。配对码一次性显示，管理员应直接在受信任设备上输入，不要发到群聊或写入文档。

## 2. 验收

### M7.3 Core 对话 API
- 最新 Core 代码：`c3699418b8d0904db9efce356ff33ddb4d75b06b`。
- Core CI run `49538429097` success，**202/202 tests**；npm audit 0 vulnerabilities；Docker build、启动与持久化 Smoke Test success。
- GHCR publish run `49538429250` success。
- Core 镜像：`ghcr.io/banmuxing/guifen-core:sha-fe39bc012eacb4f6bd42160529bc226a7bc09908`。
- Digest：`sha256:b0c55c4b0f3423d065a4783e031f802a7d05c0a9d68fc4ac29d6e035b7139e30`。
- 包含配对/me/logout、principal 隔离的会话/消息 API、requestId 状态查询、未完成轮次列表 `GET /core/v1/turns`；重放不会重复调用模型。

### M7.4 Satellite 同源接入（代码与自动化完成，真实设备验收待完成）
- Core/Nginx 的 UTF-8 消息体限制已统一为 64 KB；Core 新增 12,000 个中文字符的 HTTP 回归测试。
- 新增 `CoreChatPanel.vue` 独立文本测试面板；原 Nestor 主面板和语音流程保持不变。
- 新增 `CoreApiClient`、`CoreBackendAdapter`，复用既有 `CorrelatedConversationCoordinator` 与 requestId 幂等交付管理器。
- Satellite Nginx 新增 `/core/`，保留 URI 并代理到 `192.168.0.2:8788`；没有修改 Caddy 网络或配置。
- Core Compose 支持 `CORE_ALLOWED_ORIGIN`；部署时必须精确设置为 `https://guifen.nidie.uk:9443`（不带尾斜杠）。
- 浏览器刷新后可按 principal 查询未完成轮次并查询原 requestId；不会自动重发不确定请求。
- Satellite CI run `49538428939` success，**329/329 tests**，architecture check、Vue type-check/build 通过。
- Satellite image publish run `49538428953` success；镜像 `ghcr.io/banmuxing/guifen-web-satellite:sha-fe39bc0`，Digest `sha256:fbbb6236429c2754a4a932269a5409403d944a657f3bdcd982de9c57cb423dc3`。
- 上述 Satellite 镜像尚未确认部署到 Unraid；M7.4 Core 镜像已部署并 healthy。真实浏览器配对、Cookie、登出、聊天与断线恢复尚未验收。


## 5. M8.1：设备授权的 Memory HTTP API

### 权限与迁移

- SQLite schema v9：`device_pairing_codes.scopes_json` 保存创建配对码时明确授予的权限快照。
- v9 迁移为旧配对码填入 dialogue-only 默认权限；已有 device token 的 scopes 不会被扩大。
- 默认配对仍为 `dialogue:read` + `dialogue:write`。
- 只有管理员使用 `device pair-code <principalId> "<deviceName>" --memory`，新设备才会获得 `memory:read` + `memory:write`。
- Memory API 每次请求均校验设备 Token、principal 归属和所需 scope；写操作还校验精确 HTTPS Origin，并有独立设备级限流。
- Memory actor 绑定已认证 device ID；不接受客户端提交 principalId 或 actor 身份。

### HTTP API

- `GET /core/v1/memories`：列表与当前版本。
- `GET /core/v1/memories/:memoryId`：详情和来源。
- `GET /core/v1/memories/search?q=...`：搜索已确认记忆。
- `POST /core/v1/memories`：从 principal 自己的一条真实 user dialogue message 来源，显式创建记忆。
- `POST /core/v1/memories/:memoryId/confirm`：确认待确认候选。
- `PATCH /core/v1/memories/:memoryId`：基于新的 user dialogue message 来源纠正记忆。
- `POST /core/v1/memories/:memoryId/retract`：撤回记忆。
- `DELETE /core/v1/memories/:memoryId`：通过独立 deletion ledger 执行删除抑制。

M8.1 只开放用户显式记住与管理流程；尚未实现自动记忆候选提取，因此模型输出不会自动写入 Memory。Sensitive/secret 正文不能通过该 API 保存。

### CI 与镜像

- Core CI run `49560410924`：206/206 tests、npm audit、Docker build、启动与持久化 Smoke Test 全部成功。
- Core publish run `49560410916`：成功。
- 镜像：`ghcr.io/banmuxing/guifen-core:sha-98f6eac7f969e54d7c778ec007c05e3682d1e786`
- Digest：`sha256:b0f6da51c830fa91672208ab3b6fa977cfc454e2dbb449910401ac0d8884ba4f`
- Satellite 代码未增加 Memory 管理界面；CoreChatPanel 仍是独立文本测试通道，正式语音链路仍走 Nestor。
- **历史状态已被 2026-12-15 的生产部署取代：** 当前 M8.1 镜像已部署到 Unraid，schema v9，容器 healthy。具体生产镜像与验收事实以本文开头的状态校正及 Core README 当前快照为准。


## 6. M8.2：Satellite Memory 图形管理

- `CoreApiClient` 新增 Memory 类型与列表、详情、搜索、显式记住、确认、纠正、撤回和删除调用。
- `CoreChatPanel.vue` 增加“记忆管理”页签；仅在设备拥有 `memory:read` scope 时显示。
- 只有已持久化的用户消息显示“记住这条”；保存前可修改内容、记忆类别和 ordinary/personal 隐私级别。
- 记忆页支持列表、搜索、候选确认、纠正、撤回和二次点击确认删除。
- 纠正操作必须选择一条已持久化的本人消息作为来源；没有来源时不允许提交。
- 默认 dialogue-only 设备不会显示 Memory 管理入口；必须通过带 `--memory` 的一次性配对码明确授权。
- Satellite CI run `49561900494`：331/331 tests，架构边界检查、TypeScript 与生产构建全部通过。
- Satellite Docker publish run `49561900217`：成功。
- 镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-541cd11`
- Digest：`sha256:cf1ae0baf519f572b4da356a44a850051ee9e07d584d0eaa11d23b5bc81bba00`
- 该界面仍位于独立 Core 文本测试面板；不代表 Satellite 主语音链路已切换到 Core。生产浏览器验收待部署后进行。

## 7. 尚未完成的验收

- Unraid 生产 Core 当前已运行 M8.1/schema v9 并 healthy；M8.2 Satellite Memory UI 的生产浏览器验收仍待确认。
- 尚未在真实浏览器/Unraid 上验收配对、Cookie、登出、设备撤销、Memory 图形管理、聊天和断线恢复。
- Core 面板目前是独立文本测试通道；Satellite ASR/TTS 仍走现有 Nestor 路径，尚未切换到 Core。
- 尚未进行多设备真实浏览器验收。
- 更完整的登录尝试与异常流量观测仍可后续加强；当前限流只保护配对和设备写入入口，且为单实例进程内状态。

Core M8.1 已在 Unraid 部署并 healthy，生产 principal 已建立；最近已知尚无设备配对，Identity v1 仍为 `review`。因此即使完成配对，发送消息也会按设计返回 `IDENTITY_NOT_ACTIVE`，不会调用模型；人格激活仍须由用户单独明确决定。

## 8. 部署边界

- Unraid 生产 Core 当前为 M8.1/schema v9；容器 healthy。
- 不要将本镜像直接替换当前 Unraid 容器。
- 生产环境已有一个 principal；最近已知尚无配对设备、配对码或设备 Token。
- 不修改 Caddy 网络；Satellite Nginx `/core/` 已在开发分支加入，但尚未部署到生产。未激活 Identity，未发送新的真实模型请求。
- 尚未创建 Memory 权限配对码；尚未进行真实浏览器 Memory API 验收。
