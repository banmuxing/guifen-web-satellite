# Backend Protocol v1 一致性规格（Conformance Specification）

状态：**规范草案 v1.0；Core 已实现 request-id + status-query 子集，尚未通过完整协议 v1 conformance。**

本文定义任何声称支持 `BackendCorrelationCapability.mode = "request-id"` 的后台必须满足的可观察行为。它是服务端、传输适配器和未来自动化 conformance suite 的共同验收依据，不代表当前 Nestor 0.7.0 已支持这些能力。

## 1. 目标与适用范围

必须保证：

1. 一条逻辑用户请求有稳定的 `requestId`，其重复提交不会重复执行。
2. 请求输出、失败和完成事件只能归属于对应 `requestId`。
3. `request.accepted` 只确认接收，不代表任务完成。
4. `request.completed` 只能在完整输出已持久化且可恢复后发出。
5. 断线后可以权威查询请求状态，或从事件游标无缺口恢复。
6. 唤醒通知与用户请求隔离，不占用请求 FIFO，也不能完成用户请求。

本规格覆盖协议语义、持久化边界、恢复语义和故障注入。它不规定 HTTP/WebSocket/gRPC 等具体传输，不规定模型供应商，也不规定 UI 展示。

关键词 **MUST / MUST NOT / SHOULD / MAY** 按规范性要求理解。

## 2. 能力声明与协商

服务端或可信握手结果只有在以下条件全部成立时，才能声明：

```ts
{
  mode: "request-id",
  protocolVersion: 1,
  idempotency: true,
  statusQuery: boolean,
  eventResume: boolean
}
```

- `statusQuery` 与 `eventResume` 至少一个为 `true`。
- 声明必须来自真实服务端能力协商或受信任的服务端配置；客户端不能根据 SDK 类型、连接成功或单次请求行为自行推断。
- 若能力声明与运行时行为矛盾，适配器 MUST 将连接/请求标记为协议故障，不能降级伪装成严格模式。
- 不支持 v1 的后台 MUST 声明 `legacy-uncorrelated`，不得通过包装旧的纯文本回调来伪造 requestId。

## 3. 请求身份与幂等语义

### 3.1 首次提交

`request.submit` 必须包含非空 `requestId`、`protocolVersion: 1`、`kind: "user-message"` 和非空 `text`。

服务端 MUST 在接受请求时，将 `requestId` 与规范化后的请求内容、请求状态及幂等记录建立原子关联。服务端必须定义幂等记录的持久化范围和保留期限；保留期限不得短于该请求仍可能被客户端恢复或重试的期限。

### 3.2 同 ID、同 payload 重复提交

对同一 `requestId` 和完全相同的逻辑 payload：

- 服务端 MUST 将其视为同一逻辑请求。
- 服务端 MUST NOT 创建第二个执行实例、再次调用模型/工具或重复产生副作用。
- 若原请求仍在运行，服务端 MAY 返回当前状态或继续原事件流。
- 若原请求已结束，服务端 MUST 返回/允许恢复原请求的既有终态与输出。
- 并发到达的重复提交也必须满足上述规则，不能只保证串行重试安全。

### 3.3 同 ID、不同 payload

同一 `requestId` 若对应不同的 `kind`、`text` 或其他影响执行语义的字段，服务端 MUST 拒绝冲突，返回稳定、可识别的幂等键冲突错误；MUST NOT 覆盖原请求、创建第二次执行或把新 payload 当成原请求。

### 3.4 不同 ID

不同 `requestId` 是不同逻辑请求。服务端不得因文本相同而合并请求；是否并行执行由服务端产品策略决定，但事件必须分别关联各自 ID。

## 4. 事件语义

所有事件必须符合 `src/core/BackendProtocol.ts` 的协议 v1 结构，并具有非空 `eventId`。

### 4.1 `request.accepted`

- 只表示后台已持久接受该请求并承担后续处理责任。
- MUST NOT 被解释为模型已开始、已完成或用户已收到回复。
- 对相同请求重复提交时，重复的 accepted 事件可以重发，但必须遵循事件身份规则。

### 4.2 `assistant.output.delta`

