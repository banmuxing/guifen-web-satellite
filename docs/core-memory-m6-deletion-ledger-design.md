# Core Memory M6：删除抑制账本与备份恢复安全设计

> 状态：第一版实现与 CI/GHCR 验证通过；readiness 已纳入账本健康检查，管理 CLI 提供只读 verify/status。完整 Unraid 生产迁移仍须等待更完整的恢复演练和人工备份验收。
> 分支：`feature/core-1.0`
> 前置：M1–M5 Memory 生命周期、FTS5 检索、Cognition 只读接入和本地管理 CLI。

## 1. 目标

保证用户删除记忆后，即使未来恢复较旧的 SQLite 备份，也不会让已删除记忆通过旧来源重新出现。

SQLite 是记忆权威数据；删除抑制账本是独立于 SQLite 快照的恢复保护记录。账本不保存记忆正文、摘要、内容哈希或模型 Prompt。

## 2. 独立账本

- 默认路径：`/app/data/memory-deletion-ledger.jsonl`，允许通过 `CORE_MEMORY_DELETION_LEDGER_PATH` 显式配置。
- 与 SQLite 是两个独立文件；只恢复 SQLite 文件时，仍可用较新的账本重放删除事件。
- JSONL 每行一个事件，严格递增 sequence，包含 ledgerId、eventType、recordedAt、previousHash、event payload、entryHash。
- entryHash 对规范化事件内容与 prevHash 计算 SHA-256；启动时完整验证序号连续、哈希链和文件格式。
- ledgerId 绑定数据库的 `memory_ledger_state`，避免把另一个 Core 实例的账本错误套用。
- 账本 payload 仅包含 tombstoneId、principalId、sourceType、sourceRef、sourceLocator、reasonCode 和时间；不保存记忆正文、内容摘要、内容 SHA-256 或其他可逆内容。
- 哈希链用于发现意外损坏、截断、乱序和部分篡改；不宣称它能抵抗同时控制账本与全部校验材料的恶意管理员。

## 3. SQLite checkpoint

新增 `memory_deletion_ledger_state` 单行状态：
- ledger_id
- initialized
- last_sequence
- last_hash
- updated_at

SQLite 记录的是已应用账本 checkpoint，不是删除事件的唯一来源。

启动恢复规则：
1. 验证账本完整性与 ledgerId。
2. 若 DB 已 initialized 但账本缺失，Memory 不可用，Core 不得提供记忆读取/写入。
3. 若 DB checkpoint sequence 大于账本 sequence，说明账本比数据库旧或丢失事件，必须 fail closed。
4. 若相同 sequence 的 hash 不一致，必须 fail closed。
5. 若账本比 DB checkpoint 更新，按 sequence 顺序幂等重放缺失事件，再更新 checkpoint。
6. 初始化状态为 false 且 DB 没有历史账本记录时，才允许安全创建空账本；初始化完成后不得把“账本丢失”当成首次安装。

## 4. 删除写入顺序

删除必须采用“账本先行”：
1. 在 SQLite 事务外准备 tombstone ID 和最小来源信息。
2. 将 delete 事件追加到账本并 fsync。
3. 在 SQLite 单事务中写 tombstone、删除记忆正文/版本/来源、清理 FTS 行、写审计事件，并更新 ledger checkpoint。
4. 如果步骤 2 成功但步骤 3 失败或进程崩溃，账本会领先于 DB；下次启动重放 tombstone，保持删除抑制。
5. 不允许先提交 SQLite 删除，再尝试写账本。

## 5. 明确重新记住与释放

释放删除抑制不能简单先改 SQLite 再写账本，采用 intent/commit：
1. 先追加 `release_intent`，记录精确 tombstone ID 与来源 locator。
2. 在 SQLite 事务中释放匹配 tombstone、创建新的 explicit_remember_request 记忆，并写事件。
3. 追加 `release_commit`。
4. 启动重放时，只有存在匹配 commit 的 intent 才视为释放成功；没有 commit 的 intent 必须重新应用抑制。
5. 如果 commit 账本追加失败，数据库中的新记忆可以保留，但恢复后必须被未完成 intent 重新抑制，直到用户再次明确记住完成流程。
6. 只允许精确匹配 principal/sourceType/sourceRef/sourceLocator；不得扩大释放范围。

## 6. 故障与服务行为

- 账本缺失、损坏、hash 链断裂、sequence 不连续、ledgerId 不匹配、DB checkpoint 超前：Memory readiness false，写操作全部拒绝。
- 不允许静默重建一个空账本覆盖旧账本。
- 不允许因账本不可用而自动关闭删除抑制或继续执行自动记忆写入。
- Core 可以保留基础 health 信息，但对话若必须依赖 Memory，应明确报告 Memory unavailable，不得谎称已检索记忆。
- 管理 CLI 提供 `memory ledger status` / `memory ledger verify`，通过只读数据库连接验证 JSONL 哈希链、ledgerId、DB checkpoint 和待重放事件；命令不会初始化、重放或修复账本。修复/重新初始化必须是单独的、明确确认的灾难恢复操作，不提供自动“清空账本”按钮。

## 7. 备份与恢复验收

