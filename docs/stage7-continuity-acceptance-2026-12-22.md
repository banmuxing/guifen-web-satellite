# 阶段7：Continuity 连续性与恢复验收记录

日期：2026-12-22  
目标分支：`core/main`  
验收基线：阶段6合并提交 `b41388cd93223eb6636aa012c83560591c8984c9`

## 1. 阶段结论

**阶段7基础连续性能力已完成源码复审与自动化覆盖核对；本轮没有发现需要另造第二套恢复系统的缺口，因此不重复实现已有能力。** Core 已持有会话、消息和请求执行状态的权威记录；Satellite 已具备设备作用域的浏览器 Outbox、请求关联、断线重连、历史恢复、FIFO pending 恢复、容量保护和显式不确定交付处置。

本阶段完成的是现有软件能力的连续性审查与验收归档，不应误读为所有终端上的实时流式续传、生产故障演练或多终端真实交互均已完成。本轮不修改运行时代码，不执行生产数据库迁移，不改变设备权限，不部署或重启生产容器。

## 2. 连续性权威边界

- **Core 是唯一权威源**：会话、消息 ID、turn/requestId、序号、执行状态与交付处置保存在 Core SQLite。
- **Satellite 是终端与传输日志**：浏览器 Outbox 只保存有界、设备作用域的交付记录，不成为第二套聊天历史数据库。
- **历史与交付状态分离**：加载历史不会创建发送任务；页面刷新不得把旧消息当作新请求提交。
- **请求身份不可复用**：每个新用户意图使用新的 requestId；恢复和状态核对始终沿用原 requestId。
- **不确定状态不猜测**：accepted/processing/indeterminate 不得被客户端自行推断为成功或失败；不自动重发 indeterminate。
- **最小权限不变**：终端只通过 Core 公共 API 工作；身份、记忆、模型选择与执行策略仍由 Core 管理。

## 3. Core 侧能力复审

### 3.1 持久化与幂等

DialogueRepository 在 SQLite 事务中创建 turn 与用户消息，并按 Principal + requestId 查重。相同 requestId 只有在内容指纹和 conversationId 一致时才幂等复用；内容或会话冲突拒绝。消息序号由会话记录事务分配。

### 3.2 重启与崩溃恢复

Core 启动恢复将未完成的 accepted/processing invocation 转为 indeterminate，保留原 turn、requestId 和审计记录。状态查询读取持久化状态，不会重新执行模型调用。较早未决执行状态参与会话顺序保护，后续请求不会越过仍在执行的前序请求。

自动化证据包括：

- `core-process-crash-recovery.test.ts` 使用独立临时 SQLite、子进程和真实 SIGKILL，验证进程崩溃后的 indeterminate 恢复、原 requestId 可查询及后续 turn 行为。
- Dialogue repository/service/routes 与 Cognition 集成测试覆盖幂等、并发 claim、状态转换、Principal 隔离、请求状态查询及拒绝路径。
- 阶段4验收报告记录了 pending→indeterminate、重复 requestId 不重复调用、前序 indeterminate 顺序屏障等自动化测试。

这些是隔离自动化证据，不等于对生产 Core 制造 SIGKILL 或网络分区。

### 3.3 交付处置

Migration v19 的 `dialogue_delivery_dispositions` 独立记录用户明确选择的 `abandon_delivery`。它不会把原 turn/invocation 改成 completed/failed，不会证明 Provider 未执行，不会取消 Provider 工作，也不会重发请求。只有 indeterminate turn 可被处置；重复处置幂等。

## 4. Satellite 侧能力复审

### 4.1 断线重连与状态恢复

CoreBackendAdapter 使用有界退避重连；恢复流程先认证并校验 Core capabilities，再加载会话历史、读取固定快照 pending requests，并按原 requestId 查询/协调状态。状态查询是只读操作，不会隐式 POST 原请求。

### 4.2 浏览器 Outbox

BrowserCoreDeliveryOutbox 在网络提交前同步保存交付记录；按本地 terminal ID 与已认证 Core device ID 共同隔离。加载时校验版本、记录结构、数量、大小、唯一 messageId/requestId；损坏数据 fail-closed。页面关闭前处于 sending/waiting-reply 的记录恢复为 uncertain，而不是重新提交。

Outbox 有界最多 132 条；新消息队列上限 32；请求追踪/恢复上限 128。Core 固定快照扫描上限为 1,000 条未决记录。超过容量时拒绝部分恢复、暂停派发并明确报告，不静默截断。

### 4.3 FIFO 与跨会话关联

恢复记录保留原 conversationId、turnId、sequenceNo。Core 使用不可变插入顺序 rowid 固定快照并分页；Satellite 校验完整分页、cursor 和记录关联后再整体恢复。多会话恢复采用有界全局 FIFO；回复仍携带原会话身份，不能误投递到当前打开的聊天窗口。