- 每个输出片段 MUST 带有正确的 `requestId`、从 0 开始的非负整数 `sequence` 和 `eventId`。
- 同一请求的 sequence 唯一；同一 sequence 不得对应不同文本。
- 输出可分批发送、乱序到达或在恢复时重复投递；客户端按 sequence 组装，服务端必须保持同一 sequence 内容稳定。
- 输出事件不得被归入其他请求；后台主动输出必须使用 `assistant.unsolicited`，不得借用用户请求 ID。

### 4.3 `request.completed`

- `finalSequence = -1` 表示请求成功完成且没有文本输出。
- 否则 `finalSequence` 表示本请求最后一个输出片段序号，合法输出序号必须完整覆盖 0 至 finalSequence。
- 服务端 MUST 先确保所有输出片段和完成边界均已持久化，并可通过所声明的恢复能力取回，然后才可发布 completed。
- completed 是成功终态；同一请求不得再发布不同 finalSequence、失败终态或新的输出片段。
- 仅收到 accepted、模型流结束的内部回调或 socket 写入成功，不足以发布 completed。

### 4.4 `request.failed`

- `outcome: "not-executed"` 只能在服务端权威确认请求未执行、未产生任何外部副作用且不会在后台继续执行时使用。
- `outcome: "execution-failed"` 表示执行已开始或结果/副作用无法保证为零；客户端不得据此自动重试。
- `retryable: true` 不能单独授权客户端重试。只有 `not-executed` 且幂等保证仍有效时，才可能安全地重新提交同一 requestId。
- failed 是终态；同一请求不得再发布 completed 或继续输出。

### 4.5 `assistant.unsolicited` 与唤醒通知

- `assistant.unsolicited` MUST NOT 包含 `requestId`，也不得改变任何用户请求状态。
- `notification.wake` 使用独立 `notificationId`。
- `notification.accepted` 只确认通知被接收，不占用用户请求 slot，不代表用户请求已完成。
- 后台因唤醒通知主动回应时，使用 `assistant.unsolicited`；可通过 `causedByNotificationId` 关联通知，但不得伪装成某条用户请求的回复。

## 5. 恢复能力

严格模式至少实现以下一种能力。若两种都声明，则两者都必须符合本节。

### 5.1 权威状态查询：`request.status(requestId)`

查询结果必须能区分：

- `not-found`：只有在服务端能证明该 ID 从未被接受、也不会在稍后执行时，才可映射为明确 `not-executed`。
- `accepted / running`：请求仍由后台负责；不得推导为未执行。
- `completed`：必须返回/补齐原请求的全部输出和唯一完成边界。
- `failed`：必须返回原失败终态及 outcome。

重要约束：

- 数据库暂时查不到、索引延迟、记录过期、缓存未命中、服务分片不可用，均 MUST NOT 被解释为 `not-executed`。
- 若幂等记录已过期，服务端必须返回 `unknown/indeterminate` 一类不确定结果，并保持客户端阻塞；不能复用该 ID 执行第二次。
- 状态查询必须针对 requestId 权威读取，不能只返回连接状态或最近一条会话消息。
- completed/failed 的查询响应必须足以重建终态；如果输出尚未包含在响应中，必须提供补发途径。

### 5.2 事件续传：`events.resume(afterStreamCursor)`

- `streamCursor` 是事件流恢复游标；`eventId` 是单个事件的去重身份。两者 MUST 分开，不得互相替代。
- 同一事件在重放时 MUST 保持相同 eventId、相同业务内容和相同 streamCursor。
- 服务端 MUST 保证从游标之后恢复不会跳过任何已提交事件。允许重复投递，不允许静默缺口。
- 若游标过期、事件日志缺失或恢复窗口无法覆盖，服务端必须明确报告不可恢复；不能返回一个看似成功但不完整的事件集合。
- 事件只有在服务端已持久化并纳入恢复序列后，才能被视为可确认游标。
- 恢复结果可能包含多个 requestId；适配器必须保留全局事件顺序与原始事件身份，客户端按 requestId 隔离。适配器不得丢弃无关请求事件后仍将后续 streamCursor 当作连续水位。
- 若某个请求的终态事件已产生，恢复流必须能重放该终态，不能只恢复尚未完成的输出片段。

### 5.3 状态查询与事件续传的共同规则

- 空结果、处理中、accepted、部分输出或临时错误均不等于未执行，也不解除 uncertain。
- 只有匹配 requestId 的完整 completed 或明确 failed 终态，才可结束客户端请求。
- 只有权威 not-executed 结果映射出的失败终态，才可能允许安全重试；重试必须复用原 requestId 和原 payload。
- 重连本身绝不触发自动重新执行。

