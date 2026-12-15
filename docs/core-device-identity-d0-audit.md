# Core 统一终端身份 D0 现状审计

状态：源码只读审计完成；尚未修改运行时代码；尚未进行生产环境写操作。
审计分支：`core/main`
审计范围：Core DeviceService、设备 HTTP 路由、SQLite schema/migrations、管理 CLI、Web Satellite API client 与本地终端 ID。
关联设计：
- `docs/unified-device-identity-and-pairing.md`
- `docs/device-registration-pairing-protocol-v1.md`

> 本文只描述审计分支中实际可见的源码与测试。源码测试存在不等于本轮重新运行过测试；生产部署状态必须另行核验。

## 1. 结论摘要

Core 已有可复用的设备配对与认证基础，不需要重写：

- 本地管理员通过 TTY CLI 为指定 principal 创建一次性配对码。
- 配对码 5 分钟有效，使用 24 随机字节生成，数据库只保存 SHA-256。
- 配对码在 SQLite `BEGIN IMMEDIATE` 事务内一次性消费，并创建 Core device ID 与设备 Token。
- 设备 Token 使用 32 随机字节，数据库只保存 SHA-256。
- 设备记录绑定 principal，Scopes 服务端校验，默认仅 dialogue read/write；Memory 权限需管理员显式选择。
- Web 凭据通过 Secure、HttpOnly、SameSite=Strict Cookie 交付。
- 已有 Origin 检查、配对尝试限流、凭据日志脱敏、设备撤销和审计事件。

但当前实现是**管理员预先发码、终端凭码完成配对**的简单流程，不是新协议草案中描述的“终端先注册申请、Core 展示请求上下文、管理员审批、终端领取凭据”的完整注册状态机。

当前缺口集中在：稳定 terminalId 未进入 Core 配对协议；设备身份和凭据记录仍合并；管理 CLI 发码与设备实际身份之间没有绑定；登出目前会撤销整台设备；限流在反向代理部署下需要进一步核验。

## 2. 已有能力（可保留）

### 2.1 设备与主体

- `principals` 是主体隔离根。
- `device_tokens` 当前同时承载 Core device ID、principal、设备名、Scopes、Token hash、创建/最近使用/过期/撤销时间。
- 每台设备由 Core 生成 UUID；客户端不能指定 Core device ID。
- 设备列表和撤销均以 principalId + deviceId 联合约束，跨 principal 撤销会失败。
- 设备事件表 `device_events` 记录主体创建、配对码创建、配对和撤销事件。

### 2.2 配对码

- 管理员必须在交互式 TTY 中明确确认后才能创建配对码。
- 配对码由 `randomBytes(24).toString("base64url")` 生成，当前编码长度为 32 字符。
- TTL 为 5 分钟。
- 数据库保存 SHA-256，不保存明文配对码。
- `used_at` 与凭据创建在同一个 SQLite immediate transaction 中完成，重复消费失败。
- 配对码创建时绑定 principal、设备名和 Scopes。
- CLI 仅显示一次明文配对码；事件 metadata 记录配对码 ID、设备名、Scopes、过期时间，不记录秘密码。

### 2.3 设备凭据

- Token 由 32 随机字节生成，base64url 长度 43。
- 数据库只保存 Token SHA-256。
- 认证时按 hash 查找，并校验 revoked_at 与 expires_at。
- 默认 Token TTL 为 365 天。
- 撤销更新设备记录并写审计事件；后续认证立即失败。

### 2.4 Web Cookie 与请求防护

- Cookie 名称：`__Secure-guifen_core`。
- Path：`/core/`。
- 属性：HttpOnly、Secure、SameSite=Strict。
- Token 不在 pair JSON 响应中返回。
- Cookie 名称重复时拒绝认证，避免歧义凭据选择。
- 配对要求配置 HTTPS allowedOrigin，并严格匹配请求 Origin。
- 配对码请求体限制 4 KiB；配对码格式固定为 32 个 base64url 字符。
- Fastify logger 对 Cookie、Set-Cookie 和 pairingCode 字段做脱敏。
- Core 使用 `trustProxy: false`，不直接信任任意 X-Forwarded-For。

### 2.5 权限

- 默认 scopes：`dialogue:read`、`dialogue:write`。
- Memory scopes 只能通过管理员 CLI 的 `--memory` 显式授予。
- scopes 在服务端校验，Memory 写必须包含 Memory 读。
- 现有 v9 migration 只为配对码增加 scopes_json，旧配对码默认 dialogue-only。

## 3. 当前配对协议（真实代码行为）

