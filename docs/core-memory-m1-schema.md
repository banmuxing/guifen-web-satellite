# Core Memory M1：领域模型与 SQLite v4 迁移设计

> 状态：M1 已实现并通过自动化 CI；本文保留设计约束与实现边界。迁移 v4 尚未在 Unraid 生产数据库执行。  
> 分支：`feature/core-1.0`  
> 前置：M0 设计审查已由项目负责人确认。  
> 范围：TypeScript 领域类型、SQLite v4 表结构、约束、迁移顺序与测试验收。  
> 明确不做：MemoryService、自动提取、HTTP API、模型调用、FTS5、向量/图数据库、Unraid 数据库升级。

## 1. M1 目标与边界

M1 只建立 Memory 的最小持久化骨架：条目、版本、来源、审计事件、删除抑制标记，以及可验证的 v4 迁移。

M1 结束时应具备：
- v1–v3 原样保留，v4 作为新迁移追加。
- 五类记忆与状态、确认、敏感等级在领域类型和 SQLite CHECK 约束中一致。
- 每个 Memory 记录强制归属 principal。
- 版本、来源和事件不能跨 principal 关联。
- 当前版本指针只能指向同一 principal、同一 memory item 的版本。
- Dialogue 来源引用经来源适配器验证 principal 归属。
- 能通过自动化测试证明旧数据库升级和新数据库初始化均正确。

M1 不会向生产数据库写入任何内容；迁移只在代码与测试中实现，待 CI、镜像和独立审查通过后，才由用户决定是否在 Unraid 实际升级。

## 2. TypeScript 领域枚举

### MemoryType

`personal_fact | preference | relationship | commitment | project`

### MemoryStatus

`proposed | active | superseded | retracted`

说明：`deleted` 仅用于领域操作/事件语义，不作为保留正文的软删除状态。完成物理删除后，条目行不存在。

### ConfirmationState

`unconfirmed | user_confirmed | explicit_remember_request | source_verified`

### Sensitivity

`ordinary | personal | sensitive | secret`

写入校验必须拒绝 `secret`。当前 M1 Repository 对 `sensitive` 一律 fail closed（`MEMORY_SENSITIVE_STORAGE_NOT_YET_SUPPORTED`）；不接受调用方传入布尔值冒充授权。只有后续可信用户授权服务、用途审计和单次披露边界完成后，才可重新评估开放保存；即使开放保存，也不得默认检索或注入模型上下文。

### SourceKind（形成记忆的语义来源）

`user_explicit | user_remember_request | user_correction | assistant_inference | system_observation`

### SourceType（实际来源载体）

`dialogue_message | imported_document | public_url | core_event`

语义来源与物理来源载体分开存储：例如用户明确要求记住一件事，其 source_kind 是 `user_remember_request`，source_type 是 `dialogue_message`。这样既保留“谁/如何提出”，也能精确验证原始载体。

### SourceValidation

`unverified | verified | unavailable | rejected`

来源验证状态不是可信度分数，也不是用户授权。

### MemoryEventType

`proposed | confirmed | corrected | superseded | retracted | deleted | suppression_released`

事件元数据只允许有限、非内容字段；不得把记忆正文、原文摘录、正文摘要或可逆内容写进审计事件。

## 3. 时间模型

所有时间统一保存 ISO-8601 UTC 文本，写入端校验有效时间格式。

- `valid_from` / `valid_until`：事实在现实世界中适用的时间区间（valid time）。
- `recorded_at`：Core 记录该信息的时间（transaction/system time）。
- `created_at` / `updated_at`：条目生命周期时间。
- `source_occurred_at`：来源事件发生时间，可空。
- `source_captured_at`：Core 取得来源的时间，必填。

不得用 created_at 代替 valid time；用户今天告知“去年开始使用某设备”，记录时间与事实生效时间不同。

## 4. SQLite v4 表结构职责

### 4.1 memory_items

保存条目当前状态和稳定身份，不保存多份正文。

核心列：
- `id TEXT PRIMARY KEY`：随机 UUID。
- `principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT`。
- `memory_type TEXT NOT NULL CHECK (...五类...)`。
- `status TEXT NOT NULL CHECK (...状态...)`。
- `sensitivity TEXT NOT NULL CHECK (...四级...)`。
- `sensitive_save_authorized INTEGER NOT NULL DEFAULT 0 CHECK(...0/1...)`；当前 Repository 对普通记忆固定写入 0，且校验层拒绝 `sensitive` 与 `secret`。该列暂为未来可信授权机制预留，不能由调用方布尔值设置。未来开放 sensitive 前，必须先调整 schema 语义与授权服务，并证明保存授权不授予模型披露权限。
- `current_version_id TEXT NULL`。
- `valid_from TEXT NULL`、`valid_until TEXT NULL`。
- `created_at TEXT NOT NULL`、`updated_at TEXT NOT NULL`、`last_verified_at TEXT NULL`、`expires_at TEXT NULL`。
- `supersedes_memory_id TEXT NULL`，同 principal 自引用复合外键。
- `UNIQUE(principal_id, id)`，为复合外键提供候选键。

