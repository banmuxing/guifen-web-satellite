# D1.5 统一终端身份实施前测试计划

状态：测试计划持续更新；D2.1 runtime 已在独立 Draft PR 分支实施，D2.2 正在补充真实并发与锁等待边界测试。生产环境尚未修改。
所属分支：`core/main`
前置设计：[D1 数据模型与迁移方案](./core-device-identity-d1-data-model.md)
前置审计：[D0 设备身份源码审计](./core-device-identity-d0-audit.md)

## 1. 本阶段结论与范围

D1.5 将 D1 的原则转成可执行的自动化验收清单。此阶段只确认测试结构、fixture、断言和实施顺序；不实现 v10 migration，不改变 HTTP API，不修改 Satellite 客户端，不运行生产数据库迁移。

源码复核确认：
- Core migration runner 已有连续版本、迁移名称一致性、事务回滚、重复启动、版本超前和版本缺口测试；当前主迁移为 v9。
- 已有 `core-service/tests/migrations.test.ts`，其中包含真实 v7 → v9 升级测试，可在原测试结构上扩展为 v7 → v10，不必另造迁移测试框架。
- 已有 `device.service.test.ts` 和 `device.routes.test.ts`，但尚未覆盖 terminalId、协议版本、过期 terminalId 重配、终端冲突并发和恶意 deviceName 覆盖等 D1 新行为。
- 当前 `DeviceService.consumePairingCode` 在进入 `BEGIN IMMEDIATE` 前生成 `now`；v10 实现必须把配对码过期判断、terminalId 冲突判断所用的时间统一改为取得写锁后的时间。
- 当前 `CoreApiClient.pair()` 只发送 `pairingCode` 与 `deviceName`；`CoreChatPanel` 也未将 `deviceIdentity.ts` 生成的稳定 ID 交给 Core。现有终端 ID 为 localStorage 中的 `guifen-web-<uuid>`，不能据此宣称已完成 Core 设备绑定。
- 当前配对路由允许请求体携带 `deviceName`，service 会采用客户端名称覆盖管理员预设名称。必须在 service 层消除覆盖，而不是只依赖前端不发送该字段。

本阶段不改变以下既有边界：不动 Caddy/Nginx/Nestor 语音链路；不增加服务、数据库或消息总线；不扩大默认 scopes；不把终端 capabilities 映射为授权；不自动激活人格。

## 2. 测试文件与职责

| 测试文件 | 负责范围 | D1.5 结论 |
|---|---|---|
| `core-service/tests/migrations.test.ts` | v7/v9 升级、v10 migration 原子性、重复启动、版本保护 | 扩展现有测试，不新建迁移框架 |
| `core-service/tests/device.service.test.ts` | 服务层输入验证、legacy/v1 配对、principal 隔离、过期/撤销/冲突、并发 | 增加 service 行为测试 |
| `core-service/tests/device.routes.test.ts` | HTTP schema、错误码、Cookie、Origin、名称权威、响应脱敏 | 增加 API 回归测试 |
| Satellite 客户端测试 | 终端 ID 持久化、请求 payload、协议字段、旧数据兼容 | 先确认现有测试工具和覆盖，再补最小测试 |
| CI | build、完整测试、Docker 构建和 smoke | 只在 runtime PR 阶段执行；本文件提交不代表 CI 已运行 |

## 2.1 D2.1 已落地的测试用例（测试先行分支）

以下测试文件先行新增；随后已在同一 Draft PR 分支开始实现对应 runtime 行为。测试是否通过以最新 CI 结果为准；本 PR 仍不可作为生产发布版本。

| 文件 | 新增覆盖 |
|---|---|
| `core-service/tests/device.identity.v10.test.ts` | 真实 v9→v10、v7→v10；历史设备 metadata 保持 NULL；原设备字段/配对码/scopes/审计/外键完整；普通非唯一索引；v1 terminal metadata 持久化；capabilities 不扩大 scopes；同 principal 冲突不消费配对码；跨 principal 可重用 terminalId；撤销/过期后允许重配 |
| `core-service/tests/device.identity.v10.routes.test.ts` | v1 HTTP 配对；旧 deviceName 字段不能覆盖管理员名称；legacy metadata 保持 NULL；不完整 v1 不得降级；未知协议版本拒绝且不消费配对码 |

