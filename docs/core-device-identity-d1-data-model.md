# D1 统一终端身份数据模型与迁移方案

状态：设计方案；尚未修改运行时代码、数据库或生产环境。
所属分支：`core/main`
前置审计：[D0 源码审计](./core-device-identity-d0-audit.md)
关联协议：[统一终端注册与配对协议 v1](./device-registration-pairing-protocol-v1.md)

## 1. D1 目标与边界

D1 只解决现有 Core 设备模型如何以最小风险承载统一终端身份，不在本阶段实现完整注册审批门户、OAuth/OIDC、DPoP、多凭据或多会话。

必须保持：
- 现有 `principals` 隔离边界和 Core 生成的 `device_tokens.id`（Core deviceId）不变。
- 现有 Token 哈希、Scopes、撤销语义、Cookie 安全属性和设备审计历史不丢失。
- 旧设备和旧客户端可按明确的 legacy 路径继续工作；不得伪造 terminalId。
- terminalId 是终端声明的稳定逻辑标识，不是认证凭据，也不能替代 Token/Cookie。
- 配对码仍由管理员 TTY CLI 创建；Scopes 与设备显示名称仍由 Core 侧预先确定。
- 先完成兼容设计和迁移测试，再决定 runtime implementation；本文件本身不授权生产变更。

## 2. D0 核对后的现有结构

当前迁移序列严格连续为 v1–v9。迁移按版本升序执行，每个迁移及其 schema_migrations 记录在同一个 SQLite transaction 中；已应用版本的 migration name 必须完全匹配；数据库版本高于当前代码会 fail closed。

当前 v8 建立：
- `device_pairing_codes`：一次性配对码 hash、principal、管理员指定设备名、有效期、消费时间和创建者。
- `device_tokens`：Core deviceId、principal、设备名、Token hash、Scopes、创建/最近使用/过期/撤销时间。
- `device_events`：设备生命周期审计事件。

v9 只为 pairing code 增加 scopes_json，旧记录默认 dialogue-only。设备身份与长期凭据目前共用 `device_tokens` 一行；D1 不拆表。

## 3. 建议的数据模型（最小增量）

### 3.1 保留现有表，不创建平行设备表

D1 建议通过一个新的 v10 migration 扩展 `device_tokens`，不重命名或重建现有表：

| 字段 | 类型/约束建议 | 含义 |
|---|---|---|
| `terminal_id` | TEXT NULL | 客户端声明的稳定逻辑终端 ID；旧记录为 NULL |
| `protocol_version` | INTEGER NULL | 成功配对时协商的协议主版本；旧记录为 NULL，代表 legacy/unknown |
| `terminal_type` | TEXT NULL | 例如 web、windows、android、hardware；受长度/字符集约束 |
| `platform` | TEXT NULL | 平台/运行环境声明；不作为安全证明 |
| `client_version` | TEXT NULL | 客户端版本声明 |
| `capabilities_json` | TEXT NULL | 客户端能力声明 JSON；只用于展示/诊断，不映射成 scopes |

字段保持可空，是为了避免为历史设备编造身份数据。新协议配对成功后写入完整且经过格式校验的声明；旧协议配对或旧设备保持 NULL。

**不使用部分唯一索引。** 初稿曾建议：
`UNIQUE(principal_id, terminal_id) WHERE terminal_id IS NOT NULL AND revoked_at IS NULL`

源码交叉审查发现，当前设备过期只在认证查询中判定（`expires_at > now`），不会自动写入 `revoked_at`；设备列表也只是展示 expired 状态。上述索引会把已过期但未撤销的记录继续视为占用者，导致过期设备无法用相同 terminalId 重新配对。这与“过期后允许重新配对”的协议语义冲突。

改为以下方案：
- 为 `(principal_id, terminal_id, revoked_at, expires_at)` 建立**普通非唯一查询索引**，仅用于快速定位候选记录。
- 索引名称固定为 `device_tokens_principal_terminal_active`，便于迁移测试、运维检查和后续一致维护。
- 在现有 `BEGIN IMMEDIATE` 配对事务中，检查同一 principal 下是否存在 `terminal_id = ? AND revoked_at IS NULL AND expires_at > now` 的记录；存在则拒绝。
- 当前时间戳必须在成功取得 `BEGIN IMMEDIATE` 写锁之后、执行冲突查询之前生成，不能沿用等待锁之前生成的时间值，否则长时间等待可能把刚过期的记录误判为仍有效。
- SQLite 的 `BEGIN IMMEDIATE` 在执行检查前取得写事务锁，两个并发配对不能同时通过检查并插入，因此该事务内检查是并发安全的；必须保留自动化并发测试。
- 已撤销或已过期记录不阻止重新配对；不需要把过期设备改写为 revoked，也不需要新增身份释放字段。
- 该索引不是身份认证机制。不同 principal 可以各自注册相同 terminalId，保持主体隔离。

不要对 terminalId 做全局唯一约束；不要把 IP、User-Agent、设备名称、能力声明纳入唯一身份判断。