### 4.4 Nestor 兼容性

Nestor 继续使用既有 legacy adapter/delivery manager；Core requestId、rowid、API cursor 和 Outbox 机制不渗透到 Nestor 的传输实现。共享 UI 通过 BackendSessionController 统一调用边界。

## 5. 自动化覆盖与安全不变量

当前仓库测试与验收文档覆盖以下关键行为：

- Core 重启/进程崩溃后 pending 状态转 indeterminate；不重复调用模型。
- 相同 requestId 幂等；不同内容/会话复用 requestId 被拒绝。
- 固定快照分页、游标递进、并发新增排除在旧快照之外。
- 多页 pending 恢复、FIFO 顺序、原 requestId 保留。
- Outbox 32/33 队列边界、128/129 请求追踪边界、132 条持久化记录上限。
- 记录损坏、关联冲突、非法状态、游标异常与容量溢出均 fail-closed。
- uncertain 状态查询不重发；明确 4xx 与未知网络/5xx 结果不混淆。
- 恢复不完整时暂停新指令输入，并禁止手动录音/自主监听入口绕过保护。
- late event 按原 requestId 关联，不能覆盖其他请求的状态或定时器。

对应专项说明见：
- [Conversation history and delivery state are independent](conversation-history-delivery-decoupling-2026-12-20.md)
- [Core delivery disposition contract](core-delivery-disposition-v1.md)
- Satellite [correlated pending FIFO recovery](https://github.com/banmuxing/guifen-web-satellite/blob/satellite/main/docs/correlated-pending-fifo-recovery-2026-12-16.md)
- Satellite [recovery incomplete browser acceptance](https://github.com/banmuxing/guifen-web-satellite/blob/satellite/main/docs/recovery-incomplete-browser-acceptance-2026-12-17.md)

## 6. 尚未完成、不得夸大的事项

1. **事件续传未实现**：Core capability 明确声明 `eventResume: false`。当前 Core REST API 以完整助手消息映射为输出事件，不提供真正 SSE delta 续传或全局 stream cursor。
2. **多实例调度未实现**：Core SQLite 当前要求单一 Core 实例；会话串行队列不是跨多实例分布式租约/调度器。
3. **多终端真实并发验收未完成**：Core 权威历史与各设备独立 Outbox 的设计已具备，但本阶段没有进行两个真实终端同时发消息、互相刷新和延迟回复的生产验收。
4. **生产故障演练未执行**：未在 Unraid 生产环境制造 Core 崩溃、网络分区、Provider 中断或浏览器 Outbox 损坏。
5. **真实设备连续性闭环仍需逐项记录**：代码/CI 通过不能代替生产镜像部署、设备真实消息、断线恢复和重启期间请求恢复证据。
6. **跨设备 Outbox 不共享**：每台设备的本地传输日志相互隔离；跨设备一致性依赖 Core 持久化历史与 request status，而非复制浏览器本地队列。

这些事项是后续独立能力或生产验收，不应阻止把当前已实现的基础连续性能力如实归档。

## 7. 生产与安全边界

本轮只读审查 GitHub 代码与文档，没有连接 Unraid、读取生产 SQLite、运行生产请求、改变 Identity/Memory/设备 scopes、执行 migration、修改 Compose/Caddy/Nginx 或重启任何容器。阶段7文档与 CI/镜像发布成功也不代表生产部署。

## 8. 最终状态

`STAGE 7 CONTINUITY BASELINE: COMPLETE (SOURCE REVIEW + AUTOMATED COVERAGE)`  
`CORE PERSISTED HISTORY / REQUEST IDEMPOTENCY: PASS (AUTOMATED TESTS)`  
`CORE PROCESS CRASH / INDETERMINATE RECOVERY: PASS (ISOLATED AUTOMATED TEST)`  
`SATELLITE OUTBOX / FIFO / CAPACITY GUARDS: PASS (AUTOMATED TESTS)`  
`RECONNECT / READ-ONLY STATUS RECONCILIATION: IMPLEMENTED`  
`CROSS-CONVERSATION REQUEST CORRELATION: IMPLEMENTED`  
`NESTOR LEGACY TRANSPORT ISOLATION: PRESERVED`  
`EVENT RESUME / DISTRIBUTED MULTI-INSTANCE SCHEDULING: NOT IMPLEMENTED`  
`MULTI-TERMINAL LIVE ACCEPTANCE / PRODUCTION FAILURE DRILL: NOT VERIFIED`

阶段7基础连续性能力完成复审并归档。下一阶段应围绕真实设备端到端验收、可恢复流式事件协议和跨终端实时同步分别立项，不得把它们混写为本阶段已完成。
