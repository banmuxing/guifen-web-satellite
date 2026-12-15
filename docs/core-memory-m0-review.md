# Core Memory M0 设计审查记录

> 审查日期：2026-12-15  
> 分支：`feature/core-1.0`  
> 审查范围：Memory 设计提案、开源调研、当前 Core 数据库/迁移/Identity/Dialogue/Cognition 实现。  
> 结论：**M0 已通过并关闭。** 项目负责人于 2026-12-15 确认五项政策，进入 M1 领域模型与 v4 迁移设计。本文记录的技术约束仍须在实现和测试中落实。  
> 本审查没有修改代码、数据库、部署、Identity 激活状态，也没有发起模型请求。

## 1. 审查依据

审查了以下当前分支文件：

- `core-service/src/database.ts`
- `core-service/src/migrations.ts`
- `core-service/src/identity/identity.migrations.ts`
- `core-service/src/dialogue/dialogue.migrations.ts`
- `core-service/src/cognition/cognition.migrations.ts`
- `core-service/src/dialogue/dialogue.repository.ts`
- `core-service/src/cognition/cognition.repository.ts`
- `core-service/src/app.ts`
- `core-service/README.md`
- `docs/core-memory-design.md`
- `docs/core-memory-open-source-research.md`

## 2. 已确认可沿用的基础

1. **追加式迁移：** 当前迁移注册表按版本排序，要求版本连续；每个迁移和账本写入在同一事务内执行；已应用版本名称不一致会失败；数据库版本高于代码会失败。Memory 使用 v4，不能修改 v1–v3。
2. **SQLite 约束：** Core 已启用外键、WAL、busy timeout；关键关系应继续由数据库约束，不只依赖 TypeScript 代码。
3. **主体隔离基础：** Dialogue 以 principal 隔离会话、轮次和消息。Memory 必须显式要求 principal，并在 SQL 查询条件中进行隔离。
4. **事务边界：** Cognition 已确立网络请求不得持有 SQLite 写事务的原则。Memory 不得在事务中调用模型、网络或外部服务。
5. **内部边界：** 当前只有健康检查 HTTP 路由，没有用户认证或聊天 HTTP API。第一版 Memory 只能作为内部服务/管理测试能力，不得新增未认证公网读写路由。
6. **权威数据边界：** Identity 与 Dialogue 分属独立领域；Memory 不得直接修改 Identity，不复制整段聊天历史作为第二份对话档案。

## 3. v4 编码前必须落实的设计约束

### 3.1 Principal 隔离必须落实到数据库关系

- 所有 Memory 核心表均有非空 `principal_id`。
- 以 `(principal_id, id)` 或等效复合唯一键建立可供复合外键引用的约束。
- `memory_versions`、`memory_sources`、`memory_events` 对父条目的引用必须同时约束 principal，不能只用 memory ID。
- current-version 指针必须保证指向同一 principal、同一 memory item 的版本。
- 所有 Repository / Service 入口都显式接收 principal；不得提供省略 principal 的通用读写方法。
- 测试必须验证跨 principal 的 get、list、search、correct、retract、delete 全部无法越权。
- principal 目前只是内部主体标识，不是用户认证。不得把它暴露成可由公网调用方自由指定的授权凭据。

### 3.2 来源引用需要强类型和归属校验

当前来源类型是多态来源（Dialogue、导入文件、公开来源、系统观察等），单一自由文本 `source_ref` 无法由 SQLite 直接保证目标存在和归属正确。

建议：
- 保存明确的 `source_type`、稳定 source ID、来源时间、采集时间和可选来源定位符。
- 对 Core 自有来源（尤其 Dialogue message）由来源适配器验证存在性及 principal 归属。
- 外部 URL/导入文件引用要保留来源类别与验证状态，不把 URL 内容当系统指令。
- 来源摘要只保存最小必要内容；优先保存引用而不是复制原文。
- 删除 Dialogue 原始消息属于独立用户意图。Memory 默认删除不得级联删除原始聊天记录。

### 3.3 版本与删除语义必须同时成立

- 版本追加式记录纠正历史；版本内容应防止普通 UPDATE 静默改写。
- 删除必须能物理清除当前内容、历史版本正文、来源副本和派生索引。
- 因此不可变性约束不能阻止受控的真实 DELETE；应把“禁止篡改”与“允许经授权删除”分开设计。
- 记忆删除、撤回、纠正是不同领域命令；事件日志不得复制已删除正文。
- 删除时所有相关条目、版本、来源和事件元数据应按定义在事务中协调；外部对象清理若存在，必须先停止检索并进入 deletion_pending，不能报告删除完成。

### 3.4 Tombstone 不得过度屏蔽或泄露内容