D1 migration 索引名称固定为 `device_tokens_principal_terminal_active`，列顺序为 `principal_id, terminal_id, revoked_at, expires_at`，并断言 `unique=0`。

现有 `migrations.test.ts` 已覆盖 migration runner 的重复执行、名称一致性、失败回滚和版本缺口；本轮不重复实现一套迁移测试框架。后续 runtime 实施时仍需增加更精细的锁等待跨过 expires_at 边界和并发双配对测试。


## 2.2 D2.1 runtime 实施进度（独立 Draft PR）

分支：`test/core-device-identity-v10`；PR：[#21](https://github.com/banmuxing/guifen-web-satellite/pull/21)。

已开始实现：
- schema v10 migration：增加 nullable terminal metadata 字段与普通非唯一查询索引 `device_tokens_principal_terminal_active`。
- Core 启动 migration registry 注册 v10；设备管理 CLI schema guard 提升至 v10，但仍不自动迁移。
- DeviceService 在 `BEGIN IMMEDIATE` 获得写锁后生成统一时间点；检查有效 pairing code、检查活动 terminalId 冲突，再消费配对码并创建设备记录。
- terminalId 冲突拒绝时不消费 pairing code；旧设备记录和 legacy 配对仍保持 metadata NULL。
- capabilities 仅存储为终端声明，不改变 pairing code 决定的 scopes。
- HTTP route 支持 v1 与 legacy 两条明确路径；不完整 v1、未知版本、未知能力拒绝；冲突返回 409，不泄露现有设备资料。
- 旧版 `deviceName` 字段只做 schema 兼容接收，服务端始终采用 pairing code 中的管理员名称。
- Satellite 发送稳定的浏览器 terminalId 与协议 v1 声明；不再向 Core 提交 deviceName。
- Satellite CI 增加针对 PR base `core/main` 的验证触发。

尚待完成：
- 已补齐真实多进程 terminalId 冲突、同一配对码重复消费、锁等待跨过设备过期时间、配对码等待期间过期四类测试。
- Core 225/225 tests、依赖审计、Docker build、容器启动/持久化 Smoke Test 全部通过；Satellite CI 检查、测试、类型检查和生产构建通过。
- 最终源码交叉审查仍在进行；PR 保持 Draft，不合并、不发布、不部署。

以上仅是代码分支工作；没有在 Unraid 生产数据库执行 migration，没有升级或重启生产容器，没有发布 GHCR 镜像。


## 2.3 D2.2 并发与锁等待验收

新增测试辅助进程：`core-service/tests/device.identity.v10.worker.ts`。它不是独立测试框架；仅用于从独立 Node 进程打开同一 SQLite 文件，避免在单线程中用 Promise.all 伪造并发。

新增覆盖：
- 两个独立 Node 子进程在 barrier 后同时提交不同 pairing code、相同 principal/terminalId；必须恰好一个成功、一个得到 `DEVICE_TERMINAL_ALREADY_PAIRED`。
- 两个独立 Node 子进程同时消费同一 pairing code；必须恰好一个成功，另一个得到无效/已消费配对码错误，且只有一条设备记录与 paired 审计。
- 并发结束后数据库只能有一条活动 terminal 绑定、一条 paired 审计记录；只有成功方配对码被消费。
- 独立进程持有真实 `BEGIN IMMEDIATE` 写锁，等待中的配对在锁释放后才判断现有设备是否过期；锁等待跨过 expires_at 后允许 terminalId 重配。
- 配对码在等待写锁期间过期时，锁释放后必须拒绝配对，且 `used_at` 保持 NULL。

CI 必须实际运行上述并发与锁等待测试，并继续通过完整 Core 测试、依赖审计、Docker 构建及容器持久化 Smoke Test。若测试进程异常退出或 SQLite busy timeout 泄漏，不得把它归类为预期冲突。

## 3. Migration / 旧数据兼容矩阵

### MIG-01：真实 v9 → v10

Fixture：使用当前正式 v1–v9 migration 对象建立真实 v9 SQLite 数据库；插入 principal、至少一条活动设备、一条已撤销设备和一条已过期但未撤销设备，并保留其 Token hash、Scopes、时间戳及对应审计事件。关闭连接后用正式 `openDatabase()` 触发 v10。

断言：
- `schema_migrations` 最新版本为 10，名称为预定的 v10 migration name。
- 旧设备三类记录均保留原 deviceId、principalId、deviceName、token_hash、scopes_json、created_at、last_used_at、expires_at、revoked_at。
- 新增 terminal metadata 字段在所有历史设备行均为 NULL。
- 旧配对码仍保留原 scopes_json、used_at 和 expires_at。
- `PRAGMA foreign_key_check` 返回空结果。
- 原有设备审计事件条数与内容不变。

### MIG-02：真实 v7 → v10

沿用现有 v7 → v9 测试 fixture：先执行正式 v1–v7 migrations，再由正式应用入口升级至 v10。

断言：v8、v9、v10 顺序执行；历史 principal/identity/dialogue/memory 数据不丢失；设备表和 memory scopes 列存在；外键检查通过；历史设备为空时不产生伪造设备。

### MIG-03：迁移重复启动

对已升级的 v10 数据库再次调用正式启动迁移路径。

断言：v10 up 不会再次执行；数据、索引定义、迁移记录不变；不会报 duplicate column/index。

### MIG-04：迁移事务失败整体回滚

使用测试 migration 在创建一个临时 schema 对象后主动抛错。

断言：临时对象不存在；version 10 的 schema_migrations 记录不存在；数据库仍可重开；旧版本数据不变。另对真实 v10 migration 的中途失败路径做故障注入或等效事务测试，避免只验证 runner 的通用事务而漏掉 DDL。

### MIG-05：迁移保护规则

复用现有 runner 测试并确认：
- v10 migration name 被篡改时抛出 `CORE_MIGRATION_NAME_MISMATCH`。
- 数据库版本高于代码时抛出 `CORE_DATABASE_SCHEMA_NEWER_THAN_CODE`。
- 版本缺口或乱序定义时抛出 `CORE_MIGRATION_SEQUENCE_INVALID`。
- 重复 version/name 定义继续 fail closed。

### MIG-06：索引语义

断言 v10 创建的是普通非唯一索引，不是部分唯一索引；索引列顺序与设计一致：`principal_id, terminal_id, revoked_at, expires_at`。允许历史 NULL terminal_id 和同 principal 的多条历史记录；唯一性由配对事务检查承担，不由索引错误阻止过期设备重配。

## 4. Service 层配对与身份矩阵

### PAIR-01：v1 合法终端配对

输入：有效管理员配对码、protocolVersion=1、格式合法的 terminalId、terminalType=web 和合法平台/版本/能力声明。

断言：
- 创建一个 Core 生成的 deviceId 和随机 Token；数据库只存 Token hash。
- terminal metadata 正确写入；scopes 完全来自 pairing code，不受客户端声明影响。
- paired audit 记录 protocolVersion 与允许记录的非秘密终端 metadata。
- 返回值不含明文 Token 以外的秘密字段；HTTP 层仍只通过 Cookie 交付 Token。

### PAIR-02：legacy 新配对

输入：不含 protocolVersion/terminalId 的旧请求。

断言：显式走 legacy 路径；terminal metadata 全部 NULL；设备仍可按旧 Token/Cookie 认证；不得生成伪造 terminalId 或把 legacy 标记为 v1。

### PAIR-03：未知协议版本

分别提交 0、负数、非整数、未知主版本及错误类型。

断言：请求被稳定拒绝；配对码未消费；设备表与审计表没有 paired 新记录。

### PAIR-04：terminal metadata 验证

覆盖 terminalId 缺失/空白/超长/非法字符、terminalType 未知、平台和版本超长、capabilities 非数组/超限/重复/未知值、JSON 总体积超过限制等边界。

断言：服务层与 HTTP schema 的规则一致；拒绝时配对码未消费；不得把 metadata 当作可信平台证明。

### PAIR-05：名称权威

分别通过 service 与 HTTP route 传入恶意、空白、超长或与管理员预设不同的 deviceName。

断言：最终 device_tokens.device_name 始终等于 pairing code 中管理员预设名称；客户端名称不能覆盖。过渡期 schema 可接受旧字段，但 service 忽略；新 Satellite 不再发送该字段。

### PAIR-06：能力声明不扩大 scopes

使用默认 dialogue-only pairing code，声明 memory、camera、microphone、location、MCP、filesystem、code 等能力。

断言：设备 scopes 仍然严格等于 pairing code scopes；capabilities 仅作非授权元数据保存/展示。

### PAIR-07：配对码消费原子性

对无效、过期、已消费配对码，以及任何 metadata 校验失败，确认 used_at 不被写入；设备行与 paired audit 不产生。成功配对时 used_at、device_tokens、paired event 原子提交。

## 5. terminalId 冲突、过期与并发矩阵

### ID-01：同一 principal 的活动 terminalId 冲突

先为 principal A 配对 terminalId X，再用另一张有效 pairing code 配对相同 X。

断言：第二次返回稳定冲突错误；设备数量不增加；第二张 pairing code 仍未消费；原设备和 Token 不受影响。

### ID-02：不同 principal 可使用相同 terminalId

principal A 与 principal B 分别配对 terminalId X。

断言：两者均成功；deviceId 不同；互相不可查询/撤销；冲突查询必须包含 principal_id 条件。

### ID-03：已撤销设备允许重配

撤销 principal A 的 terminalId X 设备，再用新配对码重配 X。

断言：新 deviceId；旧 Token 仍然认证失败；旧行 revoked_at 与旧审计记录保留；新设备有效。

### ID-04：已过期但未撤销设备允许重配

先创建 terminalId X 设备，将 expires_at 设置为过去时间但 revoked_at 保持 NULL；再创建新配对码重配 X。

断言：新配对成功；旧记录仍 revoked_at=NULL 且 expires_at 不变；设备列表仍能按现有规则显示 expired；旧 Token 认证失败。

### ID-05：两个不同配对码并发注册相同 terminalId

在同一 principal 下创建两张有效配对码，通过两个独立 service/数据库连接并发注册同一 terminalId。

断言：恰好一个成功、一个冲突；仅一条活动设备记录；失败配对码未消费；无半成品 paired audit；无 SQLITE_BUSY 泄漏为 500/503 的非预期错误。测试应使用真实文件数据库和 busy_timeout，不用单连接 Promise.all 假装并发。

### ID-06：同一 pairing code 并发消费

并发提交同一 pairing code。

断言：最多一个成功；其他请求失败；仅一条设备记录和一条 paired event；配对码只消费一次。

### ID-07：锁等待期间跨越过期边界

通过可控测试锁让配对操作在取得写锁前等待；使旧 terminal 设备在等待期间过期；释放锁后继续。

断言：冲突查询使用取得写锁后的当前时间，允许过期终端重配。配对码 expires_at 判断同样使用锁内时间，若配对码在等待期间过期则拒绝且不消费。

### ID-08：冲突检查先于消费

活动 terminalId 冲突时检查 pairing code used_at 仍为 NULL；随后撤销/过期原设备后，可用同一 pairing code 成功配对（只要该 pairing code 仍未到期）。

## 6. HTTP / 安全回归矩阵

### HTTP-01：v1 配对请求契约

合法 v1 payload 返回 201；未知字段仍因 `additionalProperties: false` 被拒绝；legacy payload 在过渡期仍可工作；响应保持 `Cache-Control: no-store`。

### HTTP-02：错误映射

为 terminalId 冲突、未知协议、格式错误、无效/过期配对码定义稳定的 HTTP status 与 error code。错误响应不包含 principal 是否存在、设备详情、配对码 hash、Token hash 或 SQL 细节。

### HTTP-03：Cookie 与 Origin 不回归

保留现有 Secure、HttpOnly、SameSite=Strict、Path=/core/；拒绝缺失/foreign Origin；配对成功仍不在 JSON body 返回 Token；logout 仍是设备强撤销并清 Cookie。

### HTTP-04：日志和审计脱敏

日志、paired event、API response 不出现明文 pairing code、Token、Cookie。允许记录 terminalId、protocolVersion、terminalType 等非秘密 metadata，但要限制长度并避免把用户可控原文直接拼入日志。

### HTTP-05：默认权限不变

不带 --memory 的 pairing code 只获得 dialogue scopes；即使请求声明 capabilities 也不改变授权；memory API 对无 memory scopes 的设备仍拒绝。

### HTTP-06：代理与限流不回归

不启用 trustProxy，不把任意 X-Forwarded-For 作为真实来源；原有 rate-limit 行为继续测试。本项不借 D1 顺手重构代理限流。

## 7. Satellite 客户端矩阵

### WEB-01：终端 ID 稳定性

在同一浏览器 localStorage 中重复读取得到相同 terminalId；清除该 key 后生成新 UUID；格式符合 Core 协议验证；localStorage 不存 Core Token/Cookie。

### WEB-02：配对 payload

CoreApiClient 发出的请求包含 pairingCode、protocolVersion=1、terminalId、terminalType=web、平台与客户端版本；不再发送 deviceName。terminalId 来自既有 `getOrCreateDeviceId()`，不另造第二套浏览器 ID。

### WEB-03：旧客户端兼容

服务器 legacy 配对行为通过 API 测试验证；新 Satellite 发送 v1；旧 localStorage 数据格式有效时保留原 ID，不因升级而无故重新注册。

### WEB-04：配对失败与重试

terminalId 冲突或网络失败时不清空 localStorage terminalId；配对码是否可重试由服务端事务结果决定；前端不得自动生成新 terminalId 来绕过冲突。

### WEB-05：Nestor 主链路隔离

Core 配对 metadata 改动不影响既有 NestorAdapter、语音输入输出、唤醒词和 Satellite 主聊天路径；Core Text Panel 仍是独立通道。

## 8. 测试实施顺序与门槛

1. 先扩展 `migrations.test.ts`：建立 v7/v9 fixture 和 v10 原子迁移测试。
2. 再扩展 `device.service.test.ts`：先实现 service 层规则测试，再写代码。
3. 再扩展 `device.routes.test.ts`：锁定 HTTP 错误码、legacy 兼容、名称权威和 Cookie 回归。
4. 最后补 Satellite 客户端 payload/ID 测试；先检查当前 package scripts 和测试框架，避免为少量测试引入新框架。
5. Runtime PR 完成后执行 Core TypeScript build、全部 Core tests、Satellite build/tests、Docker build、容器启动与持久化 smoke、npm audit。
6. 只有所有测试通过并审阅 migration diff 后，才讨论是否生成新镜像。生产数据库迁移、Unraid 部署和 Caddy/Nginx 变更均需单独确认。

## 9. 进入 runtime implementation 前必须解决的阻塞项

以下协议字段已在 [D2 Web 配对契约](./core-device-identity-d2-web-pairing-contract.md) 明确：
- Web terminalId 沿用 `guifen-web-<UUIDv4>`；Core 通用 validator 预留受限平台前缀。
- terminalType 当前 Web 只允许 `web`；platform 为 `browser`；capabilities 白名单、数量/长度上限和未知值拒绝策略已确定。
- v1 必填字段与 legacy 缺省路径已区分；v1 不完整请求不得降级为 legacy。
- 设备名称始终由管理员配对码决定；旧客户端字段只兼容接收、不采纳。

实施阶段仍需完成：
- 将 terminalId 冲突错误映射为稳定 service error 与 HTTP 409，并确认不泄露已绑定设备信息。
- 明确 v10 migration name 与普通非唯一索引列序；D1 已规定不得创建 partial unique index。
- 修复 `consumePairingCode` 的锁内时间获取，确保配对码与终端过期判断在锁内使用同一个时间点。
- 更新 admin schema guard/usage 从 v9 至 v10，但管理 CLI 不应自动迁移数据库。
- 补齐 service、route、migration 与 Satellite 的自动化测试。
- 在 runtime PR 开始前再次核对 Core/Satellite package scripts、CI job 和测试框架，避免引入重复工具链。

D2 契约仍是设计文件，不代表用户已授权 runtime implementation、生产数据库迁移或部署。

本文件只定义实施前测试计划，不代表用户已批准运行时代码、生产数据库迁移或部署。
