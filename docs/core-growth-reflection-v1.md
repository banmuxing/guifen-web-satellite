# Growth Reflection v1：多经历复盘与候选经验提案

> **状态更新（2026-12-27）：** PR [#333](https://github.com/banmuxing/guifen-web-satellite/pull/333) 已合并并发布；用户已在 Unraid 部署 v34，生产数据库 v34 迁移与 SQLite 完整性检查均通过。Reflection API 已部署，但尚未运行：当前没有至少两条部署后可用的新经历，因此没有触发模型调用或生成候选。 用户逐项验收任务计划的正向经历采集已由 PR [#337](https://github.com/banmuxing/guifen-web-satellite/pull/337) 合并；新镜像 `ghcr.io/banmuxing/guifen-core:sha-2bbedc8ab561ed16af7f325c1ec56ef326360256`（Digest `sha256:7acba311efb7559bab9122f8893482821586b6faf368012bcca466e2939588e7`）已发布，CI #1589 与发布 #461 均通过，但生产 v34 尚未包含该改动。

## 1. 目标

Growth Memory v1 已建立确定性经历账本与人工审核式记忆入口。Growth Reflection v1 在此基础上增加模型辅助的多经历复盘：

- 只分析 Core 自动采集且已核验的经历，包括失败/不确定调用、失败/不确定研究执行、用户纠正记忆，以及所有步骤均经用户验收的完整任务计划；
- 至少需要两条新经历，最多读取 20 条；
- 模型只能生成候选，不拥有记忆确认、身份修改或工具授权能力；
- 每条候选必须引用 2–5 个本轮实际经历 ID；
- 候选只创建 `project` 类型的 `proposed/unconfirmed` Memory；
- 用户必须通过既有 Memory 确认流程激活。

## 2. 触发与预算

当前只提供管理员显式触发 API：

`POST /admin/api/growth-reflection/run`

请求必须包含精确确认语句：

`RUN GROWTH REFLECTION <principalId>`

这不是后台自动调度，也不会在每次对话或每次失败后自动调用模型。一次运行最多选择 20 条尚未被复盘或关联记忆的自动经历，并按 6,000 字符来源预算提前停止选择；完整 Prompt 上限 8,000 字符，输出最多 3 条候选，使用 Core 固定的 planning/reflection 输出预算。

只分析 `origin=automatic` 且状态为 `user_confirmed` 或 `system_verified` 的事件。手工写入的成长事件、原始用户消息、助手回复、Prompt、工具参数、网页正文不会进入模型输入。

## 3. 模型约束

模型收到的每条经历只有 ID、事件类型、主题、有限摘要和发生时间。系统提示要求：
- 不推断用户人格、身份、人口属性或用户偏好；
- 不把一次偶发错误提升为普遍规律；
- 经验必须由至少两个不同事件支持；
- 不编造状态、错误码、成功结果或解决方案；
- 只输出可审核的操作经验，不输出人格宣言；
- 不尝试确认、覆盖、撤回或删除记忆。

Core 再次验证 JSON schema、内容长度、来源 ID、来源数量、重复来源和敏感内容。来源 ID 不在本轮输入、已失效、被其他候选占用或内容命中敏感过滤的候选均被拒绝。完全重复的记忆不会重复创建；可能冲突的内容会标为 `potential_conflict`，仍需用户判断。

## 4. 防重复与故障恢复

- `growth_reflection_run_events` 对 (Principal, Growth Event) 唯一约束，防止同一经历被自动重复复盘。
- 每个 run 保存来源集合 SHA-256，每个事件另存 hash；模型返回后重新读取并核验来源集合。
- run 在模型调用前持久化为 running；Core 重启后改为 indeterminate，不自动重跑，避免未知模型结果被重复执行。
- 候选记忆、事件关联、审计和 reflection item 在同一 SQLite 事务内写入。
- 一条候选引用多个经历时，所有来源事件都关联同一个 Memory；确认、撤回、删除和证据失效会同步更新所有关联行。

## 5. 当前限制

- 只复盘自动采集的失败/不确定模型调用、失败/不确定只读工具执行和用户记忆纠正反馈。
- 尚未自动采集成功任务、用户验收、长期目标完成等成功经验。
- 目前只生成 `project` 类型操作经验，不自动修改 agent preference、viewpoint 或 Identity。
- 触发是管理员手动操作，不是持续后台自主运行。
- 不自动确认任何记忆，不自动执行候选中的操作建议。
- 还没有长期效果归因、错误复发率和候选准确率评测；这些必须由后续固定评测集验证。

## 6. 关键验收

- [ ] v34 migration 与 v33 数据无损兼容，foreign_key_check 通过。
- [ ] 只能读取同 Principal、automatic、已验证且尚未使用的经历。
- [ ] 两条以上经历和输入字符预算必须满足。
- [ ] 模型输入不包含原始用户消息、Prompt、工具参数或网页正文。
- [ ] 候选必须引用 2–5 条本轮实际事件；伪造 ID 被拒绝。
- [ ] 每条候选仍是 proposed/unconfirmed，需用户确认。
- [ ] 同一事件不重复复盘；running 在重启后成为 indeterminate，不自动重试。
- [ ] 多事件来源的记忆在确认、撤回、删除和来源失效时全部同步审计。
- [ ] CI、镜像发布和生产部署分别记录；生产升级前备份 Core 数据目录及 deletion ledger。
