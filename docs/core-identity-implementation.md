# 桂芬儿 Core 1.0 Identity 第一版实现设计

> 状态：第一批实现已完成，后续增强与真实部署验收待进行
> 对应人格草案：`docs/core-identity.md`
> 目标：在不引入模型调用、不改变当前部署方式的前提下，实现可持久化、可审计、可回退的身份版本管理基础。


## 0.1 当前实现进度（2026-12-15）

本设计已经进入代码实现。当前 `feature/core-1.0` 已包含：

- `core-service/src/identity/identity.types.ts`：身份文档、版本、事件和上下文类型。
- `identity.schema.ts`：不依赖额外运行时库的严格输入校验。
- `identity.migrations.ts`：Identity v1 SQLite 迁移及初始人格草稿种子。
- `identity.repository.ts`：版本、审计事件、草稿、审阅、激活和回退草稿的持久化操作。
- `identity.service.ts`：内部领域服务入口。
- `identity.projection.ts`：确定性、长度受限的人格上下文投影。
- `core-service/tests/identity.test.ts`：身份初始化、迁移幂等、schema、生命周期、不可变保护、回退审计和投影测试。
- `migrations.ts`：校验迁移定义、连续版本、名称一致性，并在单独事务中执行每个迁移及账本写入。
- `database.ts`：数据库打开时通过迁移注册表执行 Identity v1；迁移失败时关闭数据库并向上抛出错误。

当前行为与边界：

1. 新数据库首次启动会创建 version 1 的 `draft`，当前 active 指针保持为空；重复启动不会重复种子。
2. 身份版本文档内容不可原地更新；状态转换通过受控字段完成。
3. 激活前重新校验文档结构和 SHA-256 内容哈希。
4. 激活在一个 SQLite 事务中完成，失败时旧状态应完整保留。
5. 回退创建新的递增版本草稿，不覆盖历史版本。
6. 当前没有身份管理 HTTP 路由；所有 Identity 操作仅供 Core 内部代码调用，不能视为已完成用户认证或授权。
7. 当前已具备有序迁移注册表：迁移版本连续、名称稳定，每个迁移与账本记录在同一事务中提交；数据库版本高于当前代码或迁移名称不匹配时启动失败。当前注册表只包含 Identity v1，后续模块必须按序增加迁移并保持兼容。

Identity 首批实现的历史基线 CI（提交 `f854a6d4f3669f4185228881c6a652e8bacf6ef8`）通过 15 项自动化测试、依赖审计、Docker 构建和持久化冒烟测试。随后激活 CLI 与审计增强在提交 `1f179bd0b2c27257ebd01933d53269a744aa31db` 完成验证：24 项测试通过、依赖审计通过、Docker 构建与发布工作流成功；GHCR 发布记录：https://github.com/banmuxing/guifen-web-satellite/actions/runs/49436946488。

以上均为 GitHub Actions 环境验证，不等于 Unraid 已更新到对应镜像。当前部署镜像是否更新，须以用户在 Unraid 的实际操作和验收为准。

## 1. 当前代码基线

只读审查 `feature/core-1.0` 后确认：

- Core 使用 Node.js 22、TypeScript、Fastify 5.12.9、better-sqlite3 12.4.1。
- SQLite 初始化位于 `core-service/src/database.ts`，已启用外键、busy timeout、WAL，并创建 `schema_migrations` 账本。
- 当前实现已具备 `runMigrations` 有序迁移执行器；Identity v1 由独立迁移注册，迁移与账本记录在同一事务中提交。此处不再沿用实现前的旧基线描述。
- `buildApp` 在应用构建时打开数据库，并在 Fastify close hook 中关闭。
- 当前只有 live/ready 健康检查，没有身份、认证或业务 API。
- TypeScript 使用 strict、NodeNext；测试使用 Node 原生 test runner。
- Core 当前只允许局域网部署，不应通过公网反向代理开放。

因此，Identity 第一版应复用现有 SQLite 连接和测试体系，不另开数据库、不另起服务、不改 Satellite，也不改 Caddy。

## 2. 第一版模块边界

建议新增：

    core-service/src/identity/
      identity.types.ts
      identity.schema.ts
      identity.repository.ts
      identity.service.ts
      identity.projection.ts
      identity.errors.ts

    core-service/tests/
      identity.schema.test.ts
      identity.repository.test.ts
      identity.service.test.ts
      identity.projection.test.ts

职责：