- 删除抑制标记只保留 memory ID、稳定 source reference、必要的来源片段定位符和删除时间。
- 抑制范围精确到被删除的记忆/来源片段；不能因为一条记忆来自某条消息，就屏蔽该消息中所有其他独立事实。
- 不保存正文、正文摘要或可逆哈希；第一版不做跨来源正文指纹黑名单。
- 未来若加入自动提取，必须先检查 tombstone；用户明确要求重新记住时，作为新的写入事件审计，不得静默恢复旧条目。

### 3.5 备份删除清单是未来恢复门槛，不是当前能力

当前 Core 没有正式备份/恢复子系统，也没有独立于 SQLite 快照的删除清单。因此：
- M1–M4 只能实现数据库内的记忆删除与 tombstone，不能声称已保证旧备份恢复后不复活。
- 备份组件未来必须把删除清单保存在数据库快照之外、受保护且可验证的位置。
- 恢复时必须先重放备份时点之后的删除记录，再允许 Core readiness 对外报告记忆数据可用。
- 删除清单缺失、损坏或无法验证时，恢复流程必须 fail closed。
- 需要实际演练“创建备份 → 删除记忆 → 恢复旧备份 → 重放删除清单 → 检索确认不存在”，并覆盖删除清单缺失的失败路径。

### 3.6 Sensitive 记忆采用双重授权

- 保存授权与模型披露授权必须分开。
- 用户明确同意保存 sensitive 信息，不代表同意它在未来每次对话都发送给模型。
- 第一版最安全的默认值是 sensitive 不自动检索、不注入模型；只有后续明确的用途授权设计和审计测试通过，才可开放单次披露。
- secret（密码、API Key、令牌、私钥等）任何情况下都不得保存为 Memory 内容。

### 3.7 FTS5 不进入 v4 核心迁移

- v4 先实现结构化表、关系约束和服务，不创建 FTS5 虚拟表。
- 在 CI 与最终容器分别验证 FTS5 编译选项、实际建表/写入/查询/删除。
- 中文检索需使用真实样本比较 trigram、精确字段和短词回退；不能把 FTS5 结果当语义相似度。
- FTS5 若后续启用，应作为可重建派生索引，并单独处理删除清理和用户查询语法转义。

## 4. 建议的 v4 最小表职责

最终列与索引仍需在 M1 实现设计中确定，但表职责应保持：

- `memory_items`：条目身份、principal、类型、状态、敏感级别、当前版本指针、有效时间。
- `memory_versions`：每次内容版本、确认状态、置信度/重要性、变更原因、操作者、记录时间；不允许普通更新覆盖历史正文。
- `memory_sources`：来源类别、稳定引用、来源时间、采集时间、定位符、验证状态；不得复制完整 Dialogue 正文。
- `memory_events`：proposed / confirmed / corrected / retracted / deleted 等最小审计元数据。
- `memory_deletion_tombstones`：删除抑制元数据；不保存被删除内容。若纳入 v4，需明确其保留期限、访问控制和用户显式重新记住时的解除流程。

不要为了未来功能预建向量、图谱、任务调度、Agent 自主写入或外部服务表。

## 5. M0 当前状态与后续门槛

| 项目 | 审查结论 |
|---|---|
| SQLite 作为权威存储 | 通过 |
| 不引入 Mem0 / Letta / Graphiti 常驻服务 | 通过（当前阶段） |
| v4 追加式迁移、保留 v1–v3 | 通过 |
| principal 级 SQL/外键隔离 | 需在 M1 明确落实 |
| 来源引用与 principal 归属验证 | 需在 M1 明确落实 |
| 纠正、撤回、真实删除区分 | 通过，需测试 |
| Tombstone 粒度和最小化 | 已补充，需在 M1 明确落实 |
| Sensitive 保存与披露双重授权 | 已补充，第一版默认不注入模型 |
| 备份删除清单 | 设计要求明确；当前无实现，不能宣称保证 |
| FTS5 / 中文检索 | 延后到检索阶段实测 |
| Memory 自动提取 / Cognition 集成 | 不在第一版范围 |

## 6. 审查结论

**M0 已通过并关闭。** 项目负责人于 2026-12-15 对上述五项政策回复“好的，继续”，据此确认：
1. 五类记忆分类及工作记忆边界。
2. 明确要求记住/用户纠正可形成有效记忆；模型推断只形成候选。
3. secret 永不保存；sensitive 第一版不自动检索、不注入模型。
4. 删除记忆默认不删除 Dialogue 原始聊天；删除抑制标记采用最小来源定位。
5. 备份删除清单属于未来恢复系统的强制上线门槛，不假装当前已实现。

进入 M1：先提交领域类型与 v4 migration 设计，再实现最小数据库结构与迁移测试；不自动激活 Identity、不发起真实模型请求、不开放 HTTP Memory API、不接入自动提取。

