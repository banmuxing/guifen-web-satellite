# 阶段4：Dialogue 对话连续性系统验收记录

日期：2026-12-22  
目标分支：`core/main`  
验收基线：`8230a0e484d9f2409e961a2754d5f361474bc278`

## 1. 阶段结论

**Core 1.0 原路线阶段4的 Dialogue 基础目标已由现有实现满足。** 本轮对代码、SQLite 仓储、Cognition 编排、HTTP 路由和回归测试进行了复审。没有为了制造改动而重写成熟实现；本阶段主要工作是把此前分散在代码与设计文档中的真实能力、验收边界和剩余事项统一归档。

本阶段完成结论覆盖：会话与消息持久化、Principal 隔离、消息顺序、requestId 幂等、模型调用生命周期、同会话串行、上下文窗口、断线后结果查询、重启恢复和交付状态独立。它不代表历史摘要、长期记忆自动提取、跨进程分布式队列或完整 Continuity 阶段已完成。

## 2. 领域与持久化

当前 Dialogue 以 SQLite 为唯一权威历史：

- `principals`、`conversations`、`dialogue_turns`、`dialogue_messages` 持久化主体、会话、轮次和消息。
- 每个会话由数据库维护单调递增的 `sequence_no`；消息分配与写入在短事务中完成。
- 会话支持 active/archived；归档保留原始历史，并拒绝新消息。
- 会话列表与历史消息采用有上限的分页；普通历史读取最多 200 条，Cognition 上下文窗口最多 20 条近期消息。
- 用户消息最大长度由 API 层限制为 16,000 字符，仓储层再以 32,000 字符作防御性上限；助手消息也有持久化上限。
- 所有查询通过 principal 与会话归属约束隔离；跨 Principal 读取返回资源不存在，不泄露资源存在性。

## 3. requestId 幂等与状态语义

- `requestId` 在 Principal 范围内唯一；同一 ID、同一会话、同一内容重放返回原 turn，不新增消息、不再次调用模型。
- 同一 ID 被用于不同内容或不同会话时，返回 `DIALOGUE_IDEMPOTENCY_CONFLICT`。
- 新请求在 SQLite immediate transaction 中完成 turn、user message 和序号分配，避免部分写入。
- Turn 状态明确区分 accepted、processing、completed、failed、indeterminate。
- 只有可确定的失败才标记 failed；无法确认 Provider 是否已处理的结果保持 indeterminate。
- 状态查询是只读操作；不把 not found 或 indeterminate 解释成未执行，也不自动重发原 requestId。

## 4. Cognition 编排与顺序

- 新用户消息先持久化为 accepted，再进入 Cognition/Model 调用；网络请求不持有 SQLite 写事务。
- Cognition 在同一进程内按 `principalId + conversationId` 串行执行，确保后一个请求在前一个 Core 处理路径结束后组装上下文。
- SQLite `claimInvocation` 事务再次检查 earlier accepted/processing turn，阻止重复 claim 和越序执行；这是持久化层的第二道保护。
- 如果 Core 曾在持久化 accepted 后、claim invocation 前退出，后续请求会按 FIFO 查找并排空更早的 accepted turn。
- 每个 turn 只能 claim 一次模型 invocation；重复请求返回已有 invocation 状态。
- 上下文从 Core 已提交历史中读取，按消息序号排序，并使用固定安全上下文、当前 Identity 投影和经过筛选的 Memory 资料。
- 当前窗口有明确上限；历史原文仍保留在 Dialogue，不会因窗口裁剪而删除。
- 不同 conversation 使用独立串行队列。

## 5. 断线、重启与交付

- 浏览器断开不会自动取消已经进入 Core 的模型处理；模型结果仍可持久化，客户端可通过 requestId 查询。
- 完成结果可通过只读 request status API 重新取回；重复提交相同 requestId 不会再次调用模型。
- Core 启动时，遗留 pending model invocation 会转成 indeterminate，并同步更新对应 processing turn；不伪造失败或成功。
- indeterminate 请求不自动重放；后续新消息使用新 requestId，并根据真实持久化历史继续。
- Delivery disposition（例如 abandon_delivery）独立记录，不篡改 Turn 状态、不取消模型执行、不重新提交请求。
- pending turn 恢复采用固定 snapshot/high-water mark 与 rowid FIFO cursor，避免分页过程中新增请求混入旧快照；超过客户端恢复容量时由 Satellite fail-closed 处理。

