# 阶段5：Memory 长期记忆系统验收记录

日期：2026-12-22  
目标分支：`core/main`  
验收基线：阶段4合并提交 `924983b9312ec4f7ef2f6724bf13e00a1e6d6407`

## 1. 阶段结论

**阶段5的 Core Memory 基础软件能力已完成代码复审；现有实现覆盖记忆提案、明确记住、确认、纠正、撤回、检索、物理删除、来源抑制、删除账本恢复和 Cognition 只读注入。** 本轮没有重复实现已经存在的成熟模块，主要工作是统一阶段验收边界与三层记忆架构的定义。

阶段5完成声明仅针对 Core 软件基础能力及其自动化测试，不代表 Unraid 生产数据库已完成全部 Memory migrations，不代表生产设备已经获得 Memory scopes，也不代表已在真实设备上完成完整 CRUD 验收。

## 2. 三层记忆架构

Core 不建立三份互相竞争的记忆数据库，而是把三个职责层分开：

1. **经历/原始记录层（Episodic source）**：Dialogue 持久化完整会话、轮次和消息，保留原始上下文与顺序。Memory 通过带 Principal 归属验证的来源引用关联原始消息，不复制整段对话作为权威事实。
2. **长期语义记忆层（Long-term Memory）**：SQLite 的 memory_items、memory_versions、memory_sources、memory_events 保存经过筛选的事实、偏好、关系、约定和项目记录；每条记录保留来源、确认状态、有效时间和版本轨迹。
3. **工作上下文层（Working Context）**：Cognition 在每轮请求中按 Principal、确认状态、有效期、敏感级别、来源抑制和检索相关性选择有限记忆；只向模型注入有界、标记为不可信资料的上下文，并在 invocation 中审计引用 ID 与策略版本。

三层的权威边界分别是 Dialogue、Memory 和本轮 Cognition。工作上下文是可重建的短期投影，不是新的长期事实来源；模型输出不拥有自动写入权。

## 3. 已实现能力复审

### 3.1 生命周期与来源

- 记忆提案默认处于 proposed/unconfirmed；调用方不能通过伪造字段直接把候选升级为已确认。
- 用户明确要求记住时走独立 remember 动作，来源必须是 user_remember_request，记录 explicit_remember_request 状态。
- 确认与纠正由可信用户 Actor 授权；纠正追加新版本，不覆盖历史正文，并保留变更原因和操作者。
- 撤回使条目退出默认检索；物理删除清除条目、版本、来源与全文索引正文。
- 来源解析器验证 Dialogue 消息存在、属于同一 Principal 且来源角色符合规则；外部 URL/导入来源保持 unverified，调用方不能自报 verified。
- Principal 隔离在 Repository 与 Service 层执行；跨 Principal 访问不泄露资源存在性。
- secret 永不保存；当前 sensitive 写入 fail-closed，不允许通过调用方布尔字段伪造授权。

### 3.2 检索与认知集成

- SQLite FTS5/trigram 提供确定性检索，并保留受限 SQL/instr 回退；无须引入独立向量数据库。
- 默认只检索 active、已确认、有效期内、非敏感且未受删除抑制的记忆。
- Cognition 只读检索并注入有限上下文；超限查询跳过检索而不裁剪用户消息。
- 检索失败会在模型调用前 fail-closed，不把“读取失败”伪装成“没有记忆”。
- 模型调用审计只保存记忆引用与策略版本，不复制私人记忆正文。
- 重复 requestId 复用原调用，不重新检索或重复调用模型。

### 3.3 删除账本与恢复

- 删除使用独立 append-only JSONL 哈希链、checkpoint、intent/commit 与 tombstone 抑制。
- 删除正文不写入账本；删除后保留最小必要审计元数据和来源抑制标记，防止旧来源重新导入。
- 账本异常时 Memory 操作 fail-closed；readiness 会反映账本健康状态。
- 阶段1 PR #226 增加账本重建 tombstone 与 SQLite tombstone 逐条比对；缺失、额外或字段不一致均 fail-closed。
- 恢复旧 SQLite 备份时，未完成 intent 可重新施加删除抑制；明确重新记住是受控的释放流程，不是普通导入绕过。

