# Correlated pending-request FIFO recovery

Date: 2026-12-16

## Core adapter recovery

The Core adapter now reads `GET /core/v1/turns` in pages of 100 using the first page's fixed snapshot and each page's continuation cursor. It preserves server order, deduplicates by requestId, validates each record and cursor, and refuses to report the backend ready if the scan cannot be completed. A safety ceiling of 1,000 unresolved requests prevents an unbounded startup scan; reaching it with another page available is an explicit initialization failure, not silent truncation.

Core's server-side ordering is immutable insertion FIFO. `updated_at` is not used because retries and state transitions mutate it; random request IDs are not used as a chronology key.

## Local delivery capacity

The correlated delivery manager validates the complete restored set before adding any records. Recovery is bounded by the available request-tracker slots, not by the separate outgoing-message queue. The current Core composition uses `maxTrackedRequests: 128`; records already restored from the browser Outbox consume those slots, so a server snapshot may add only the remaining capacity. If the full set does not fit, it restores none of that server batch, reports `delivery.pending-recovery-capacity`, sets `recoveryIncomplete`, rejects new enqueue attempts, and keeps dispatch paused. This is deliberately fail-closed.

Restored requests retain their original requestId and text. The manager queries/reconciles them in FIFO order; it never manufactures a replacement requestId or blindly resubmits an uncertain request. A terminal resolution of the oldest restored request permits recovery of the next one.

## Nestor boundary

Nestor remains on its existing legacy text adapter and legacy delivery manager. The new pagination contract is specific to the correlated Core adapter; no Core cursor, rowid, or API dependency is introduced into Nestor. The shared correlated manager remains backend-neutral.

## Tests

Automated coverage includes:
- 12 pending Core requests over three pages (more than the previous eight-request fetch).
- Stable page cursor progression and invalid/repeating cursor rejection.
- 23 Core repository records over multiple pages, with a concurrent later insertion excluded by the snapshot.
- FIFO restoration, requestId deduplication, and no new submit during restore.
- Exact 32/33 outgoing queue boundary: 32 remain queued/in flight; the 33rd is rejected without mutating the first 32.
- Exact 128/129 request-tracker recovery boundary: 128 restore in FIFO order; 129 fail closed with zero partial restore and zero submit.
- Capacity overflow fails closed without partially restoring or sending.
- Existing Nestor and legacy delivery tests remain part of the full repository test suite.

## Explicitly out of scope

This change does not alter deterministic 4xx classification, chat history hydration, lazy conversation creation, user-facing error wording, Core Identity/Memory activation, voice flow, or production deployment.

## Release and device-acceptance checklist

The implementation PR #49 is merged into `satellite/main` at `2615242a3839e7778bcbe9cec99903a790f8bf1b`. Satellite architecture checks, all tests, type-check and build passed. The image is published; production deployment to Unraid is still pending.

### Before any production rollout
- Merge authorization and image publication are complete. Production deployment still requires an operator to update the existing Unraid container after verified backup.
- Record the currently running Satellite image reference and digest; current previously accepted baseline was `ghcr.io/banmuxing/guifen-web-satellite:sha-b17fa40`.
- Published image: `ghcr.io/banmuxing/guifen-web-satellite:sha-2615242`.
- Registry digest: `sha256:9a8e520beb6f5d4d5d0f1843d295f41b92c02acaad2828f7b81b775f481a2342`.
- Mutable convenience tag: `ghcr.io/banmuxing/guifen-web-satellite:satellite-edge`; prefer the immutable SHA tag for deployment.
- Keep the existing Unraid container, port mapping, volumes, environment, and Caddy host-network arrangement unchanged.

### Device acceptance (after image deployment)
- Deploy Core's compatible API first, then Satellite; do not deploy Satellite against an older Core API.
- Confirm the existing paired device remains authenticated and still shows Core connected after a browser refresh.
- Confirm an empty pending backlog initializes successfully.
- Use CI fixtures for 12+ pending requests, FIFO ordering, cursor progression, duplicate IDs, and overflow. Do not create real production pending dialogue turns for this acceptance.
- Confirm a deliberately over-capacity fixture remains blocked and reports an explicit recovery fault; no later request may pass it.
- Switch to Nestor mode and confirm its legacy connection/text path remains unchanged.
- Keep Identity/Memory inactive and do not send real dialogue or voice turns.
- If the device or backend regresses, restore the previously recorded image digest without changing Core data or Caddy/Nginx.

## Current Core-mode queue and recovery limits (audited 2026-12-21)

The Core session composition configures two independent bounds:

- `maxPendingMessages: 32` limits new local deliveries in `queued`, `sending`, or `waiting-reply` state. The 33rd concurrent pending message is rejected with `delivery.queue-full`; the first 32 remain intact.
- `maxTrackedRequests: 128` limits the request tracker used for request correlation and server-owned pending recovery. With no prior Outbox records, 128 restored requests fit; 129 do not. If Outbox records have already been restored, they consume tracker slots and reduce the remaining server-recovery capacity.

