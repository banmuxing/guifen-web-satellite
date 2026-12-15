# Core M7.1：principal 与设备配对基础实现记录

> 状态：M7.1 第一版已实现并通过 CI/GHCR；尚未开放任何 HTTP 配对或聊天路由。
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

### 本地 CLI
- `node dist/src/admin.js principal list`
- `node dist/src/admin.js principal create`
- `node dist/src/admin.js device list <principalId>`
- `node dist/src/admin.js device pair-code <principalId> "<deviceName>"`
- `node dist/src/admin.js device revoke <principalId> <deviceId>`

写操作要求交互式 TTY 和二次确认。CLI 不自动迁移数据库；设备管理要求 schema v8。配对码一次性显示，管理员应直接在受信任设备上输入，不要发到群聊或写入文档。

## 2. 验收

- 最新代码提交：`755f3f4fe4b2f81419d20a993eac53d31d785547`
- Core CI：run `49532989403` success，187/187 tests。
- npm audit：0 vulnerabilities。
- Docker build、容器启动与持久化 Smoke Test：success。
- GHCR publish：run `49532989932` success。
- 镜像：`ghcr.io/banmuxing/guifen-core:sha-755f3f4fe4b2f81419d20a993eac53d31d785547`
- Digest：`sha256:a44bb64cb3a0a75a1f981fc488b0cc680fb1ef09db4c951e305dbcde93f69fb4`

## 3. 尚未实现

- Fastify HTTP pairing/logout/me routes。
- Cookie 插件、Origin/CSRF 检查、API 限流。
- HTTP conversation/chat/history routes。
- Satellite Nginx `/core/` 反向代理和前端配对/聊天 UI。
- 设备 Token 的 HTTP Cookie 交付和浏览器端验证。
- 真实用户认证和多设备真实浏览器验收。

因此当前不能通过浏览器配对或使用 Core HTTP 聊天。DeviceService 是内部基础能力，不是已开放的 API。

## 4. 部署边界

- Unraid 生产 Core 数据库仍为 v3；v4–v8 尚未迁移。
- 不要将本镜像直接替换当前 Unraid 容器。
- 尚未创建任何生产 principal、配对码或设备 Token。
- 不修改 Caddy 网络，不修改 Satellite Nginx，不激活 Identity，不发送真实模型请求。
- 生产迁移仍需 SQLite + deletion ledger 双文件备份、恢复演练和用户明确确认。