## 4. 自动化测试覆盖

现有 Core 测试覆盖以下关键边界：

- `memory.validation`：输入、来源、长度、敏感级别和状态校验。
- `memory.repository`：原子创建、Principal 隔离、来源归属、伪造确认拒绝、物理删除、索引清理、来源抑制和事务失败恢复。
- `memory.service`：授权端口、用户 Actor 要求、无授权拒绝、状态转换。
- `memory.search` / `memory.fts5`：检索过滤、排序、短词回退、索引一致性。
- `memory.deletion-ledger`：哈希链、checkpoint、损坏/丢失、未完成 intent、恢复重放和 SQLite tombstone 对账。
- `memory.routes`：设备认证、独立 Memory scopes、Principal 归属、Origin/输入校验和 API 错误语义。
- `cognition.memory`：只注入有限已确认记忆、上下文不可信标记、引用审计、重复请求去重、超限跳过和未授权时在 Provider 调用前失败。

自动化测试使用临时 SQLite 与 Fake Provider，不需要真实模型密钥，也不会产生真实模型费用。

## 5. 生产边界与未完成事项

以下项目不计入阶段5的自动化软件完成声明：

1. **生产数据库迁移**：当前代码登记迁移 v1–v22；是否已全部应用必须以生产 `migration plan` 和数据库查询为准。镜像更新不能证明迁移已执行。本轮没有执行生产迁移。
2. **生产设备权限**：Memory read/write/delete scopes 必须逐项显式授予；不因 Dialogue 配对成功而自动扩大权限。本轮没有修改生产设备权限。
3. **真实设备端到端验收**：尚未据此声明生产设备已完成记忆提案、明确记住、确认、纠正、撤回、删除及恢复验收。
4. **自动提取策略**：模型可协助提出候选，但全自动长期记忆提取/批量确认不在本阶段开放。
5. **冲突治理**：现有基础流程不提供自动事实冲突裁决；冲突不得由模型按置信度自行覆盖。
6. **敏感记忆**：sensitive 当前拒绝写入，secret 永不保存；未来若开放必须有独立用途授权、审计和最小披露设计。
7. **外部对象删除**：当前正文与 FTS 数据在 SQLite 内清理；未来若加入外部文件、向量索引或缓存，必须增加可恢复删除队列与逐项确认，不能声称 SQLite 事务覆盖外部资源。

生产升级仍须遵循现有独立副本演练、SQLite 与 deletion ledger 成对备份、迁移预检及明确生产操作授权流程。

## 6. CI 与发布证据

- 阶段4合并后 Core Service CI run [50982800560](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50982800560)：成功。
- 阶段4合并后 Core image publish run [50982800553](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50982800553)：成功。
- 以上验证的是阶段4合并基线，其中包含本报告复审的 Memory 代码；本次阶段5报告 PR 仅同步验收文档，不改变运行时代码。文档 PR 合并后应继续核对其自身触发的 CI。

## 7. 最终状态

`STAGE 5 MEMORY CORE SOFTWARE BASELINE: COMPLETE`  
`THREE-LAYER RESPONSIBILITY MODEL: DOCUMENTED`  
`PROPOSE / REMEMBER / CONFIRM / CORRECT / RETRACT: PASS (AUTOMATED TESTS)`  
`PRINCIPAL / SOURCE PROVENANCE: PASS (AUTOMATED TESTS)`  
`DETERMINISTIC RETRIEVAL / COGNITION CONTEXT: PASS (AUTOMATED TESTS)`  
`HARD DELETE / SUPPRESSION LEDGER / ROW RECONCILIATION: PASS (AUTOMATED TESTS)`  
`PRODUCTION MIGRATION / DEVICE SCOPES / REAL DEVICE CRUD: NOT VERIFIED`

阶段5基础软件能力完成；生产迁移、权限授予与真实设备验收继续作为独立部署验收工作，不得与代码完成混为一谈。