必须测试：
- 正常 DB + ledger 同点恢复。
- 旧 SQLite + 新 ledger，删除 tombstone 被完整重放。
- DB checkpoint 超前于 ledger，启动 fail closed。
- ledger 缺失、截断、乱序、单行篡改、hash 链不匹配。
- delete 账本 append 成功、SQLite 事务失败后的恢复。
- release intent 存在但无 commit 时恢复为 suppressed。
- release commit 存在时恢复为 released。
- FTS 索引在 tombstone replay 后一致；重建后仍不会召回被抑制来源。
- 重放幂等，多次启动不会重复事件或改变结果。
- 恢复过程不重新引入记忆正文、旧版本、来源副本或已删除索引。

## 8. Unraid 备份与迁移演练手册

具体的停机备份、哈希校验、独立副本迁移和演练容器命令见 [M6 Unraid 备份与迁移演练手册](core-memory-m6-unraid-backup-rehearsal.md)。该手册只用于独立副本演练，不构成生产迁移授权。

## 9. 生产上线门槛

在以下条件全部满足前，不得在 Unraid 对现有 Core 数据库执行 v4/v5/v6/v7 migrations：
- M6 账本实现、恢复工具与故障注入测试完成。
- CI、npm audit、Docker build/smoke 全部通过。
- 先对 Unraid 当前 Core 数据库和 appdata 做可验证备份。
- 单独备份 ledger 文件；记录 DB checkpoint、ledgerId、sequence 和 hash。
- 在备份副本上演练迁移与恢复。
- 用户确认后，才安排真实 Unraid 迁移。

不修改 Caddy 网络，不删除 Dialogue 原始聊天，不把 Memory 删除误称为模型供应商侧删除。


## 10. M6 第一版实现与自动化验收（2026-12-15）

实现范围：
- Migration v7 新增 `memory_deletion_ledger_state`，保存 ledgerId、initialized、last_sequence、last_hash。
- 独立 JSONL 账本按顺序追加，文件权限创建时限制为 0600；每条记录 fsync，首次创建后同步父目录。
- 启动时验证 JSON 格式、记录顺序、previousHash、entryHash、ledgerId、DB checkpoint；账本领先时幂等重放，DB checkpoint 领先或哈希不一致时 fail closed。
- v7 首次初始化会把既有 SQLite tombstones 导入 bootstrap 事件，避免旧版本删除抑制丢失。
- 删除先持久化 ledger event，再在 SQLite 事务内写 tombstone、删除记忆正文/版本/来源、清除 FTS、写无正文审计并更新 checkpoint。
- 重新记住采用 release_intent / release_commit；无 commit 的 intent 在启动恢复时重新施加抑制并清除相关新记忆。
- Core readiness 同时检查 SQLite 与账本文件状态；运行期间账本文件变化后返回 503，不再报告 ready。
- `memory ledger status/verify` 通过只读 SQLite 连接验证账本与 checkpoint，不初始化、不重放、不修复。

新增/覆盖测试包括：旧备份 + 新账本恢复、释放已提交重放、未提交 intent 重新抑制、删除事件落盘后 SQLite 审计事务失败的恢复、账本截断、记录篡改、checkpoint 超前、运行时账本变化、bootstrap 旧 tombstones、账本验证不修改 checkpoint。

自动化验收：
- 代码提交：`b6c3d9751f7324bc193acfd6480974f721b40487`
- Core CI：run `49531262580` success，183/183 tests。
- npm audit：0 vulnerabilities。
- Docker build、容器启动、持久化 volume Smoke Test：success。
- GHCR publish：run `49531880536` success。
- 镜像：`ghcr.io/banmuxing/guifen-core:sha-b6c3d9751f7324bc193acfd6480974f721b40487`
- Digest：`sha256:04016bdd4402100790a253acbf2bd4a958af473b591d6914e2dfd74d6a939cce`

尚未完成：
- 还没有在 Unraid 生产数据库执行 v4–v7 migrations。
- 尚未对真实 Unraid appdata 做备份/恢复演练，也没有真实设备验收。
- 哈希链主要用于检测意外损坏、截断、乱序和不一致，不是对抗能同时改写账本和数据库校验材料的恶意管理员的数字签名系统。
- 账本备份必须与数据库备份分别保留；不得只备份 SQLite 而遗漏 ledger 文件。


## 10. M6 本地账本检查命令（2026-12-15）

新增只读管理命令：
- `node dist/src/admin.js memory ledger status`
- `node dist/src/admin.js memory ledger verify`

这两个命令使用只读 SQLite 连接，不创建账本、不执行 migrations、不重放事件、不修复数据库。输出账本 ID、账本序号、SQLite checkpoint、最后哈希、是否需要重放、未完成 release intent 数量，以及有效/已释放 tombstone 数量。若账本落后于数据库、哈希链损坏或文件缺失，会明确报错；若账本领先，则报告需要重放，由 Core 正常启动流程执行恢复。

最新验收：
- 最新代码提交：`b6c3d9751f7324bc193acfd6480974f721b40487`
- Core CI：run `49531880502` success，183/183 tests。
- GHCR publish：run `49531880536` success。
- 最新镜像：`ghcr.io/banmuxing/guifen-core:sha-b6c3d9751f7324bc193acfd6480974f721b40487`
- Digest：`sha256:04016bdd4402100790a253acbf2bd4a958af473b591d6914e2dfd74d6a939cce`

此更新不改变生产门槛：Unraid v3 数据库尚未迁移；不得直接拉取该镜像覆盖当前容器，必须先备份 SQLite 与独立账本、演练恢复，并经用户明确确认后再安排迁移。
