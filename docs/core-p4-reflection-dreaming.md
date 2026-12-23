# Core P4 — Reflection & Dreaming

> 状态：首版已合并并发布（2026-12-23）。PR #259 已合并，Core CI 550/550 通过，依赖审计 0 vulnerabilities，Docker 构建及持久化数据卷启动 smoke test 通过。镜像 Tag：`ghcr.io/banmuxing/guifen-core:sha-cdc55221f33dad7e19835a363acf870207abb3c4`；Digest：`sha256:0974c61c1c5a45ceb313ce392057c777296b70df70c5d2d248d88071cfcb6241`。生产部署和真实数据验收仍由用户控制，migration v27 尚不能据此认定已应用。

## 1. 目标

让 Core 从已持久化的真实经历中发现可能长期有用的信息，形成可追溯、可审核的记忆候选，并通过低频、预算受控的反思机制整理经验。Reflection 是记忆候选生成器，不是事实裁判、身份编辑器或第二个 Agent。

## 2. 复用现有能力

- 复用 MemoryService、MemoryRepository、MemorySourceResolver 和 MemoryDeletionLedger。
- 复用现有 proposed/unconfirmed → user review/confirm 的记忆生命周期。
- 复用 Dialogue 持久化的 user messages 和 completed turns。
- 复用 ModelService.generatePlanning 及模型调用预算/审计入口。
- 不引入独立向量库、图数据库、外部 Agent Runtime 或第二套长期记忆。

参考方向：Letta 的 episodic/archival memory 分层，Mem0 的候选生命周期与显式更新边界，Graphiti 的时间/来源/冲突意识。这里只吸收设计，不引入上述项目运行时。

## 3. 运行规则

- 每个 principal 独立设置；自动反思默认关闭。
- 开启后，达到配置的已完成用户轮次数（默认 20）才排队。
- 管理员可显式发起单次反思；暂停状态下自动和手动任务都被拒绝。
- 单次运行默认最多 3 个候选、8,000 输入字符、2,048 输出 token；默认滚动 24 小时预算 16,384 token。
- 预算不足时在模型调用前暂停；已消耗模型预算的任务不允许通过 resume 再次付费重跑。
- Core 关闭时中止并等待当前任务；重启发现 running 任务则标记 indeterminate，不自动重试。
- 每次运行记录来源范围、SHA-256、策略版本、触发类型、状态、usage、候选结果与追加式事件。

## 4. 来源与隐私

- 只读取当前 principal、指定 conversation 中属于已完成 turn 的 user message；assistant 回复绝不作为用户事实来源。
- 生成前和生成后重新读取来源并核对哈希；来源变化则 fail-closed。
- 命中敏感/秘密过滤的原始消息不会发送给反思模型。
- 模型输出的每个候选必须引用本轮实际输入中的 1–3 个 user message ID；不在输入内的来源直接拒绝。
- 敏感/秘密候选拒绝；来源解析、所有权、删除抑制校验继续交由现有 MemorySourceResolver。
- 精确重复跳过；相关既有记忆只提示潜在冲突，不自动覆盖、合并或纠正。

## 5. 权限边界

内部反思授权仅允许 propose/read/search，不允许 remember、confirm、correct、retract 或 delete。所有候选保持 proposed/unconfirmed，由现有管理审核流程处理。

Reflection 不得：
- 自动确认用户事实或用户偏好；
- 自动更新 Identity/personality 版本或桂芬儿观点；
- 修改设备权限、工具权限、模型凭据或系统配置；
- 验证或创建已确认的 Growth Event；
- 触发写入、删除、发布、购买、账户操作或智能家居控制。

## 6. 管理 API

所有路由仍受现有 LAN 管理认证与 Origin 检查保护：

- GET/PUT `/admin/api/reflection/settings`
- POST `/admin/api/reflection/run`
- GET `/admin/api/reflection/runs`
- GET `/admin/api/reflection/runs/:runId`
- POST `/admin/api/reflection/runs/:runId/resume`（仅未消耗模型预算的 paused run）

## 7. 数据迁移

Migration v27 新增：
- per-principal reflection settings；
- reflection runs；
- immutable run items；
- append-only reflection events。

运行审计不替代 Memory 记录；候选仍写入现有 Memory 表及来源系统。生产迁移必须遵循生产备份、迁移预检和用户部署授权，不在开发阶段触碰生产数据库。

## 8. 验收清单

- 默认关闭；开启后按完成用户轮次排队。
- principal/conversation 隔离。
- 只采集已完成 turn 的 user messages。
- 来源哈希变化 fail-closed。
- 敏感原文不发送给模型，敏感候选拒绝。
- 来源 ID 必须属于本轮输入。
- 候选保持 proposed/unconfirmed，内部授权不能确认。
- 精确重复抑制与潜在冲突提示。
- 日预算、暂停、关停和中断恢复。
- append-only 审计。
- Admin API 输入校验及既有 LAN/Origin 保护。
- 完整 Core 测试、依赖审计、Docker build、healthcheck parity、persistent-volume startup smoke test。

## 9. 已知范围边界

当前 P4.1 是记忆候选反思流水线的首个垂直切片，不等于完整自主成长系统。后续仍需基于实际评测决定是否增加候选过期/重新验证、跨会话主题归纳、Growth Event 提案与更丰富的复盘报告；任何 Growth Event 的确认仍须满足既有证据和用户确认规则。P4 不自动改变 Identity。