### 3.2 不在 v10 增加独立 credentials / sessions / registrations 表

目前每个设备只有一个长期随机 Token，且 Web 使用 HttpOnly Cookie。没有多个凭据轮换、多个会话或 DPoP 密钥的运行需求。现在拆表会扩大迁移与服务层改造范围，却不能立刻解决当前 terminalId 缺口。

当确实需要以下能力时，再单独设计后续 migration：
- 一台设备多凭据或凭据轮换；
- 同一设备多个独立会话及普通 logout；
- DPoP/硬件密钥绑定；
- 设备恢复流程需要独立 credential 状态。

未来拆分必须保留既有 deviceId、principal、Scopes、撤销结果与审计关系。

## 4. 配对协议与兼容策略

### 4.1 新协议请求

新客户端在现有 `POST /core/v1/pair` 请求中声明：
- `protocolVersion`：当前 v1 使用整数 1；
- `terminalId`：客户端生成的稳定随机 ID，建议 UUID 或带平台前缀的受限字符串；
- `terminalType`、`platform`、`clientVersion`；
- `capabilities`：可选的白名单字符串数组，仅声明能力。

所有字段都视为不可信输入。Core 校验版本、长度、格式、枚举和总 payload 大小；未知主版本拒绝，不猜测兼容。能力声明不得生成或扩大 scopes。

Core 在消费有效配对码的同一 `BEGIN IMMEDIATE` 事务内：
1. 校验配对码仍有效且未使用；
2. 校验终端声明；
3. 检查该 principal 下是否已有相同 terminalId 的活动设备；
4. 原子消费配对码；
5. 由 Core 生成新的 deviceId 和随机 Token；
6. 写入 terminal metadata、原有 scopes 和设备记录；
7. 写入 paired 审计事件，记录 protocolVersion、terminalId（非秘密）、terminalType 和 scopes；
8. 提交事务后才向 Web 设置 HttpOnly Cookie。

任何步骤失败都回滚，不留下“配对码已消费但设备未创建”的半状态。

### 4.2 旧客户端与历史设备

兼容分两类：
- **历史设备记录**：迁移后 terminal_id/protocol_version 等字段为 NULL，仍按现有 Token 认证，不强制重新配对。
- **旧客户端新配对**：在过渡期允许请求不带协议字段，按 legacy 路径配对，字段保持 NULL；新客户端必须明确发送 protocolVersion=1 和 terminalId。

legacy 路径应有明确的代码分支、测试和可观测标记，不得把缺失字段伪装成 v1。可在未来版本设定停止 legacy 新配对的时间，但不能在 D1 无通知地移除。

### 4.3 设备名称权威

管理员创建配对码时指定的 deviceName 是 Core 端已批准名称。客户端传来的 deviceName 不得覆盖它。

源码审查确认当前 `consumePairingCode(pairingCode, deviceNameInput)` 会优先采用客户端名称，路由也会把请求体中的 `deviceName` 传入 service。这是现有行为，不是已经实现的安全约束。实现时必须修改 service 与 route：配对始终采用 pairing code 数据库中的管理员名称；为兼容旧客户端，请求 schema 可在过渡期接受旧 `deviceName` 字段，但服务端忽略它，新客户端不再发送该字段。若后续需要用户自定义名称，应设计独立的受保护 metadata update API，并写审计事件。

### 4.4 terminalId 冲突与恢复

- 同一 principal 下存在相同 terminalId 且 `revoked_at IS NULL`、`expires_at > now` 的设备：拒绝新配对，返回稳定、不过度泄露信息的冲突错误；不得静默覆盖或自动撤销旧设备。
- 原设备已撤销或已过期：允许同一 terminalId 重新配对，创建新的 Core deviceId，并保留旧记录与既有撤销/过期事实。
- 冲突检查必须位于消费配对码之前；冲突时事务回滚，配对码仍未消费。
- 浏览器清除站点数据导致生成新 terminalId：视为新的逻辑终端；不根据 IP/UA 猜测旧身份。
- 用户复制浏览器 profile/存储导致 terminalId 克隆：冲突检测只能发现重复声明，不能证明哪一个是真实设备。后续可通过管理员撤销旧设备、重新配对或密钥绑定增强解决。
- terminalId 不作为秘密，不放入 URL，不作为单独授权因子。

## 5. Migration v10 设计约束

建议 migration 名称：`device_terminal_identity_metadata`。

迁移仅做：
1. 对 `device_tokens` 增加上述 nullable 列；
2. 创建 `(principal_id, terminal_id, revoked_at, expires_at)` 普通非唯一索引；
3. 不更新旧行，不生成 terminalId，不更改 token_hash/scopes/revoked_at/created_at；
4. 不修改 `device_pairing_codes` 结构；
5. 不删除或重写任何 `device_events`；
6. 在 schema_migrations 中登记 v10（由现有 runner 自动完成）。

迁移实现前必须验证当前 better-sqlite3 / SQLite 版本支持所需 ALTER TABLE 与普通非唯一复合索引语法，并通过 pragma_index_list / pragma_index_info 断言索引不是 UNIQUE。若需增加 CHECK 约束而 SQLite 不能安全地通过简单 ALTER 添加，应在服务层校验，不为此重建整张设备表。