## 6. 持久化与崩溃一致性

服务端至少必须满足以下顺序约束：

1. 幂等记录和请求状态持久化成功后，才发出 accepted。
2. 每个输出片段及其 sequence 持久化成功后，才允许该片段进入可恢复事件流。
3. 所有输出片段和 completed 边界均可恢复后，才发出 completed。
4. failed 终态持久化后，才发出 failed。
5. 服务进程在任意步骤崩溃后，重启不能丢失已确认 accepted 的请求，也不能因恢复/重复提交而二次执行。

如果模型或工具执行与数据库事务无法原子提交，服务端必须设计可恢复的执行状态、幂等副作用边界或补偿机制；不得把“数据库写入成功”直接等同于“外部副作用只发生一次”。

## 7. 可执行一致性测试清单

以下测试是实现 conformance runner 时的必测用例。每项都应以独立测试 ID 记录结果、服务端版本、传输适配器版本和故障注入条件。测试必须针对真实服务端实例执行，不能只用 mock adapter 自证。

| ID | 场景 | 操作 | 必须观察到的结果 |
|---|---|---|---|
| CP-001 | 首次提交 | 提交新 requestId/payload | 只创建一个逻辑请求；返回匹配 requestId 的 accepted 或明确拒绝 |
| CP-002 | 顺序重复提交 | 同 ID、同 payload 连续提交两次 | 执行计数为 1；第二次返回/恢复同一请求 |
| CP-003 | 并发重复提交 | 同 ID、同 payload 并发提交 | 仍只有一个执行实例和一组逻辑输出 |
| CP-004 | 幂等冲突 | 同 ID、不同 text 再提交 | 明确冲突；原请求不被覆盖；不产生第二次执行 |
| CP-005 | 请求隔离 | 两个不同 ID 提交相同文本 | 两个独立请求身份；事件不串线 |
| CP-006 | accepted 非终态 | 收到 accepted 后暂停执行 | 请求仍为 accepted/running；不能出现 completed |
| CP-007 | 输出关联 | 请求 A/B 同时输出 | 每个 delta 的 requestId 正确；无跨请求内容 |
| CP-008 | 序号稳定 | 对同一请求生成多个 delta | sequence 从 0 连续且唯一；同序号内容稳定 |
| CP-009 | 完成边界 | 输出尚有未持久化片段时尝试完成 | 服务端不得先发 completed |
| CP-010 | 完成可恢复 | 正常完成后查询状态/恢复事件 | 可取回 0..finalSequence 全部输出和唯一 completed |
| CP-011 | 无文本完成 | 完成一个不产生文本的请求 | finalSequence=-1；恢复后仍能确认 completed |
| CP-012 | 权威未执行 | 在任何执行开始前明确拒绝 | 只有能证明永不执行时才报告 not-executed |
| CP-013 | 执行失败 | 在执行开始后注入失败 | outcome=execution-failed；不得伪报 not-executed |
| CP-014 | 状态查询未知 | 模拟记录缺失/索引不可用 | 返回不确定/错误；不得映射为 not-executed |
| CP-015 | 状态查询终态 | 完成后查询 requestId | 返回原终态及完整可恢复输出 |
| CP-016 | 事件续传无缺口 | 在事件 N 后断线，再从游标恢复 | N 之后所有事件均可恢复；允许重复，不允许跳过 |
| CP-017 | 游标与事件 ID 分离 | 重放同一事件并检查字段 | eventId 和 streamCursor 各自稳定且语义不同 |
| CP-018 | 游标过期 | 使用已超出保留范围的游标恢复 | 明确报告不可恢复；不得伪报空成功 |
| CP-019 | 崩溃后恢复 | accepted、delta 持久化、completed 前后分别杀进程 | 重启后状态与事件符合持久化边界；不得丢已确认请求或重复执行 |
| CP-020 | 唤醒隔离 | 发送 notification.wake 并触发后台回应 | notification.accepted 独立；回应为 unsolicited；不完成用户请求 |
| CP-021 | 失败终态唯一 | 已 failed 后尝试继续输出或 completed | 服务端拒绝或不再发布冲突事件 |
| CP-022 | 完成终态唯一 | 已 completed 后重放执行/提交 | 只重放既有结果，不重新执行、不产生第二终态 |
| CP-023 | 恢复跨请求 | 恢复流包含多个 requestId | 每条事件身份保持原样，客户端可按 ID 隔离 |
| CP-024 | 幂等记录保留 | 在服务承诺的恢复/重试窗口内查询和重复提交 | 幂等记录仍有效；过期策略不得导致重复执行 |