1. 管理员在 Unraid Core 容器内运行 CLI，指定 principal、设备名称和可选 Memory scopes。
2. CLI 交互确认后，Core 生成 5 分钟一次性配对码。
3. 管理员把配对码交给目标浏览器。
4. 浏览器调用 `POST /core/v1/pair`，当前请求体只有 `pairingCode` 与可选 `deviceName`。
5. Core 校验 Origin 和限流后消费配对码，创建设备 Token。
6. Core 设置 HttpOnly Cookie，响应只返回公开设备信息。
7. 后续浏览器请求使用 Cookie 认证。

这套方式适合当前单管理员、Web Satellite 首个终端的局域网/受控配对场景，可以作为 v1 的兼容起点；它尚未满足多平台统一注册协议。

## 4. 发现的差距与风险

### D0-01：稳定 terminalId 没有进入 Core 配对流程（高优先级）

Web Satellite 的 `src/utils/deviceIdentity.ts` 会在 localStorage 中生成 `guifen-web-<uuid>`，但当前 CoreApiClient.pair() 只提交 pairingCode 和 deviceName。Core 的设备表也没有 terminalId、terminalType、platform、clientVersion 或 capability metadata。

结果：
- Nestor/Satellite 本地 terminalId 与 Core deviceId 没有映射。
- 清理浏览器数据后可能创建新的本地 ID，但 Core 无法识别这是新终端还是已知终端恢复。
- 未来原生客户端和硬件不能使用同一套可验证的终端声明契约。

建议：新增字段必须作为不可信终端声明处理；Core 在配对成功时绑定，不得把 terminalId 当凭据。

### D0-02：客户端可以覆盖管理员预先指定的设备名（中高优先级）

管理员创建配对码时已绑定 deviceName，但 `POST /pair` 接受可选 deviceName，并在 DeviceService.consumePairingCode() 中优先使用客户端传入值。

结果：最终设备显示名称不一定是管理员在发码时确认的名称。名称不是安全凭据，但会削弱批准上下文与审计可读性。

建议：统一协议应明确名称来源。初期可移除客户端覆盖能力，或将客户端名称作为 untrusted proposedName 单独存储；管理员确认的 displayName 不应被静默覆盖。

### D0-03：当前 logout 会撤销整个设备，而不只是清除浏览器会话（高优先级设计决策）

`POST /core/v1/logout` 调用 `revokeAuthenticatedDevice()`，将当前 device_tokens.revoked_at 写入数据库，然后清除 Cookie。测试也明确断言旧 Cookie 后续返回 401。

这不是普通“退出当前浏览器会话”，而是“当前设备自助撤销”。当前模型没有独立 session/credential 层，因此这一行为能确保旧凭据立即失效，但会让该设备重新使用时必须重新配对。

建议：v1 先保留现有安全语义并在 UI 明确显示“解除此设备配对/撤销此设备”，不要误称普通登出。若未来需要多个会话或仅清除本地浏览器登录状态，再引入独立 session 层和明确的 session revoke，不应把 logout 语义悄悄改弱。

### D0-04：限流是进程内存状态，且按 Core 看到的 request.ip 限制（中优先级）

当前 PairingRateLimiter 在 registerDeviceRoutes() 中创建 Map，限制每个 request.ip 每 5 分钟 20 次；最多追踪 1024 个来源。Core trustProxy=false。

在 Satellite Nginx 反向代理之后，Core 看到的直接 peer 可能是代理容器/主机地址，而不是终端真实地址。若多个浏览器共用同一代理来源，限流可能变成共享额度；Core 重启后计数会重置。

建议：不要直接打开 trustProxy 或信任客户端 X-Forwarded-For。先确认实际网络拓扑与 Core 看到的 peer；再决定使用受信任代理链配置、按配对申请/配对码 hash 维度的数据库限流，或组合策略。配对码高熵降低猜测风险，但不替代限流。

### D0-05：设备身份与长期凭据共用 device_tokens 一行（中优先级）

当前 device_tokens 的 id 同时充当 Core deviceId，token_hash 是唯一长期凭据。一个设备无法自然表达多凭据轮换、多个平台会话或密钥绑定凭据。

建议：第一阶段不必为了抽象而立即拆表。先加入 terminal metadata 与明确身份绑定；当需要凭据轮换/多凭据/DPoP 时，再增量增加 device_credentials 或 session 表。迁移必须保留现有 deviceId、principal、scopes、撤销状态和审计历史。

### D0-06：当前流程没有注册申请/审批状态机（中优先级，按平台分阶段）

