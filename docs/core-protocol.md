# 桂芬儿 Core ↔ Satellite 通信契约（v1）

> 状态：阶段 0.1 设计基线（已按阶段 0 交叉审查收口）  
> 适用范围：桂芬儿 Core 1.0 与 Web、桌面、手机及未来设备终端  
> 当前约束：本文定义协议边界与语义，不代表 API 已实现。

## 1. 设计目标

Core 是桂芬儿唯一的身份、人格、对话、记忆与决策中枢。Satellite 和其他终端是可替换的交互入口。协议必须满足：

- 终端可以替换，Core 不依赖 Vue、浏览器、Nestor SDK 或某种硬件。
- 多种终端共享同一套用户、会话、消息和请求语义。
- 请求可关联、可查询、可恢复；安全重试不会重复处理。
- 认证身份、设备身份、会话归属和能力授权彼此分离。
- 传输协议可演进，业务模块不依赖 HTTP、SSE、WebSocket 或 MQTT 的具体实现。
- 不向终端暴露模型内部推理过程、私有提示词或内部记忆结构。

## 2. 职责边界

### Core 负责

- 验证终端凭据，并从认证上下文确定用户与设备身份。
- 管理会话、消息、轮次、请求生命周期和上下文连续性。
- 组织人格、记忆、认知流程及模型调用。
- 持久化请求状态与最终回复，提供状态查询和恢复能力。
- 对后续工具、任务和设备操作实施独立授权。

### Satellite / 终端负责

- 采集和呈现终端输入输出。
- 浏览器或设备侧唤醒、VAD、ASR、TTS、音频播放和打断。
- 将识别后的文字转换为标准消息。
- 保存必要的客户端请求关联信息，并在网络恢复后查询原请求。
- 展示 Core 返回的文本和公开状态。

### 明确不属于本协议第一版的内容

- Core 不接收麦克风原始音频，不实现 ASR 或 TTS。
- Core 不管理浏览器麦克风、扬声器或摄像头生命周期。
- Core 不让聊天消息直接绕过授权执行系统命令。
- Core 不把 Nestor 的 SDK 消息结构当成自己的公共 API。
- 机器人实时平衡、步态、舵机闭环、限位和急停由本地控制层负责。

## 3. 传输策略

| 方式 | 用途 | 规划 |
|---|---|---|
| HTTPS + JSON | 创建会话、提交文字、查询状态与结果 | Core 1.0 首选 |
| SSE | 服务端向终端推送流式文本或状态事件 | 后续按需增加 |
| WebSocket | 双向持续事件通信 | 后续按需增加 |
| MQTT | 机器人及设备发布/订阅状态和指令 | 设备阶段评估 |

传输层只负责认证、收发、连接和序列化。Dialogue、Memory、Cognition 等业务模块只接收经过校验的领域命令，不直接依赖某种网络协议。

Core 1.0 先采用 HTTPS 请求/响应。长请求通过请求资源查询状态，不因第一版没有流式输出而丢失请求关联。

## 4. 标识符语义

所有 ID 均为不透明字符串，由创建它的责任方生成；消费者不得从 ID 推断用户、设备或时间信息。

| 字段 | 含义 | 规则 |
|---|---|---|
| `userId` | 用户身份 | 从 Core 认证上下文取得，不信任请求体自报值 |
| `deviceId` | 已配对终端身份 | 与凭据绑定；请求中的设备标识必须与认证主体匹配 |
| `conversationId` | 一段持续对话 | 同一会话可包含多个消息和轮次 |
| `messageId` | 一条消息 | 用户消息和助手消息各有独立 ID |
| `requestId` | 一次逻辑处理请求 | 幂等键；同一次请求的网络重试必须沿用 |
| `turnId` | 一轮用户输入及其助手处理 | 用于关联一条用户消息与对应助手输出 |

不能混用这些 ID：会话不是消息，消息不是请求，请求也不等于轮次。

## 5. 认证与授权边界

1. 所有非公开业务 API 必须通过 HTTPS。
2. 终端需先完成配对/注册流程，取得独立设备凭据；凭据由 Core 服务端签发、校验、轮换和撤销。
3. Core 从有效凭据解析 `userId`、`deviceId` 和授权范围。消息请求体不能自行声明或覆盖认证身份。
4. 终端只能访问当前用户有权访问的会话和请求资源。
5. 设备配对只证明设备凭据有效，不代表用户已授权该设备执行所有操作。
6. 模型 API Key 和其他服务端密钥只保存在 Core 服务端，不下发给终端。
7. 后续声纹、用户确认和工具权限属于独立授权因素，不把声纹识别结果直接等同于执行授权。
8. 日志不得记录设备密钥、访问令牌或模型密钥。