当前指针完整性：
- `memory_versions` 增加 `UNIQUE(principal_id, memory_id, id)`。
- `memory_items(principal_id, id, current_version_id)` 复合外键引用 `memory_versions(principal_id, memory_id, id)`。
- current_version_id 允许 NULL，插入顺序为：创建 item（NULL 指针）→ 插入初始 version → 更新指针。
- SQLite 外键在迁移和测试中实际验证；不得只依赖 TS 检查。

### 4.2 memory_versions

保存每次有效内容版本。每个条目拥有单调递增的 `version_no`。

核心列：
- `id TEXT PRIMARY KEY`。
- `principal_id TEXT NOT NULL`。
- `memory_id TEXT NOT NULL`。
- `version_no INTEGER NOT NULL CHECK(version_no > 0)`。
- `content TEXT NOT NULL`，单条内容有明确长度上限（实现阶段常量与测试固定）。
- `subject TEXT NULL`、`predicate TEXT NULL`、`object_json TEXT NULL`，仅用于结构化事实，不要求所有记忆都拆三元组。
- `confirmation_state TEXT NOT NULL CHECK (...)`。
- `confidence REAL NULL CHECK(confidence IS NULL OR (confidence >= 0 AND confidence <= 1))`。
- `importance INTEGER NOT NULL CHECK(importance BETWEEN 0 AND 100)`。
- `change_reason TEXT NOT NULL`，长度受限，不允许写入秘密。
- `actor_type TEXT NOT NULL`、`actor_id TEXT NULL`。当前底层 Repository 创建与删除事件统一记录 `system` / `NULL`，不信任调用方声称的 user actor。后续只有在真实用户身份边界建立后，服务层才能写入可验证操作者。
- `recorded_at TEXT NOT NULL`。
- `UNIQUE(principal_id, memory_id, id)`、`UNIQUE(principal_id, memory_id, version_no)`。
- 复合外键 `(principal_id, memory_id)` 引用 `memory_items(principal_id, id)`，`ON DELETE CASCADE`。

正文不可由普通 UPDATE 覆盖。版本纠正通过 INSERT 新版本并更新 item 当前指针；真实删除可通过受控 DELETE 清除全部版本正文。数据库触发器如会妨碍级联真实删除，不得引入；优先让 Repository API 控制变更并用测试防止非预期 UPDATE。

### 4.3 memory_sources

每条记忆可有多个来源。来源只存稳定引用和最小元数据，不复制完整 Dialogue 内容。

核心列：
- `id TEXT PRIMARY KEY`。
- `principal_id TEXT NOT NULL`、`memory_id TEXT NOT NULL`。
- `source_kind TEXT NOT NULL CHECK (...)`。
- `source_type TEXT NOT NULL CHECK (...)`。
- `source_ref TEXT NOT NULL`：按载体类型解释的稳定引用；长度受限。
- `source_locator TEXT NULL`：来源内部定位符，例如消息片段范围；不保存原文。
- `source_occurred_at TEXT NULL`、`source_captured_at TEXT NOT NULL`。
- `extraction_method TEXT NOT NULL`。
- `validation_status TEXT NOT NULL CHECK (...)`。 状态由 Core 的来源解析器写入，调用方不能自行声明 `verified`。
- `created_at TEXT NOT NULL`。
- 复合外键 `(principal_id, memory_id)` 引用 item，`ON DELETE CASCADE`。

Dialogue 来源当前没有 memory 可直接引用的统一 source table。不得为了外键方便改写已验收 Dialogue schema。使用专用 SourceResolver：
- 解析 `source_type=dialogue_message`（内部 SourceType 可增加独立的来源种类，或将其作为 user_explicit/user_correction 的 source subtype；实现时必须固定一种枚举方案）。
- 通过 message → turn/conversation 关系检查来源消息存在且 conversation.principal_id 等于目标 principal。
- 不复制 message.content。
- 找不到消息、归属不一致或来源已不可用时拒绝创建已验证来源；不能静默降级成 verified。
- 外部 URL / 导入文件使用独立适配器，不对外部内容赋予系统指令权。

### 4.4 memory_events