当前管理员先创建配对码，终端随后提交配对码；不存在 registrationId、pending_approval、denied、approved、polling 或跨设备批准页面。

建议：
- Web Satellite v1 先兼容现有“管理员本地发码 + 浏览器提交”的受控流程，同时增加协议版本和 terminalId 声明。
- 受限硬件未来确实需要用户码/设备码流程时，再借鉴 RFC 8628 的授权状态机，并按 RFC 10027 缓解跨设备钓鱼。
- 不为当前 Web 场景先建完整 OAuth/OIDC 授权服务器或管理 Web 门户。

### D0-07：设备审计尚未覆盖完整生命周期（中优先级）

现有事件覆盖 principal_created、pairing_code_created、paired、revoked、expired（schema 允许 expired，但当前代码中需继续核对是否有过期清理事件写入）。尚无 terminal registration、metadata change、credential rotation/recovery、scope change 等事件。

建议：每增加一个生命周期动作，同一 SQLite 事务中写状态变化和审计事件；禁止在 metadata 中记录明文配对码、Token 或 Cookie。

## 5. 建议的最小演进路线

### D1：协议兼容扩展（先不拆表）

- 定义统一的 TerminalRegistration 声明类型：protocolVersion、terminalId、terminalType、displayName、platform、clientVersion、capabilities。
- 在现有 `POST /core/v1/pair` 中接受并严格校验协议版本和 terminalId；旧客户端兼容策略单独确定，不允许默默接受无版本字段的未知终端。
- 现有管理员 CLI 发码仍是授权来源，Scopes 继续由 Core 端创建配对码时绑定，客户端请求不能扩大。
- 配对成功时把 terminalId 和元数据写入 Core 设备记录；为旧设备提供显式 legacy/unknown 元数据，不伪造 terminalId。
- 设备名称不允许客户端静默覆盖管理员已批准名称。
- 增加 terminalId 冲突/重复配对的明确策略与测试。

### D2：设备生命周期管理

- 明确设备撤销、当前设备自助解除配对、凭据轮换和丢失恢复的不同操作。
- 为元数据变更、Scope 变更、恢复、轮换增加审计事件。
- 提供只读设备详情与可撤销管理命令；高风险权限仍需单独审批。

### D3：平台适配与增强认证

- Web 继续使用 HttpOnly Cookie。
- Windows/Android 使用 OS 安全凭据存储。
- 硬件按能力评估安全元件和密钥绑定；DPoP 不是 v1 强制项。
- 受限硬件需要跨设备授权时再加入 RFC 8628 风格流程，并完成 RFC 10027 威胁缓解。

## 6. D0 暂不做的事

- 不修改数据库 schema。
- 不改变现有 pair/logout API 行为。
- 不调整 Caddy、Nginx 或 Unraid Compose。
- 不切换 Nestor 语音链路。
- 不新增 OAuth/OIDC/DPoP 依赖。
- 不部署新镜像或触碰生产数据库。

## 7. 下一阶段实现前的测试要求

- terminalId 格式、长度、重复和冲突策略。
- 未知/不支持 protocolVersion 的拒绝行为。
- 客户端不能扩大 scopes 或覆盖管理员批准的设备名称。
- 配对码过期、重复消费、并发消费和 principal 绑定。
- 凭据哈希存储、日志脱敏、Cookie 安全属性。
- 设备撤销即时生效；当前 logout 自助撤销语义有明确测试。
- 代理部署下限流行为验证，不能信任伪造 X-Forwarded-For。
- 旧 schema 与旧设备兼容迁移测试。
- 跨 principal 隔离、设备恢复与审计完整性。

## 8. 源码索引

- `core-service/src/device/device.service.ts`
- `core-service/src/device/device.routes.ts`
- `core-service/src/device/device.migrations.ts`
- `core-service/src/database.ts`
- `core-service/src/app.ts`
- `core-service/src/admin.ts`
- `core-service/tests/device.service.test.ts`
- `core-service/tests/device.routes.test.ts`
- `src/core/CoreApiClient.ts`
- `src/utils/deviceIdentity.ts`
- `src/components/CoreChatPanel.vue`

## 9. 外部标准参考

- RFC 8628 — OAuth 2.0 Device Authorization Grant: https://www.rfc-editor.org/rfc/rfc8628
- RFC 10027 / BCP 247 — Best Current Practice for Security of Cross-Device Flows: https://www.rfc-editor.org/rfc/rfc10027
- RFC 9449 — OAuth 2.0 Demonstrating Proof of Possession (DPoP): https://www.rfc-editor.org/rfc/rfc9449
- OWASP Session Management Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
- OWASP REST Security Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html