具体配对交互、凭据存储与轮换策略在后续安全设计中进一步细化；本协议先固定身份来源和授权边界。

## 6. API 资源草案

统一前缀：`/api/v1`。

| 方法与路径 | 用途 |
|---|---|
| `POST /api/v1/conversations` | 创建新会话 |
| `GET /api/v1/conversations/{conversationId}` | 查询会话元信息 |
| `POST /api/v1/messages` | 提交一条用户文字消息 |
| `GET /api/v1/requests/{requestId}` | 查询请求状态及可用结果 |
| `GET /health/live` | 进程存活检查 |
| `GET /health/ready` | 数据库、迁移和必要配置就绪检查 |

会话和请求资源必须执行用户归属校验。第一版不提供任意用户 ID 查询接口。

### 6.1 创建会话

请求示意：

```json
{
  "protocolVersion": 1,
  "clientConversationRef": "optional-client-reference"
}
```

成功响应示意：

```json
{
  "protocolVersion": 1,
  "conversationId": "conv_opaque_id",
  "createdAt": "2026-12-14T14:00:00Z"
}
```

Core 根据认证上下文确定会话所有者。客户端引用仅用于关联，不作为权限依据。

### 6.2 提交文字消息

请求示意：

```json
{
  "protocolVersion": 1,
  "requestId": "req_opaque_id",
  "messageId": "msg_client_generated_id",
  "conversationId": "conv_opaque_id",
  "deviceId": "device_opaque_id",
  "source": "asr",
  "content": {
    "type": "text",
    "text": "桂芬儿，帮我检查一下服务器"
  },
  "clientTimestamp": "2026-12-14T14:00:00Z"
}
```

字段说明：

- `requestId`：客户端为本次逻辑提交生成；网络重试必须复用。
- `messageId`：客户端为该用户消息生成；不得在重试时改变。
- `conversationId`：目标会话，必须属于当前认证用户。
- `deviceId`：用于关联终端；必须与认证凭据绑定的设备一致。不能用它冒充认证。
- `source`：受限枚举，例如 `typed`、`asr`；只描述输入来源，不代表可信身份。
- `content.type`：v1 仅允许 `text`。
- `clientTimestamp`：诊断和排序辅助信息；服务端时间才是持久化与审计的权威时间。

成功完成时可直接返回完整结果：

```json
{
  "protocolVersion": 1,
  "requestId": "req_opaque_id",
  "conversationId": "conv_opaque_id",
  "turnId": "turn_opaque_id",
  "status": "completed",
  "assistantMessage": {
    "messageId": "msg_assistant_id",
    "content": {
      "type": "text",
      "text": "在呢，我来帮你检查服务器。"
    },
    "createdAt": "2026-12-14T14:00:03Z"
  }
}
```

若处理尚未完成，服务端返回 `202 Accepted`，包含 `requestId`、`status` 和可查询的请求资源地址。终端随后查询请求状态，不应因等待超时而创建新请求。

### 6.3 查询请求状态

处理中响应示意：

```json
{
  "protocolVersion": 1,
  "requestId": "req_opaque_id",
  "conversationId": "conv_opaque_id",
  "turnId": "turn_opaque_id",
  "status": "processing"
}
```

完成后，同一资源返回持久化的最终回复。客户端可以重复查询，不会触发再次生成。

## 7. 请求生命周期与幂等语义

公开状态：

- `accepted`：请求已通过基本校验并持久化接受。
- `processing`：Core 正在处理。
- `completed`：最终回复已持久化，可重复获取。
- `failed`：请求以失败结束，错误信息和执行结果语义明确。

`received` 可以作为服务端内部瞬时阶段，但不要求客户端观察到。

### 幂等规则

1. Core 必须在确认接受请求之前，持久化请求身份和必要状态。
2. 幂等范围至少包含认证用户、设备和 `requestId`。
3. 同一幂等键、相同请求内容再次到达时，返回原请求当前状态或最终结果，不重复创建轮次、不重复调用模型。
4. 同一幂等键对应不同请求内容时，返回明确冲突错误；不得覆盖原请求。
5. 客户端因超时、断网或响应丢失而重试时，必须使用原 `requestId` 和原消息内容。
6. 用户明确要求重新尝试一次新的操作时，才创建新的 `requestId`；这与传输层自动重试不同。
7. 最终回复必须先持久化，再向客户端报告 `completed`。

### 失败结果

失败响应应包含稳定错误码、可供用户理解的消息、是否可重试，以及执行结果：

