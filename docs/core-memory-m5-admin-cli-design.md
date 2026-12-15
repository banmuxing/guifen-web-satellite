# Core Memory M5：本地可信管理与人工记忆维护

> 状态：M5 第一版本地管理 CLI 已实现并通过 CI/GHCR；仅允许宿主机交互式终端写入，远程/非交互写入被拒绝。
> 分支：`feature/core-1.0`
> 前置：M1–M4 Memory schema、Service、检索和 Cognition 只读接入。

## 1. 为什么先做本地 CLI

- Core 目前没有用户登录系统；principalId 不是身份凭据。
- M2 的 MemoryService 已要求可信 MemoryAuthorizationPort，但生产应用只装配只读 system 授权。
- 用户已通过 `docker exec -it guifen-core node dist/src/admin.js ...` 使用 Identity 管理 CLI。
- 因此在开放任何 HTTP 写接口前，先提供本地宿主机 TTY 管理能力；这不是账号认证，也不允许远程/非交互调用。

## 2. 命令范围

只读：
- `memory principals`：列出已有 principal。
- `memory hash "<text>"`：计算正文 SHA-256，便于显式确认。
- `memory sources <principalId> [limit]`：列出最近的用户消息及 messageId，作为可验证来源。
- `memory list <principalId>`：列出状态和元数据，不默认输出正文。
- `memory show <principalId> <memoryId>`：显示当前版本、来源、确认状态和正文（敏感等级默认隐藏）。
- `memory search <principalId> "<query>"`：使用 M3 确定性搜索。

写入：
- `memory remember <principalId> <memoryType> --content "<text>" --source-message <messageId> --confirm-hash <sha256>`
- `memory confirm <principalId> <memoryId> --confirm-hash <sha256>`
- `memory correct <principalId> <memoryId> --content "<text>" --source-message <messageId> --confirm-hash <sha256>`
- `memory retract <principalId> <memoryId> --confirm-hash <sha256>`
- `memory delete <principalId> <memoryId> --confirm-hash <sha256>`

## 3. 写入授权规则

- 写命令必须在 stdin/stdout 均为 TTY 的交互终端执行；非交互环境直接拒绝。
- 操作前显示目标记忆、当前状态、正文 SHA-256 和操作影响。
- 用户必须提供完整 64 位小写 SHA-256，且与当前或拟写入正文精确匹配。
- 随后必须输入与操作匹配的二次确认短语；仅提供参数不代表授权。
- CLI 内部生成 actor：`actorType=user`、`actorId=host-admin`；调用方不能传入 actor。
- 写操作经 MemoryService 执行，所有状态变化继续由 Repository 事务和审计事件保障。
- 不允许 CLI 修改 principal、伪造来源、提升来源可信度或把敏感记忆写入 ordinary。
- `remember/correct` 必须引用同一 principal 下真实存在的 user Dialogue message；来源验证失败时事务回滚。

## 4. 数据库边界

- `memory hash` 不访问数据库；`memory principals/sources` 只读访问现有表；实际 Memory list/show/search/写操作要求 schema version 7。
- CLI 只打开已有数据库，不运行 migrations，不创建数据库，不自动升级。
- `memory ledger status/verify` 使用 read-only/query-only connection；principals/sources 当前通过管理数据库连接执行只读 SQL；Memory list/show/search 在构造 Repository 时会执行账本检查与必要的安全重放，因此使用可写数据库连接。
- 写命令使用既有数据库写连接，必须 fileMustExist。
- 如果 Unraid 仍是 v3，CLI 明确报告需要先完成独立备份和迁移验收；绝不自动迁移。
- 删除仍保留无正文 tombstone 与最小审计；原始 Dialogue 消息不删除。

## 5. 安全与验收

- 非 TTY、缺失 hash、hash 不匹配、确认短语错误、principal 不匹配均不得写入。
- 读取、搜索、确认、纠正、撤回、删除均复用 MemoryService，不在 CLI 另写 SQL 业务逻辑。
- 每次写操作都有 user/host-admin 审计记录。
- CLI 不能访问外部网络，不触发模型请求。
- 测试覆盖参数解析、hash 校验、TTY gate、状态限制、来源归属和审计。
- 不开放 HTTP Memory API，不修改 Caddy，不迁移 Unraid 生产数据库。


## 6. M5 第一版实施记录（2026-12-15）

已实现命令：
- `memory principals`：列出 principal。
- `memory sources <principalId> [limit]`：列出最近用户消息与 messageId，帮助选择可验证来源。
- `memory hash "<text>"`：计算 SHA-256，不访问数据库。
- `memory list/show/search`：浏览状态、来源、正文和确定性检索结果；敏感正文与哈希均隐藏。
- `memory remember`：必须引用同一 principal 的真实 user Dialogue message，形成 explicit_remember_request。
- `memory confirm/correct/retract/delete`：全部经 MemoryService，写入 host-admin 用户审计。
- 所有写操作必须在 TTY 输入精确二次确认短语；缺失或不匹配的 64 位 SHA-256 拒绝执行。
- 读写连接均打开已有数据库；实际 Memory 命令检查 schema v7，不执行 migrations、不创建数据库。

验收：
- Commit：`8760cb1466de106f598142c39b012e331ed84477`
- Core CI：run `49509580678` success，168/168 tests。
- npm audit：0 vulnerabilities。
- Docker build、只读/非 root 容器、FTS5 runtime probe、持久化重启 Smoke Test：success。
- GHCR publish：run `49509580763` success。
- 镜像：`ghcr.io/banmuxing/guifen-core:sha-8760cb1466de106f598142c39b012e331ed84477`
- Digest：`sha256:aa54037ace9f3b131b9f7c4a9e1c759736e14e6ce17e31817846e1232e970af1`

限制：
- CLI 是本地 host-admin 操作边界，不是账号登录系统；不代表未来 HTTP 用户认证已经完成。
- 用户当前 Unraid Core 数据库仍是 v3；Memory CLI 的数据操作要求 v7，因此当前不能直接在现有数据库使用。
- 最新镜像包含 v4–v7 migrations；Core 启动时会执行待处理迁移。部署前必须备份并单独验收，当前未在 Unraid 执行。
- 不开放 HTTP Memory API，不接 MCP，不发送真实模型请求。


M6 补充：可使用 `memory ledger status` 或 `memory ledger verify` 对现有账本执行只读检查；这两个命令不初始化账本、不重放事件，也不修复账本。