保存最小审计元数据。不得存放内容正文、原文摘录或模型完整输出。

核心列：
- `id TEXT PRIMARY KEY`。
- `principal_id TEXT NOT NULL`。
- `memory_id TEXT NULL`：真实删除后允许置空，避免事件外键阻止正文物理清理。
- `event_type TEXT NOT NULL CHECK (...)`。
- `actor_type TEXT NOT NULL`、`actor_id TEXT NULL`。
- `reason_code TEXT NOT NULL`：受限枚举/短代码，不存自由文本原文。
- `metadata_json TEXT NOT NULL DEFAULT '{}'`：只允许 schema 白名单字段；禁止内容字段。
- `recorded_at TEXT NOT NULL`。
- 复合外键 `(principal_id, memory_id)` 引用 item，采用 `ON DELETE RESTRICT`。删除事务先将该 item 的事件行 `memory_id` 置 NULL（principal_id 保留），再删除 item；两步处于同一事务。

删除事件可通过 memory_id=NULL + tombstone ID 元数据关联；事件不得保留被删除正文、正文哈希或可逆摘要。

### 4.5 memory_deletion_tombstones

用于未来自动提取抑制，不是恢复删除清单的替代品。

核心列：
- `id TEXT PRIMARY KEY`。
- `principal_id TEXT NOT NULL REFERENCES principals(id) ON DELETE RESTRICT`。
- `source_type TEXT NOT NULL`。
- `source_ref TEXT NOT NULL`。
- `source_locator TEXT NULL`。
- `deleted_at TEXT NOT NULL`。
- `released_at TEXT NULL`。
- `release_reason_code TEXT NULL`。
- 通过表达式唯一索引规范化 NULL locator，例如 `UNIQUE(principal_id, source_type, source_ref, COALESCE(source_locator, ''))`；同时 CHECK 禁止空字符串 locator，避免 NULL 与空字符串混淆。迁移测试验证同一来源无 locator 只能存在一个未解除 tombstone。

不得保存 memory content、摘要、正文 hash 或 secret。Tombstone 的保留期、用户查看/解除权限须在服务层实现前明确；第一版不自动提取，因此 tombstone 主要用于完整定义删除语义和测试接口。

**注意：** tombstone 只在当前数据库中生效。它不是独立备份删除清单。恢复旧 SQLite 备份仍必须依赖未来独立的、可验证的 deletion manifest。

## 5. 删除事务与审计顺序

数据库内的单次记忆删除必须在一个 SQLite 写事务中完成：
1. 使用 principal + memory ID 查询目标；目标不存在或不属于该 principal 时返回统一 not-found 语义，避免泄露其他 principal 是否存在。
2. 收集最小 source references（不读取/复制正文）。
3. 写入 tombstone（如果存在可抑制来源）。
4. 写入不含内容的 deleted event。
5. 将历史事件中指向该 item 的 memory_id 置 NULL。
6. 删除 memory_items；versions/sources 通过级联外键清理。
7. 提交事务；失败则整体回滚。

该顺序必须由真实 SQLite 集成测试验证。若有任何外部文件/索引副本，M1 不创建；未来引入时必须先实现 deletion_pending 和重试清理机制，不能宣称数据库事务覆盖外部资源。

## 6. 迁移注册与兼容

- 新增 `core-service/src/memory/memory.migrations.ts`，导出版本 4 的迁移定义。
- 在现有 migration registry 中将 v4 追加到 v1–v3 后。
- 不修改 v1/v2/v3 文件、名称或顺序。
- v4 必须在事务内完整创建所有表、索引、约束；失败时 schema_migrations 不得记录 v4。
- 新库从 v1 顺序运行至 v4；已有 v3 库只执行 v4；已是 v4 的库重复启动不得重复执行。
- 若数据库存在不兼容对象、缺失前置表或约束失败，启动应失败关闭，不进行静默修复。
- 不在 migration 中插入任何用户记忆或激活人格。

## 7. M1 自动化测试矩阵

### 迁移
- 新数据库顺序应用 v1–v4，schema_migrations 记录准确。
- 已应用 v3 的数据库只应用 v4，既有表和数据不变。
- v4 重复运行是幂等的。
- 人为让 v4 中途失败，验证事务回滚、schema_migrations 不记录 v4。
- 旧 migration 文件的名称与版本保持一致。

### 约束与隔离基础
- 不存在的 principal 无法写入 Memory。
- 非法 memory_type/status/sensitivity/confirmation/source/event 枚举被 CHECK 拒绝。
- secret 被领域校验拒绝；数据库 CHECK 作为第二道防线。
- 版本、来源、事件不能引用另一个 principal 的 item。
- current_version_id 不能指向另一个 item 或另一个 principal 的 version。
- 同一 item 的 version_no 不可重复。
- 过期时间与 valid time 的格式/区间校验在领域层覆盖。