- `not-executed`：可以确定请求未开始执行。
- `execution-failed`：执行已开始，但以失败结束。
- `unknown`：由于崩溃或外部系统状态无法确认，不能安全断言是否执行。

`retryable` 仅表示系统是否允许安全重试，不代表客户端可以随意换一个 ID 重放。若执行结果为 `unknown`，必须先查询或进行恢复核对，不能盲目重新执行。

模型调用可能产生费用，因此请求幂等、模型调用状态和最终回复持久化必须纳入 Continuity 设计。

## 8. 回复、可观察信息与隐私

Core 可以返回：

- 助手消息正文及其消息 ID。
- 请求、会话和轮次关联 ID。
- 请求状态、创建/完成时间。
- 面向用户的错误信息和稳定错误码。
- 经配置允许时的模型用量统计或记账摘要。
- 必要的公开能力状态。

Core 不返回：

- Chain of Thought 或私有内部推理轨迹。
- 系统提示词、模型密钥和内部配置秘密。
- 未经授权的原始长期记忆库或其他用户数据。
- 供终端自行决定记忆写入的内部结构。

记忆是否提取、保存、更新或请求用户确认，由 Core 的 Memory/Cognition 规则决定。终端可以呈现用户可管理的记忆操作，但不能通过普通消息体绕过 Core 的记忆政策。

## 9. 断线恢复与消息顺序

- 客户端在本地保留尚未确认的 `requestId`、`messageId` 和 `conversationId`。
- 网络恢复后，优先使用原 `requestId` 查询状态；只有确认请求从未被接受，或服务端明确给出安全处理方案后，才进行后续提交。
- 已完成请求始终返回原结果，不再次生成。
- Core 为每个会话维护服务端消息顺序；客户端时间戳不能覆盖服务端顺序。
- 同一会话采用服务端串行处理：每个会话同一时刻最多有一个活动处理轮次；后续已接受消息进入该会话队列，按服务端接受顺序处理。
- 不同会话可以并行处理，但受全局并发与模型供应商限流约束。
- 同一会话的客户端并发请求若无法确定用户期望顺序，仍以 Core 持久化接受顺序为准；客户端应避免无意并发提交。
- 请求状态和最终结果需保留足够时间，以覆盖常见断线恢复场景；具体保留期限由数据生命周期策略确定。
- Core 重启后，未完成请求由 Continuity 根据持久化状态恢复、标记失败或标记结果未知，不静默丢弃。

## 10. 多终端兼容

协议不将浏览器能力写入 Core 主流程。设备可在配对/注册元数据中声明能力，例如：

- `text-input`
- `audio-input`
- `audio-output`
- `camera-input`
- `robot-motion`

能力声明仅用于协商呈现和功能可用性，不等于授权。Core 的消息主流程仍以统一身份、会话、消息和请求契约为中心。

未来机器人通过设备协议适配层接入。高层动作意图、任务状态和结果可以经过 Core；毫秒级控制闭环、碰撞保护、急停和安全限位必须在机器人本地完成。

## 11. 与现有 Satellite 协议的关系

当前仓库的 `src/core/BackendProtocol.ts` 已有值得复用的设计：

- `requestId` 关联逻辑请求，并明确幂等用途。
- 事件使用独立 `eventId`，避免把事件身份与请求身份混为一谈。
- 输出片段使用序号，完成事件带最终序号。
- 失败事件区分 `not-executed` 与 `execution-failed`。
- 明确指出协议定义不等于当前 Nestor 适配器已经实现请求关联。

Core API 是新的服务端公共契约，不能直接将现有 Nestor 事件流等同于 Core API。未来由 Satellite 的 Core Adapter 将终端交互映射到 Core HTTP/事件协议；Nestor Adapter 可以在迁移期保留，不应让 Core 依赖 Nestor。

现有 `BackendAdapter.sendText(text)` 没有显式接收 `requestId`，也没有会话和状态查询接口。因此接入 Core 时，需要在适配层及其上游消息队列中补足请求关联，而不是在 UI 组件里散落协议细节。

## 12. v1 范围与后续演进

### v1 必须具备

- HTTPS JSON 请求/响应。
- 终端认证与用户/会话归属校验。
- 创建会话、提交文字、查询请求状态和结果。
- 明确的 ID 语义、请求状态、错误语义和幂等规则。
- 请求与最终回复持久化。
- 不启动 Nestor 也能通过 Core API 进行独立文字交流。

### v1 暂不实现

- 音频、图像和视频上传协议。
- SSE / WebSocket 流式传输。
- MQTT 设备消息总线。
- 复杂的设备能力协商与远程控制。
- 通过聊天 API 执行工具或系统命令。

