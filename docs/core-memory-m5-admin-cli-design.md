# Core Memory M5：本地可信管理与人工记忆维护

> 状态：设计基线。目标是在真实用户认证/HTTP API 尚未完成前，提供仅限宿主机交互式终端的可信管理入口。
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

- `memory hash` 不访问数据库；`memory principals/sources` 只读访问现有表；实际 Memory list/show/search/写操作要求 schema version 6。
- CLI 只打开已有数据库，不运行 migrations，不创建数据库，不自动升级。
- 只读命令使用 read-only/query-only connection。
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
