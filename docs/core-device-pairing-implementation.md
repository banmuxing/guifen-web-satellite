# Core M7.1：principal 与设备配对基础实现记录

> 状态：M7.1–M7.3 Core 端已实现；M7.4 Satellite 同源代理与独立文本测试面板已完成代码集成，尚待真实浏览器与 Unraid 验收。
> 分支：`feature/core-1.0`

## 1. 已实现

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
- 固定权限只有 `dialogue:read` 和 `dialogue:write`；不包含 Memory、Identity、Model 配置或工具执行权限。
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
- `node dist/src/admin.js device pair-code <principalId> "<deviceName>"`
- `node dist/src/admin.js device revoke <principalId> <deviceId>`

写操作要求交互式 TTY 和二次确认。CLI 不自动迁移数据库；设备管理要求 schema v8。配对码一次性显示，管理员应直接在受信任设备上输入，不要发到群聊或写入文档。

## 2. 验收

- 最新代码提交：`755f3f4fe4b2f81419d20a993eac53d31d785547`
- Core CI：run `49534081544` success，194/194 tests（含配对 Cookie、Origin、登出、重复 Cookie 和限流测试）。
- npm audit：0 vulnerabilities。
- Docker build、容器启动与持久化 Smoke Test：success。
- GHCR publish：run `49534225828` success。
- M7.1 镜像：`ghcr.io/banmuxing/guifen-core:sha-755f3f4fe4b2f81419d20a993eac53d31d785547`，Digest：`sha256:a44bb64cb3a0a75a1f981fc488b0cc680fb1ef09db4c951e305dbcde93f69fb4`。
- M7.2 配对路由镜像：`ghcr.io/banmuxing/guifen-core:sha-704c6b8f6e44d6542d2acd1f73d13f2cc643fbda`，Digest `sha256:c3c07cc1e3fcc622f7ce654dbf877eb3e0c01f4c3ad5566608d27b591db305aa`。
- M7.3 最新代码：`33bc80c4a2692824fa9fce9781d256c41a502790`；CI run `49535213663` success，200/200 tests；GHCR publish run `49535213608` success。
- M7.3 Core 镜像：`ghcr.io/banmuxing/guifen-core:sha-c3699418b8d0904db9efce356ff33ddb4d75b06b`；Digest `sha256:c51a642d89349c09fbf640af1e589746f1a245d7d47ada5506512db7275d3ffa`。该版本还包含按 principal 查询未完成轮次的 `GET /core/v1/turns`，支持浏览器刷新后的恢复。

### M7.4 Satellite 同源接入（代码集成完成，待实机验收）
- 新增 `CoreChatPanel.vue` 独立文本测试面板；原 Nestor 主面板和语音流程保持不变。
- 新增 `CoreApiClient`、`CoreBackendAdapter`，复用既有 `CorrelatedConversationCoordinator` 和 requestId 幂等/状态恢复管理器。
- Satellite Nginx 新增 `/core/`，保留 URI 并代理到 `192.168.0.2:8788`；没有修改 Caddy 网络或配置。
- Core Compose 新增 `CORE_ALLOWED_ORIGIN`，部署时必须精确设置为 `https://guifen.nidie.uk:9443`（不带尾斜杠）。
- Satellite CI run `49537043654` success，329/329 tests，architecture check 和 Vue type-check/build 通过。
- Satellite image publish run `49537043677` success；镜像 `ghcr.io/banmuxing/guifen-web-satellite:feature-core-1.0` / `sha-ef3c827`，Digest `sha256:7ebdf1b3ce785c9d6eb02949165f31befd7c6d4efb17cd489af83e392b1c4792`。
- 此镜像尚未部署到 Unraid；Core API 也尚未做真实浏览器配对/聊天验收。

## 3. 尚未完成的验收

- Unraid 生产数据库仍是旧 schema；尚未备份、恢复演练或迁移 v8。
- 尚未在真实浏览器/Unraid 上验收配对、Cookie、登出、聊天和断线恢复。
- Core 面板目前是独立文本测试通道；Satellite ASR/TTS 仍走现有 Nestor 路径，尚未切换到 Core。
- Satellite Nginx `/core/` 反向代理和前端配对/聊天 UI。
- Satellite Nginx `/core/` 反向代理和前端配对/聊天 UI。
- 浏览器端真实设备配对、Cookie 刷新/退出和多设备真实浏览器验收。
- 更完整的登录尝试与异常流量观测；当前限流只保护配对入口，且为单实例进程内状态。

因此当前可以在测试环境完成配对、查看当前设备和登出，但尚不能通过浏览器创建会话或聊天。

## 4. 部署边界

- Unraid 生产 Core 数据库仍为 v3；v4–v8 尚未迁移。
- 不要将本镜像直接替换当前 Unraid 容器。
- 尚未创建任何生产 principal、配对码或设备 Token。
- 不修改 Caddy 网络，不修改 Satellite Nginx，不激活 Identity，不发送真实模型请求。
- 生产迁移仍需 SQLite + deletion ledger 双文件备份、恢复演练和用户明确确认。
