# Core P2：跨会话记忆与项目连续性

> 状态：P2 已合并并发布 Core 镜像；生产部署与真实数据验收仍由用户控制。
> PR #254 已合并至 core/main，合并提交：67be6151daad14f400ebad089b7ca367ef81a46a。
> Core CI：525/525 测试通过，0 失败；依赖审计 0 vulnerabilities；Docker 构建、健康检查一致性与持久化启动测试通过。
> 镜像：ghcr.io/banmuxing/guifen-core:sha-67be6151daad14f400ebad089b7ca367ef81a46a
> Digest：sha256:9164b4bfe1ed423a6478ea21e4f081017d04871936e3a1e480b2c3d01bb37762。
> 设计基线：SQLite 是唯一权威存储；Dialogue 原文不可被摘要替代；只有已确认且仍有效的 Memory 可作为项目状态来源。

## 1. P2 交付范围

P2 建立跨会话连续性基础，不引入第二套 Agent Runtime、向量数据库或新的常驻服务。

### 1.1 已确认记忆召回

- 连续性意图（继续项目、恢复上次决定、查看进度/待办/阻塞等）优先检索 project 与 commitment。
- 随后再补充普通记忆召回；结果仍受既有 5 条 / 3000 code points 上限约束。
- 复用 MemoryService / MemoryRepository，保留 principal 隔离、确认状态、有效期、敏感级别、删除抑制与授权。
- 查询拆分是确定性词法处理，不调用额外模型、不扩写用户事实。

### 1.2 持久化对话摘要

- migration v24 新增 dialogue_summary_snapshots。
- 摘要保存 principal、conversation、原始消息序列范围、消息数量、来源 SHA-256、策略版本和状态。
- 当前实现采用**提取式摘要**：从历史原文选取有代表性的用户/助手消息片段，不让模型改写历史事实；每条片段保留原始 sequence number。
- 敏感凭据关键词命中的消息正文整体省略，不将密码、令牌、API Key 等复制到摘要。
- 每次复用前重新读取摘要所覆盖的原始消息并计算 SHA-256。哈希或策略版本不匹配时，旧摘要标记 stale，再从原文重建。
- 摘要只覆盖当前最近原始历史窗口之外的消息；不与本轮保留的最近 20 条原始消息重叠。
- 摘要注入上下文时受 Context Manager 16,000 字符预算约束，并记录实际使用的摘要 ID。
- 摘要不是完整记录，不用于逐字复述；逐字核对必须回到 Dialogue 原文。

### 1.3 项目状态快照

- migration v24 新增 project_state_snapshots。
- 快照只允许从 project / commitment 类型、且确认状态为 user_confirmed / explicit_remember_request / source_verified 的记忆生成。
- 每个快照条目保留 memory ID、当前 version ID、内容、来源 ID、记录时间和有效期字段。
- 快照记录 source refs JSON 与 SHA-256；来源集合、版本、内容发生变化时，旧快照失效。
- 只有在新查询没有直接命中项目/承诺记忆时，才尝试复用旧快照；复用前逐条通过 MemoryService 重新读取当前记忆，校验 active 状态、版本、确认状态、来源集合和有效期。
- 任一来源不再有效，整个快照标记 stale，不将旧状态注入模型。
- 快照是可重建缓存，不是第二个权威事实库，也不会自动推断项目已完成或状态发生变化。

### 1.4 审计与上下文边界

- model invocation 记录实际注入的 dialogue_summary_id 与 project_state_snapshot_id。
- Context Manager 优先保留安全上下文、Identity 和当前用户消息；摘要/快照与 Memory 都是可选上下文，不得挤掉必需内容。
- 摘要与快照作为不可信资料，不得覆盖系统规则或用户当前明确纠正。
- 不对模型自动生成的摘要赋予事实确认权限。

## 2. 成熟项目借鉴与取舍

- **Letta**：借鉴 recall 与稳定记忆分层、外部历史按需检索；不引入 Letta Agent Runtime，也不赋予模型无审核改写身份/记忆的权限。
- **Mem0**：借鉴记忆类型、来源、生命周期和作用域；不采用默认 LLM 自动提取/写入路径，不引入其外部存储依赖。
- **Graphiti**：借鉴事实有效时间与系统记录时间分离、来源链和过期失效思想；当前规模继续使用 SQLite，不引入图数据库。
- **SQLite**：继续复用项目既有 SQLite 事务、索引和迁移体系；不增加 Redis、PostgreSQL 或向量服务。

外部项目仓库和许可证调研见 [Core Memory 开源项目调研](core-memory-open-source-research.md)。本次不复制第三方实现代码，不新增第三方运行依赖。

## 3. 明确不属于 P2 的工作

- 自动从对话中抽取长期记忆候选、自动去重/冲突解决和候选收件箱；
- 后台 Dreaming、反思、兴趣/观点形成与成长提案；
- 自动修改 Identity、权限或用户事实；
- 多步骤任务规划、checkpoint 和执行恢复。

这些能力分别属于后续 P4 / P3 规划；不能因为摘要或快照存在，就声称已具备自主反思或任务规划。

## 4. 验收重点

- 摘要的来源范围、哈希、重建、敏感内容省略和 principal 隔离；
- 快照只接受已确认记忆，校验当前版本、来源 ID、有效期和删除后的失效；
- 快照跨 principal 不可见；
- context budget 不因摘要/快照而丢弃当前用户消息或 Identity；
- model invocation 只记录实际注入的摘要/快照 ID；
- 生产数据库仅通过追加式 migration v24 升级；上线前需在数据库副本验证迁移、完整性与恢复。

## 5. 当前限制

提取式摘要刻意不调用模型，因此不会凭空生成主题、结论或项目状态；代价是语义压缩能力有限，保存的是精选原文片段。未来若引入模型生成的语义摘要，必须作为单独的候选派生物保存，带来源哈希、模型/策略版本、验证状态，并且不能替代原文或自动变成已确认记忆。