- `types`：领域类型与状态定义。
- `schema`：运行时输入校验；不能只依赖 TypeScript 编译期类型。
- `repository`：SQLite 读写，不包含人格业务决策。
- `service`：草稿创建、差异、激活、回退等业务规则。
- `projection`：将当前身份确定性转换为受长度约束的 IdentityContext。
- `errors`：可预期的领域错误类型，避免把 SQLite 原始错误直接暴露给调用方。

Identity 不直接调用 Model，不读写 Memory，不操作 Satellite，也不持有工具权限。

## 3. 持久化模型

采用版本不可变原则。已创建的身份版本内容不原地修改；任何修改都创建新版本。

### identity_versions

建议字段：

| 字段 | 类型 | 说明 |
|---|---|---|
| id | TEXT PRIMARY KEY | UUID |
| version | INTEGER UNIQUE | 单调递增的身份版本号 |
| status | TEXT | draft / review / active / archived |
| document_json | TEXT | 完整、经过 schema 校验的身份文档 |
| content_hash | TEXT | 规范化文档内容的 SHA-256 |
| change_summary | TEXT | 本版本修改说明 |
| source | TEXT | user / system / model_proposal |
| created_at | TEXT | UTC ISO-8601 |
| activated_at | TEXT NULL | 首次激活时间 |

约束：

- `version` 唯一且递增。
- `status` 使用 CHECK 约束限制合法值。
- `content_hash` 必须与规范化文档内容一致。
- 同一时间最多一个 active 版本，可使用 partial unique index。
- active 版本不能原地更新文档；新内容必须创建新版本。
- archived 版本保留，不能被静默覆盖。

### identity_state

用于保存当前身份指针：

| 字段 | 类型 | 说明 |
|---|---|---|
| singleton_key | INTEGER PRIMARY KEY CHECK(singleton_key = 1) | 固定单行 |
| active_version_id | TEXT NULL | 当前生效版本外键 |
| updated_at | TEXT | 最近一次切换时间 |

单独保存当前指针，使“当前身份”读取明确，并可通过外键约束避免指向不存在的版本。它与 `identity_versions.status` 必须在同一个 SQLite 事务中更新。

### identity_events

记录身份治理事件：

| 字段 | 类型 | 说明 |
|---|---|---|
| id | TEXT PRIMARY KEY | UUID |
| version_id | TEXT NULL | 关联版本 |
| event_type | TEXT | draft_created / submitted_for_review / activated / rolled_back |
| actor | TEXT | user / system |
| summary | TEXT | 事件摘要 |
| created_at | TEXT | UTC ISO-8601 |

事件表用于审计版本变化，不保存 API Key、完整对话或私有推理过程。

## 4. 首次初始化策略

首次迁移后：

1. 创建身份状态单行，`active_version_id = NULL`。
2. 将已经讨论确认的人格草案作为 version 1 写入，状态为 `draft`。
3. 记录 `draft_created` 事件，来源为 user-approved-design-draft。
4. 不自动将 version 1 激活。

原因：文档中仍有默认自我介绍、原则排序、通知策略等待审阅细节；而当前服务没有身份管理 UI 或用户认证。不能因为容器第一次启动就把未经最终审阅的文档静默设为运行人格。

在身份尚无 active 版本时，Core ready 仍可保持数据库就绪；但未来 Cognition 在调用模型前必须明确检测身份缺失并返回可理解的业务状态，不能偷偷使用空人格或临时默认提示词。

## 5. 核心业务操作

### 创建草稿

- 读取当前最新版本作为可选基底。
- 校验完整身份文档。
- 生成新的单调递增版本号、UUID、规范化 JSON 和内容哈希。
- 初始状态为 draft。
- 写入创建事件。
- 不影响当前 active 版本。

### 提交审阅

- 只允许 draft 进入 review。
- 记录审阅事件。
- 不改变当前 active 版本。

### 激活版本

必须在一个 SQLite 事务中完成：

1. 确认目标版本存在且状态为 review。
2. 再次校验文档和内容哈希。
3. 将旧 active 版本标记为 archived。
4. 将目标版本标记为 active 并写入 activated_at。
5. 更新 identity_state.active_version_id。
6. 写入 activated 事件。

任一步失败则整个事务回滚。禁止先更新状态、再单独更新指针。

### 回退

回退不是修改旧版本，也不是删除当前版本：