## 6. HTTP、安全与设备边界

- Dialogue API 使用已配对设备认证与独立 `dialogue:read` / `dialogue:write` scope。
- 写操作检查允许的 Origin，并按设备实施写入速率限制。
- 会话、消息、turn 和 request status 查询均按 Principal 隔离。
- 请求 body 使用 schema 限制；分页参数、时间戳、requestId 和 disposition reason 均校验。
- 响应设置 `cache-control: no-store`。
- capabilities 明确报告 requestId 协议、幂等和状态查询能力；不宣称支持 event resume（当前 `eventResume=false`）。
- 本阶段没有开放未认证的公网聊天接口；没有将 Satellite 本地存储升级为历史权威。

## 7. 自动化回归覆盖

当前测试覆盖包括：

- Dialogue repository/service：主体隔离、会话归属、幂等重放与冲突、归档、序号和历史分页、状态转换、pending FIFO 快照分页、delivery disposition。
- Dialogue routes：未认证拒绝、跨 Principal 访问隔离、Origin 拒绝、写入限流、请求状态查询、分页校验、断线后完成结果恢复与重复请求不重复调用。
- Cognition：同请求并发 claim 仅一次、indeterminate 不重试、同会话排队、每条请求从前一条已提交历史构建上下文、accepted orphan FIFO 恢复、Core 重启恢复、上下文预算拒绝。
- SQLite 集成测试使用真实临时数据库与 fake model transport；不依赖真实 Provider Key、不产生真实模型调用费用。

重点测试名称包括：

- `queues a later turn behind an earlier in-flight turn`
- `serializes independent requests per conversation and builds each turn from the preceding committed history`
- `drains multiple orphaned accepted turns in FIFO order before the new turn`
- `resumes an accepted turn after a Core restart using the same request identity`
- `completes an in-flight request after the browser connection is aborted and replays without another model call`
- `keeps uncertain provider outcomes indeterminate and never retries on replay`

## 8. CI 证据与发布边界

本次审查基线的代码来自阶段3文档 PR 之前的 Core 主线提交；阶段3 PR 仅增加文档，没有改动本阶段代码。

- Core Service CI run [50977274313](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50977274313)：成功，包含依赖审计、构建与测试、Docker 构建、容器启动和持久化卷 smoke test。
- Core image publish run [50977274337](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50977274337)：成功。
- 这两个 run 是现有代码基线的 CI/镜像证据，不是本次文档 PR 新触发的代码构建。

本轮不修改生产数据库、不执行生产迁移、不切换生产模型、不更新 Unraid 容器、不修改 Caddy/网络，也不做生产故障注入。

## 9. 明确不纳入阶段4完成声明的事项

1. 历史摘要/压缩与原文引用体系尚未实现为完整产品能力。
2. 记忆提取仍属于 Memory/Cognition 后续阶段，不由 Dialogue 自动执行。
3. 同会话串行队列的内存队列属于单个 Core 进程；SQLite invocation claim 提供持久化防重与顺序保护，但这不是跨多副本分布式调度器。
4. capabilities 当前不支持流式事件断点续传（event resume）。
5. 生产环境异常崩溃、网络分区和多副本竞争的故障注入未在生产执行；隔离环境自动化覆盖不等于生产演练。
6. 用户导出、保留期限和完整删除政策需要独立数据治理设计。

## 10. 最终验收状态

`STAGE 4 DIALOGUE BASELINE: COMPLETE`  
`PERSISTED CONVERSATIONS / MESSAGES: PASS`  
`PRINCIPAL ISOLATION / REQUEST IDEMPOTENCY: PASS`  
`SEQUENCE / PER-CONVERSATION ORDER: PASS`  
`CONTEXT WINDOW / HISTORY PRESERVATION: PASS`  
`DISCONNECT / STATUS QUERY / RESTART RECOVERY: PASS (AUTOMATED TESTS)`  
`DELIVERY STATE SEPARATION: PASS`  
`AUTHORIZATION / ORIGIN / RATE LIMIT: PASS`  
`CI / DOCKER / PERSISTENCE SMOKE: PASS`

历史摘要、跨进程调度、事件续传和生产故障演练仍按第 9 节单独跟踪。