### 7.1 必须加入的故障注入点

- accepted 写入后、发送前崩溃。
- 模型/工具开始执行后、结果持久化前崩溃。
- delta 持久化后、推送前断线。
- 最后一段 delta 持久化后、completed 持久化前崩溃。
- completed 持久化后、推送前崩溃。
- 两个相同 requestId 的提交同时到达不同服务实例。
- 状态查询读副本落后于写主库。
- 事件续传期间发生新事件写入。
- 幂等记录清理任务与迟到重试并发。

## 8. Conformance runner 的最小接口建议

真正实现测试运行器时，测试代码只依赖一个黑盒驱动接口；HTTP/WebSocket 细节留在具体 driver 中：

```ts
interface BackendProtocolV1TestDriver {
  reset(): Promise<void>;
  submit(request: BackendRequest): Promise<void>;
  collectEvents(options?: { timeoutMs?: number }): Promise<readonly BackendEvent[]>;
  queryStatus?(requestId: string): Promise<unknown>;
  resumeEvents?(afterStreamCursor: string | null): Promise<readonly BackendEvent[]>;
  injectFault?(point: string): Promise<void>;
  getExecutionCount?(requestId: string): Promise<number>;
}
```

- `reset` 必须清空测试租户/命名空间中的请求、事件和执行计数，不能影响生产数据。
- `getExecutionCount` 是测试观测能力，不是生产协议字段；若服务端不能提供，可使用受控 fake tool 的副作用计数替代。
- `collectEvents` 必须保留服务端原始 eventId、requestId、sequence 与 streamCursor，不得由 driver 补造。
- 对只声明 statusQuery 或只声明 eventResume 的服务端，runner 只执行对应能力组；另一能力不得被宣称通过。
- 每个测试必须有超时上限；超时结果为 inconclusive/fail，不可当作通过。
- 测试结束后保存结构化报告：协议版本、服务端构建 SHA、driver 版本、测试 ID、结果、失败证据和故障注入点。

本接口是测试工具建议，不是新增生产端 API。未来落地时应放在独立测试目录/包中，避免把测试控制能力泄漏进终端运行时。

## 9. 验收门槛

只有同时满足以下条件，才允许某个后台被声明为 request-id capable：

- CP-001 至 CP-024 中适用项全部通过；不适用项必须说明原因，不能默认为通过。
- 所声明的恢复方式对应测试组全部通过。
- 所有必需崩溃/并发故障注入通过。
- 幂等记录保留期限、事件保留期限、恢复窗口和过期行为有明确文档。
- 服务端执行计数证明重复提交没有重复执行。
- 失败报告区分 not-executed 与 execution-failed。
- 适配器集成测试证明服务端原始事件被正确映射，不改写 requestId、eventId、sequence 或 streamCursor。
- 用户请求与唤醒通知、后台主动输出隔离。

任何一项关键保证缺失，都必须继续使用 `legacy-uncorrelated` 或保持 strict mode 禁用；不得以“基本可用”替代一致性通过。

## 10. 当前项目状态

截至本规格创建时：

- 终端核心协议类型、请求跟踪器、严格消息交付管理器和协调器已实现并通过项目自动化测试。
- Core `CoreBackendAdapter` 已接入 Satellite 主链路，使用 Core REST requestId 幂等与状态查询；能力声明 `eventResume=false`，因此只实现本规格的 status-query 子集。
- Core pending-turn 查询已返回原始 userMessage，支持页面重载后的原 requestId 恢复。状态查询严格只读：`accepted` 只映射为非终态 `request.accepted`，不得在查询路径中自动 POST、重提或续接；显式续接必须由独立、明确授权的流程承担。
- `processing/indeterminate` 结果仍为 unknown；不得自动重发。跨重启和真实设备故障注入尚待通过。
- Nestor 0.7.0 仍为 `legacy-uncorrelated`。
- 完整协议 v1 conformance 与真实设备验收尚未通过。
- 本规格本身不改变生产运行链路；开发分支变更须通过 CI、发布和用户设备验收后才进入生产。