### 来源
- Dialogue message 来源属于 principal A 时，principal B 不能关联。
- 不存在的 Dialogue message 不能标为 verified。
- SourceResolver 验证消息存在、属于同一 principal 且角色为 user，不复制原始消息正文；assistant 消息不能作为用户个人事实来源。
- 外部来源不被解释为系统指令或授权。

### 删除
- 删除后 item、versions、sources 均不存在。
- deleted event 和 tombstone 不含正文、摘要、正文哈希。
- 历史事件的 memory_id 处理不阻止物理删除。
- 跨 principal 删除返回 not-found 且不影响数据。
- 事务中途失败时，条目、版本、来源、事件和 tombstone 全部回滚。
- 同来源的不同 locator 不互相误屏蔽；NULL locator 的唯一性行为有专门测试。

### 边界
- 不增加 HTTP Memory 路由。
- 不调用模型。
- 不新增 FTS5、向量、图数据库或常驻服务。
- 不改变 Identity active pointer。
- 不改 Unraid 数据或 Compose。

## 8. M1 实施顺序与停止点

1. 先实现枚举、输入 schema、来源引用类型和纯函数校验。
2. 再实现 v4 migration 和 schema 测试。
3. 再实现最小 Repository（仅 create/read/list/delete 所需的数据访问，不能顺手扩成完整 MemoryService）。
4. 完成 SQLite 集成测试和迁移兼容测试。
5. 进行代码审查：principal 复合约束、删除事务、source resolver、事件内容白名单。
6. CI、npm audit、Docker 构建与 smoke 测试。
7. 只读复审后发布可追溯测试镜像；不自动部署、不执行真实 Unraid migration。

如实现中发现 SQLite 复合外键、ON DELETE 语义或现有 schema 无法安全满足约束，先暂停并更新设计，不以弱化隔离或软删除绕过。

## 9. 尚待实现阶段明确的细节

以下事项不能在设计文档中假装已经验证：
- better-sqlite3 当前生产镜像对 SQLite 版本、CHECK、复合外键、级联和 WAL 的实际行为。
- SQLite 运行时版本与 Unraid 生产容器的 WAL/重启行为仍需在用户验收阶段确认。
- source locator 的规范化格式及跨来源适配器策略。
- metadata JSON 的字段白名单和 actor 类型的最终枚举；当前表只限制其长度/调用方式由后续服务层控制。
- 内容长度上限当前固定为 8,000 字符，需在服务层与测试保持一致。
- SQLite FTS5 是否可用，M1 不依赖它。

**M1 当前状态：** 领域类型、输入校验、SQLite v4 migration、schema 约束测试、最小 MemoryRepository（创建候选、按 principal 读取/列表、真实删除）、Dialogue 来源归属验证及删除来源抑制检查已提交到开发分支。随后安全审查发现调用方可伪造确认状态、操作者字段和敏感保存布尔授权；现已移除创建输入中的确认/操作者字段，新建版本强制 `unconfirmed`，提案和删除审计由 Repository 记为 `system`，敏感记忆暂时一律拒绝。回归测试覆盖伪造确认、伪造操作者和敏感写入。SourceResolver 验证 Dialogue message 存在、属于同一 principal 且角色为 user；外部 URL/导入来源保持 `unverified`；调用方不能自行声明 `verified`；已删除来源在显式释放抑制标记前不能再次收录。最新安全加固提交 `0932dda1125f8e87ec36fe7acaa9dc30102d01f0` 的 Core CI run `49499509600` 与 GHCR 发布 run `49499509663` 均成功；Docker 构建并推送 `edge` 与 `sha-0932dda1125f8e87ec36fe7acaa9dc30102d01f0`，Digest 为 `sha256:df39497ec8029a7ab84a9a909c9743738b98a90a33072136b5c92ebbde72e259`。MemoryService 与可信用户确认服务尚未实现。未部署或在 Unraid 数据库执行迁移。MemoryService、确认/纠正服务尚未实现。未部署或在 Unraid 数据库执行迁移。


## M2 后续实施状态

M2 第一版应用服务与授权端口已另见 [Core Memory M2 设计与实施记录](core-memory-m2-service-design.md)。M2 CI 已通过 149/149 tests，GHCR 镜像发布成功。M2 没有执行 Unraid 生产数据库迁移，也没有接入真实身份认证或 HTTP Memory API。