`restorePending()` checks the complete server snapshot against the remaining tracker capacity before registering any request. An over-capacity batch is rejected atomically: zero records from that batch are added, `recoveryIncomplete` is set, new enqueue attempts are rejected, and no request is submitted. Restored requests retain their original requestIds and are reconciled in FIFO order. The Core adapter's separate startup scan ceiling remains 1,000 unresolved records across fixed-snapshot pages; it is not the browser tracker capacity.

The historical 2026-12-17 note below records the earlier interpretation that 32 was the recovery cap. The 2026-12-21 source audit corrects that wording: 32 is the outgoing queue cap, while 128 is the request-tracking/recovery cap.


---

## 2026-12-17：恢复快照校验与实际容量边界回归补充

- PR #91 为当前 Core 会话配置的 maxPendingMessages: 8 增加 9 条恢复请求的专项回归：不部分恢复、不派发任何请求、暂停新提交，Validate CI run 49999451272 成功。
- PR #92 在 CoreBackendAdapter 初始化期间验证每条 unresolved record 的状态必须为 accepted、processing 或 indeterminate；同时验证 requestId、turn/message/conversation 关联、正整数 sequenceNo 和非空原始文本。相同 requestId 出现不同原始文本或状态时，整次初始化 fail-closed，不发布部分 pending snapshot。Validate CI run 49999737636 成功。
- 有效重复 requestId（内容与状态一致）仍正常去重；不更改原 requestId，不自动重发 indeterminate 请求。
- Core PR #90 增加 HTTP 级联动测试：启动恢复将 pending invocation 转为 indeterminate；重复 replay 保持同一 turn 且 modelCalls=0；后续 accepted turn 被 FIFO 屏障挡住并保持可查询。Core Service CI run 49999584487 成功。
- 这些均为代码/自动化验收；没有在生产制造 pending backlog、断网或模型调用中断，也没有部署新镜像。


## 2026-12-17：Core 恢复容量修正

- 真实隔离验收发现 Core 返回 9 条待恢复请求，而 Satellite Core 会话本地容量仍为 8，导致完整快照被安全拒绝。
- 将 Core 会话 `maxPendingMessages` 从 8 调整为 32；Nestor legacy 队列仍保持原有 8，不改变其行为。
- 新增回归：9 条原始 requestId 全部按 FIFO 恢复，不创建替代 requestId、不在恢复阶段发送新请求。注：当时将 `maxPendingMessages: 32` 解释为恢复上限；2026-12-21 的源码审计已校正为“新消息队列 32、请求追踪/恢复 128”，以本文当前容量说明为准。
- 该修正仅改变 Satellite 的有界本地恢复容量，不改变 Core 队列、数据库、权限、幂等语义或自动重发策略。


## 2026-12-17：状态查询与请求续接严格分离

- 现场隔离验收中，点击“查询 Core 原请求状态”返回 `IDENTITY_NOT_ACTIVE (HTTP 409)`。代码审查确认：`GET /core/v1/requests/:requestId` 本身只做设备 `dialogue:read` 授权和数据库读取，不要求人格激活。
- 实际问题位于 Satellite `CoreBackendAdapter.recoverRequest`：查询得到 `accepted` 后，适配器会在同一个恢复调用中自动 `POST` 原请求以续接；该写操作进入 Cognition，受 active Identity 前置条件保护，因此返回 `IDENTITY_NOT_ACTIVE`。
- 修正原则：状态查询必须严格只读。`accepted` 只表示 Core 已接收、尚未得到终态，必须继续保持 FIFO 阻塞；查询不得自动重提、重发或执行。
- 独立的显式续接能力暂不实现；未来必须设计单独的用户授权入口，并保留原 requestId、原始内容及 Core 幂等约束。
- 本修正不激活人格、不改 Core 数据库/权限、不触碰生产容器，也不自动推进这 9 条隔离请求。


## 2026-12-20：跨会话恢复防串线

Core pending records now preserve `conversationId/turnId/sequenceNo`, and conversation history preserves the stable Core message ID. The adapter chooses the sole conversation that owns unresolved pending requests before loading history.

At this point the manager still uses one global FIFO, but the adapter now preserves each request's original conversationId through submission and reply delivery. Multiple conversations can therefore be restored serially without routing a request into the currently selected chat. This is not a substitute for independent per-conversation parallel queues.

No blind retry, replacement requestId, or mutation of Core turn status is introduced. The Stage A extension now implements a device-scoped browser Outbox and an explicit Core delivery-disposition operation. See [user-turn and message delivery §30](user-turn-and-message-delivery.md).


## 2026-12-20：跨会话恢复按原始 conversationId 路由

- Pending recovery records retain `conversationId/turnId/sequenceNo`; history retains stable message ID and turn identity.
- A single bounded global FIFO can now restore requests from multiple conversations. Every restored request is submitted with its original conversationId; the adapter no longer relies on the currently selected conversation for restored work.
- Completed replies carry their conversation identity back to the host. The UI never appends or speaks a reply belonging to another open chat; Core remains the source of truth and the reply appears when that conversation history is opened.
- If a restored turn's assistant message already exists in the loaded history snapshot, its turnId prevents duplicate rendering.
- The queue remains globally serial, not per-conversation parallel. The persistent browser Outbox and explicit Core delivery-disposition API are implemented in the Stage A extension; no indeterminate turn is automatically retried or mutated.