后续协议演进必须保持版本边界。向后兼容的可选字段可以在 v1 中增加；改变字段语义、认证规则、幂等行为或状态机时，必须提升协议版本或提供明确迁移策略。

## 13. 阶段 0 交叉审查补充规则

### 13.1 同一会话串行处理

Dialogue 为每个会话维护单调递增的服务端消息/轮次顺序。同一会话同一时刻最多存在一个活动处理轮次；后续请求可先持久化为 `accepted` 并排队，前一轮完成或进入明确终态后再开始。不同会话可并行处理。队列顺序由服务端持久化接受顺序决定，不使用客户端时间戳作为权威排序依据。

若请求因会话归属、状态或资源限制不能入队，返回稳定错误码，不得静默丢弃。队列状态与请求状态需可观察；取消、排队上限和公平调度策略在阶段 1 实现设计中细化。

### 13.2 外部模型调用的崩溃恢复边界

数据库事务无法与外部模型供应商的生成操作组成一个原子事务，因此不能承诺跨进程崩溃时模型调用严格 exactly-once。Core 应采用可审计的状态流程：

1. 调用前持久化模型调用记录及其所属 `requestId`，状态为 `prepared`。
2. 即将发出外部请求时记录 `dispatched`；记录状态与实际网络发送之间仍可能存在崩溃窗口。
3. 收到完整结果后，先持久化模型结果、助手消息和请求完成状态，再向终端报告 `completed`。
4. 重启发现调用结果不确定时标记 `unknown`，不自动重新调用模型，以免重复生成或重复费用。
5. 只有在能够证明调用未发出，或供应商明确支持并确认相同幂等键时，才允许安全恢复/重试。

供应商幂等能力只能作为额外保障，不能假定所有模型 API 都支持。对 `unknown` 请求提供可观察状态和明确的人工/策略恢复路径。请求幂等保证 Core 不会因客户端重复提交而创建第二个逻辑请求；它不等同于外部供应商 exactly-once。

## 14. 健康检查契约

- `GET /health/live`：只回答进程是否存活，不依赖数据库可用性。
- `GET /health/ready`：只有配置校验、数据库连接、迁移版本和必要依赖均满足接收请求条件时才返回就绪；否则使用非成功状态码。
- 两个端点均不得泄露密钥、用户内容或内部记忆。Docker 容器健康检查使用 `/health/ready`。

## 15. 阶段 0.1 设计验收清单

- [x] Web、桌面、手机和未来机器人采用统一消息身份模型。
- [x] 用户、设备、会话、消息、请求和轮次各自独立。
- [x] 相同请求重试不重复处理。
- [x] 请求状态和最终结果可查询。
- [x] 网络断开、服务重启和未知执行结果有处理语义。
- [x] 认证身份与设备身份分离，授权不由配对自动授予。
- [x] HTTPS 是 Core 1.0 的基础传输。
- [x] SSE、WebSocket、MQTT 不侵入 Core 业务逻辑。
- [x] ASR/TTS 留在 Satellite 侧，Core v1 只处理文字。
- [x] 现有 Nestor 协议可经适配迁移，不成为 Core 的依赖。

**验收状态：协议设计已建立，并在阶段 0 交叉审查中补齐会话串行、模型调用未知结果恢复和健康检查语义；API、认证、持久化和恢复机制尚未实现，必须在后续阶段通过代码与测试验收。**


## 16. Indeterminate delivery disposition (Core API v1 extension)

A device with `dialogue:write` may explicitly record that it no longer waits for delivery of an indeterminate request:

- `POST /core/v1/requests/{requestId}/disposition`
- Body: `{"action":"abandon_delivery","reason":null}` (reason is optional, at most 500 characters).
- The route requires the configured allowed Origin, an authenticated device, write scope, and the existing per-device write rate limit.
- The action is accepted only while the original turn is `indeterminate`. Repeating it is idempotent; the first audit record wins.
- Migration v19 stores principal, turn, action, reason, acting device ID and creation time in `dialogue_delivery_dispositions`.
- The turn and model invocation remain `indeterminate`. The disposition does not cancel a model task, prove non-execution, mark a turn complete, delete dialogue, or resubmit the request.
- The request status endpoint continues to return the original turn and includes `deliveryDisposition`. The pending-turn scan excludes turns with a recorded disposition, so the terminal can move on without rewriting the original execution facts.
- Cognition's same-conversation FIFO guard ignores only an earlier indeterminate turn with this explicit disposition. Earlier accepted or processing turns continue to block later work.

The UI must require an explicit user action. A successful disposition releases only the local delivery queue; it must explain that the original Core request may already have executed or may have been executing. No automatic abandon, retry, cancellation, or status mutation is permitted.