1. 选择一个历史 archived 版本。
2. 创建一个新的版本记录，内容复制自目标历史版本。
3. 新版本进入 review。
4. 用户确认后按正常激活事务切换。
5. 记录 rolled_back 事件，注明回退来源版本。

这样版本号始终向前，审计链不会断裂。

## 6. 用户确认与访问安全

当前 Core 没有身份认证和授权机制。身份变更属于高影响配置，不能提供未认证的写接口。

第一版实现顺序：

- 先实现内部 Identity service/repository、数据库迁移、schema 校验和测试。
- 在没有认证之前，不暴露创建草稿、提交审阅、激活或回退的 HTTP 写路由。
- 即使后续增加只读身份 API，也必须在接入 Satellite 前明确访问范围和认证方式。
- 用户确认不能只靠一个模型生成的布尔值；必须来自受信任的用户操作或明确的管理通道。
- 不把“Core 端口仅绑定局域网”当作身份变更授权机制。

身份管理 HTTP API 应等 Core 的认证/授权设计完成后再开放；这不妨碍先实现内部服务和数据库层。

## 7. IdentityContext 投影

投影函数应是纯函数：

    projectIdentity(document, options) -> IdentityContext

输入：

- 已通过 schema 校验的身份文档。
- 当前身份版本号。
- 投影规则版本。
- 最大字符数或 Token 预算配置（具体 Token 计量由后续 Model/Cognition 层统一处理）。

输出至少包含：

- identityVersion
- projectionVersion
- contentHash
- systemContext

规则：

- 固定字段顺序和稳定序列化。
- 只包含人格、稳定原则、表达规范、关系框架摘要和能力边界。
- 不包含用户个人事实、共同经历全文、密钥、数据库内部字段。
- 超长时按显式优先级裁剪，或返回明确错误；不能静默丢掉高优先级规则。
- 相同文档、版本和投影选项必须产生完全相同的输出。
- 投影层不调用模型，不访问网络，不读写数据库。

## 8. 迁移策略

当前数据库只有迁移账本基础。Identity 实现应补上可测试的迁移执行机制：

- 每个迁移有固定整数版本和唯一名称。
- 启动时按版本顺序执行尚未应用的迁移。
- 每个迁移及对应账本写入在同一个事务中完成。
- 已应用版本不可重复执行。
- 迁移失败时回滚，不留下半套表结构。
- 现有数据库可从当前空业务表状态平滑升级，不删除或重建 `schema_migrations`。
- 迁移测试覆盖新数据库、重复启动、迁移中断回滚和已有数据库升级。

不得在应用启动时无条件执行破坏性重建。

## 9. 测试与验收

自动化测试至少覆盖：

- 完整身份文档通过 schema 校验。
- 缺失字段、错误类型、非法状态和超长内容被拒绝。
- 首次迁移创建 version 1 draft，不创建 active 版本。
- 重复启动不重复创建初始草稿。
- 创建草稿不影响当前 active 版本。
- active 文档不可原地覆盖。
- 只有 review 版本可以激活。
- 激活操作原子更新旧版本、新版本和当前指针。
- 激活事务失败时所有状态回滚。
- 回退产生新版本，不改写历史记录。
- 投影稳定、长度受控、不会包含数据库或用户私密字段。
- 并发创建草稿时版本号不会重复。
- 现有 health、SQLite WAL、Docker只读文件系统和持久化测试继续通过。

完成自动化后再构建新的 Core 镜像，记录源代码 SHA、镜像标签和 digest。用户在 Unraid 上验收持久化、容器重启和健康状态。此阶段不要求模型调用，也不要求 Satellite 接入。

## 10. 明确不在本阶段做的事情

- 不接入 DeepSeek、OpenAI 或其他模型。
- 不实现 Dialogue、Memory 或 Agency。
- 不接入 Nestor。
- 不把 ASR、Edge-TTS 或麦克风音频移入 Core。
- 不开放未经认证的身份管理 HTTP 写接口。
- 不通过 Caddy 对公网开放 Core。
- 不修改现有 Satellite、Nginx 或 Caddy 网络。
- 不自动激活未经用户最终审阅的初始人格。
- 不合并 PR、不修改 main、不自动创建 Tag 或 Release。

**通过标准：** Identity 的身份文档、版本状态、审计、事务激活、回退和确定性投影具备清晰边界；自动化测试通过；Core 现有部署与持久化行为不回退；身份变更接口在认证方案完成前保持内部化。
