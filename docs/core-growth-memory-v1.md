# Growth Memory v1：经历证据与审核式记忆形成

> **状态更新（2026-12-27）：** PR [#332](https://github.com/banmuxing/guifen-web-satellite/pull/332) 已合并并发布；生产 Unraid 已部署包含 v33 的 Core v34，v33/v34 迁移均已核验通过。自动采集代码已部署，**生产真实事件采集仍待首次端到端验证**：当前成长表为空，已知历史失败发生在该代码部署前。 用户逐项验收任务计划的正向经历采集已由 PR [#337](https://github.com/banmuxing/guifen-web-satellite/pull/337) 合并（commit `2bbedc8ab561ed16af7f325c1ec56ef326360256`）；PR CI #1586、合并后 Core CI #1589 和镜像发布 #461 均通过。新镜像 `ghcr.io/banmuxing/guifen-core:sha-2bbedc8ab561ed16af7f325c1ec56ef326360256`，Digest `sha256:7acba311efb7559bab9122f8893482821586b6faf368012bcca466e2939588e7`；生产 v34 尚未包含该改动，需用户更新 Core 后才生效。

## 1. 目标与边界

Growth 不把模型自述当作经历，也不允许模型直接确认自己的结论。v1 先建立一条窄而完整、可审计的纵向链路：

1. Core 在权威业务记录写入时采集确定性经历事件；
2. 事件关联原始记录 ID、Principal、状态和时间；
3. 系统验证只证明可由数据库确定的事实，不代替用户确认语义；
4. 已验证事件可以经管理员明确提交为长期记忆提案；
5. 提案保持 `proposed/unconfirmed`，只有用户明确确认后才进入 active 记忆；
6. 记忆确认、撤回和删除均回写成长事件关联状态及审计。

v1 不自动生成“桂芬儿人格结论”，不自动覆盖 Identity，不自动确认偏好或观点，不自动授予工具/设备权限。

## 2. 自动采集的事件

当前自动记录四类有确定性来源的经历：

- **模型调用失败或不确定**：`failed` / `indeterminate` invocation；Core 重启恢复的 pending invocation 也会记录为 indeterminate。
- **只读研究工具失败或不确定**：`failed` / `indeterminate` research execution；重启恢复的 pending execution 也会记录为 indeterminate。
- **用户纠正已保存记忆**：从 `memory_events.corrected` 记录纠正反馈，不复制记忆正文或用户输入。
- **用户逐步验收完成的 Core 任务计划**：只有计划所有步骤均完成、每一步均有证据引用且通过用户明确验收时，才记录 `activity_completed`；跳过步骤、仅达到终态或部分完成不会形成成功经历。只保存计划 ID/hash 与验收步骤数量，不复制目标原文、步骤内容或结果摘要。

自动事件使用唯一的 (principal, evidence kind, evidence ref, event type) 来源约束，重复调用幂等。自动事件与其来源记录在同一个 SQLite 事务中写入。系统验证表示记录存在、归属匹配、状态匹配，不代表模型从事件中推导出的任何经验结论都正确。

成功模型调用和成功工具执行暂不逐条生成 Growth 事件，避免把高频遥测噪声伪装成成长经历。当前只采集 Core 任务计划中所有步骤均经用户验收的完整完成结果；它证明的是计划步骤通过验收，不等于长期目标或现实效果已经达成。后续仍需独立记录随访结果、效果归因和反复验证。

## 3. 证据核验

- `dialogue_message` 必须指向属于该 Principal 的原始 user 消息，且对应 turn 已完成；语义关系仍须用户明确确认。
- `model_invocation` 只允许把 failed / indeterminate 结果作为自动经历；普通 completed 调用不能被标成失败经验。
- `research_tool_execution` 必须通过 execution -> invocation 关联验证 Principal，且执行状态必须是 failed / indeterminate。
- `memory_event` 仅接受属于该 Principal 的 user-actor `corrected` 事件。
- `device_event` 只核验记录归属；事件与成长结论的语义关系须用户确认。
- `external_record` / `user_confirmation` 不声称 Core 独立核实外部内容，必须显式确认；外部记录还要求 HTTPS locator。

审计摘要会区分“系统核验记录状态”和“用户确认语义关系”，不能把前者夸大成后者。

## 4. 成长事件到长期记忆

管理员可对已验证事件调用：

`POST /admin/api/growth-events/:eventId/propose-memory`

请求包含 Principal、现有 Memory 类型、记忆正文、重要性，以及精确确认语句：

`PROPOSE GROWTH MEMORY <eventId>`

Core 会：
- 重新检查事件归属和验证状态；
- 将 source kind 映射为 `agent_experience`、`agent_preference` 或 `agent_viewpoint`；
- 使用现有 MemoryRepository 和 MemorySourceResolver；
- 写入一条 `proposed/unconfirmed` 记忆；
- 建立 `growth_event_memory_links` 关联，并写入 `memory_proposed` 审计。

这一步是审核式提案，不是自动记忆写入。现有 `POST /admin/api/memories/:memoryId/confirm` 仍是独立确认门槛。确认后链接变为 active；撤回变为 retracted；删除变为 deleted。若用户删除了某条作为纠正证据来源的原始记忆，Core 会解除该纠正事件的验证状态，并撤回依赖它的 Growth 派生记忆，防止被删除来源继续支撑已激活记忆。删除仍受独立 Memory deletion ledger 保护。

## 5. 隐私与权限

自动经历仅保存事件类型、有限摘要、状态码、来源 ID 和必要元数据；不保存 Prompt、用户原始消息、模型输入、工具参数或网页正文。用户记忆纠正只记录“发生了纠正”，不复制被纠正内容。

Growth 路由仍受现有 Core Admin LAN、Origin、登录会话和 no-store 边界保护。Growth 事件按 Principal 隔离；跨 Principal 证据不得验证或形成记忆。

## 6. v1 不包含的能力

- 自动从成功任务中抽象通用经验；
- LLM 自动反思多条经历并生成记忆提案；
- 自动偏好/观点更新；
- 成长目标、技能评测、行为实验和效果归因；
- 自动将记忆提案确认为 active；
- 记忆质量的自动回滚决策。

Growth Reflection v1 已在独立设计文档 [core-growth-reflection-v1.md](core-growth-reflection-v1.md) 进入实现：管理员手动触发模型分析至少两条已核验经历，生成 project/proposed/unconfirmed 候选。它仍不是持续后台自主学习；成功经验采集、自动效果归因和固定评测集仍属后续工作。

## 7. 验收清单

- [ ] Migration v33 在 v32 数据库上无损升级，foreign_key_check 通过。
- [ ] 模型失败与重启不确定状态自动记录，重复采集幂等。
- [ ] 研究工具失败与重启不确定状态自动记录，且 Principal 从 invocation 关联确认。
- [ ] 用户纠正事件被记录，但正文不进入 Growth 摘要。
- [ ] assistant 消息不能作为 dialogue user evidence。
- [ ] completed model invocation 不能作为失败经验核验通过。
- [ ] 已验证事件可生成 proposed/unconfirmed Memory。
- [ ] 用户确认、撤回、删除同步更新 Growth link 状态。
- [ ] 删除作为纠正证据来源的原始记忆时，相关 Growth 事件失效，派生记忆被撤回且不再召回。
- [ ] Core CI、依赖审计、Docker build 和持久化 smoke test 通过。
- [ ] 镜像发布后，仍需独立备份与生产迁移验收；不得把 CI/发布等同于生产部署。