迁移回滚策略：项目当前 migration runner 没有 down migration。不要尝试运行时自动降级；通过备份恢复处理失败升级。migration 必须是单事务、可重复启动且失败整体回滚。

## 6. 需要同步的代码边界（实现阶段，不属于本设计提交）

实现 v10 时预计需更新：
- `core-service/src/device/device.migrations.ts`：新增 v10 migration。
- `core-service/src/database.ts`：注册 v10。
- `core-service/src/device/device.service.ts`：DeviceRecord、row mapping、查询、配对事务和冲突错误。
- `core-service/src/device/device.routes.ts`：请求 schema、版本/字段校验、legacy 分支、错误映射。当前 schema 使用 `additionalProperties: false`，必须显式增加协议字段；过渡期保留旧 `deviceName` 输入以免旧客户端因 schema 被拒绝，但路由/service 必须忽略客户端名称覆盖。
- `core-service/src/admin.ts`：`assertDeviceSchemaV9` 与相关提示/usage 必须更新为 v10；设备列表可展示 terminalId/protocol，但不输出任何凭据。
- Satellite `src/core/CoreApiClient.ts` 与 `CoreChatPanel.vue`：配对时发送 terminalId 和 protocolVersion；沿用现有本地稳定 terminalId，但不把它当认证凭据。
- 当前 `DeviceService.consumePairingCode` 在进入 `BEGIN IMMEDIATE` 前生成 `now`；新增 terminalId 冲突判断时，必须在取得写锁后重新生成当前时间，再做 expires_at 判断。
- 当前路由测试尚未覆盖客户端 deviceName 覆盖管理员名称的回归场景；必须新增 service 与 HTTP route 两层测试。
- 相关 API 契约文档与 README。

不改 Caddy、Nginx 路由、Nestor 语音链路、模型供应商、Memory schema 或人格激活状态。

## 7. D1 测试矩阵（实现前必须转成自动化测试）

### Migration / compatibility
- v9 数据库升级至 v10 后，旧设备记录字段均为 NULL，原有 deviceId/principal/scopes/token hash/时间/撤销状态不变。
- 真实 v7 → v10 与 v9 → v10 升级成功；外键检查无错误。
- migration 重复启动不重复执行；失败时 schema 与 schema_migrations 记录一起回滚。
- schema_migrations 名称不匹配、版本缺口、数据库版本高于代码仍 fail closed。
- 旧 Token 在升级前后都能认证；旧撤销 Token 仍然失败。

### Pairing / protocol
- protocolVersion=1 + 合法 terminalId 成功绑定；响应不泄露 Token/principalId。
- terminalId 缺失的旧客户端走显式 legacy 路径，字段保持 NULL。
- 未知/不支持协议版本拒绝，且不消费 pairing code。
- 非法 terminalId、超长元数据、未知 terminalType/capabilities 项拒绝。
- 客户端 deviceName 不覆盖管理员预设名称。
- 客户端声明的 capabilities 不改变 scopes。

### Identity uniqueness / concurrency
- 同一 principal 同一 terminalId 的第二次活动配对失败，配对码保持未消费。
- 传入恶意或不同的客户端 deviceName 时，最终设备名仍与管理员创建配对码时指定的名称完全一致。
- 不同 principal 可以分别使用相同 terminalId。
- 撤销原设备后允许同一 terminalId 重新配对，新旧 deviceId 不同，旧 Token 仍失效。
- 原设备 Token 到期但未撤销时，允许同一 terminalId 重新配对；旧设备记录保持未撤销且仍可在列表中显示 expired。
- 两个不同配对码并发注册相同 terminalId，只能一个成功；另一个完整回滚且配对码仍未消费。
- terminalId 冲突检查必须先于配对码 used_at 更新；冲突不能消耗配对码。
- 并发消费同一 pairing code 仍只能成功一次。
- principal 之间不能查询、覆盖或撤销彼此设备。

### Audit / security regression
- paired 事件记录协议版本与非秘密终端元数据。
- 审计、日志和 API 响应不包含明文 pairing code、Token 或 Cookie。
- Cookie 的 Secure/HttpOnly/SameSite/Path 与 Origin 检查保持不变。
- revoke/logout 当前强撤销语义保持不变。
- 限流仍不信任任意 X-Forwarded-For；代理限流专项测试继续单独跟踪。

## 8. D1 完成门槛

只有在以下条件全部满足后，才可进入 runtime implementation：
- 用户确认本方案中的终端 ID、旧客户端兼容、冲突和名称权威策略；
- v10 migration 与旧数据库升级策略经过代码级验证；
- 上述测试矩阵转为具体测试用例；
- 实现范围仍限于 Core + Web Satellite，不引入新服务或数据库；
- CI、容器构建、启动/持久化 Smoke Test 全部通过。

D1 设计文档提交不等于批准运行时代码实现，更不等于批准生产数据库迁移或部署。
