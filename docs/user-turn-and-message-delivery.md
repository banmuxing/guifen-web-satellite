# 用户表达轮次与消息交付设计

> 状态：设计与实现记录（核心模块已实现；语音轮次策略与消息交付尚未接入默认生产组合根）
>
> 适用分支：`feature/v0.8.2-tts-interruption-race`
>
> 设计基准提交：`c72919c1ab75bd9b5230eee61127d33738d1611a`
>
> 本文只定义终端侧的用户表达组织与消息交付边界，不改变当前已验收的音频采集、Sherpa/KWS、VAD、TTS 播放及打断机制。

## 1. 背景与目标

当前链路已经具备 ASR 串行识别能力，但“识别完成”与“消息送达后台”之间缺少独立的调度层。连续交流时，如果上一条消息仍在等待回复，后续识别结果会被写入页面输入框并提前返回；收到上一条回复后，没有自动交付该结果的机制。多段识别结果还可能覆盖同一个输入框内容。

本设计解决两个彼此独立的问题：

1. **用户表达轮次（User Turn）**：把采集到的一个或多个音频片段组织成一条完整的用户表达。
2. **消息交付（Message Delivery）**：把已完成的用户表达可靠、有序地提交给后台，并管理等待、失败和不确定状态。

核心原则：

- 音频片段边界不等于用户表达边界。
- ASR 任务串行不等于消息交付串行。
- 识别完成不等于后台接受，更不等于后台已回复。
- 用户手动输入与语音识别结果必须作为独立消息保存，不能互相覆盖。
- 本地停止 TTS 播放不代表后台推理请求已取消。
- 在后台没有消息 ID / 确认协议前，不进行可能造成重复执行的自动重发。

## 2. 当前代码事实（设计基线）

以下结论以本文顶部的提交为准。

### 2.1 音频分段与时间信息

- `ContinuousListeningService` 在 VAD 触发 `speechEnded` 时生成音频载荷，并调用 `onSegment`。
- 当前片段回调参数为：`audio`、`durationMs`、`segmentStartedAt`、`speechPresenceConfirmed`、`segmentAudioStartSample`。
- `segmentStartedAt` 由 `Date.now()` 生成，是墙上时钟时间；它目前还用于唤醒会话时间窗判断。
- VAD 帧使用 `AudioFrameSource` 提供的 `timestampMs`，检测器注释要求同一单调时钟（例如 `performance.now()`）。
- `segmentAudioStartSample` 来自当前监听运行期间的累计 16kHz 样本时钟；监听监视器重新启动时该时钟会重置，因此它不是跨采集会话的全局时间。
- `durationMs` 来自 VAD 的语音时长统计；音频载荷还包含 pre-roll 帧，因此它不能被视为载荷的精确总时长。
- 当前片段没有独立 `segmentId`、采集序号、明确的结束时间或采集会话 ID。

因此，当前信息足以完成唤醒授权和 ASR，但不足以在 ASR 异步完成后可靠地重建多个片段的采集顺序与时间间隔。设计实现时必须补充片段元数据，不得用 ASR 完成时间替代采集时间。

此外，当前 `ContinuousListeningService` 的 `onSegment` 回调契约是同步 `void`，控制器虽然用 async 回调调用 `WakeWordSessionCoordinator.handleSpeechSegment()`，但采集服务不会等待该 Promise。多个片段的协调任务因此可能并行运行；每个任务又会先独立等待 `wakeWord.flush()`，之后才调用 `SpeechInteraction.recognize()` 入队。也就是说，现有 ASR 队列只能保证“进入队列后的调用顺序”，不能保证它天然等于采集顺序。实现时必须在进入 ASR 队列之前按采集序号协调，或由有序片段调度器确保 enqueue 顺序；不能只在 ASR 返回后排序文本。

### 2.2 ASR 队列

`SpeechInteraction` 使用 `SerialTaskQueue` 串行调用 ASR。失败任务会以 rejected Promise 返回调用方，但队列尾部会被恢复为可继续执行的状态，因此一次 ASR 失败不会永久阻塞后续识别。

队列在任务执行前递减待处理计数，并在 finally 中恢复 processing 状态。它只管理识别任务，不负责：
- 合并同一轮表达中的多个片段；
- 判断用户何时说完；
- 保存识别结果等待后台；
- 消息去重、回复关联或重试。

### 2.3 两条语音入口

- **自主监听**：`ContinuousListeningService → WakeWordSessionCoordinator → SpeechInteraction → sendRecognizedText`。
- **手动录音**：`BrowserSatelliteAudioController.transcribeAudio() → SpeechInteraction → onRecognizedText`。

两条入口最终都应进入同一消息交付管理器。手动录音本身由用户明确停止，默认作为一个独立、已完成的用户表达；自主监听则需要额外的轮次组织。

### 2.4 当前消息交付缺口

`App.vue` 的 `sendRecognizedText()` 当前存在以下行为：

- 未连接时将识别文字写入 `inputText` 后返回。
- `sending` 为 true 时，将新识别文字写入同一个 `inputText` 后返回。
- 这些文字没有独立队列条目；连续识别可能覆盖前一条。
- 收到后台 `onMessage` 后会清除 `sending`，但不会自动取出并发送此前暂存的识别文字。
- 手动输入也使用 `inputText`，因此识别结果可能覆盖用户正在编辑的文本。

### 2.5 后台适配器能力边界

当前 `BackendAdapter` 仅提供：

- `connect(signal)`
- `sendText(text): boolean`
- `notifyWakeWithoutCommand(): boolean`

接口注释已明确：返回 true 代表适配器本地接受，不代表远端确认。当前 `onMessage(text)` 没有 request/message ID，也没有成功、失败或取消某条请求的确认事件。

Nestor 适配器通过 SDK 的 `sendText` 发送文本；收到最终文本时只回调 `onMessage(text)`。终端无法可靠判断某条回复对应哪一条请求，也不能证明连接中断时后台是否已经执行某条已发送消息。

因此，在现有协议下，消息管理器可以做到本地排队、顺序发送、保存状态和避免本地重复提交；但不能承诺端到端 exactly-once，也不能对不确定请求安全自动重发。

## 3. 目标职责与模块边界

建议在 `src/interaction/` 下新增两个独立模块；具体文件名与类型在接口设计阶段确定。

### 3.1 UserTurnManager：用户表达轮次管理

只处理“哪些识别片段属于同一轮用户表达”，不调用 ASR、不连接后台、不操作 Vue 输入框。

职责：
- 接收已完成 ASR 的片段结果及其采集元数据。
- 按采集顺序组织片段，而不是按 ASR Promise 完成顺序组织。
- 判断轮次仍在收集、等待结束确认或已完成。
- 输出一次且仅一次的完整 Turn。
- 记录片段级识别失败，不能把失败片段伪装成空文本或静默丢弃。

建议的最小状态：
- `idle`：当前没有开放的表达轮次。
- `collecting`：至少有一个片段归属当前轮次。
- `settling`：暂时没有新片段，等待轮次结束确认。
- `finalized`：该轮已输出，不再接受追加。

建议 Turn 数据：
- `turnId`：本地生成的唯一 ID。
- `captureSessionId`：一次连续监听采集生命周期的 ID。
- `segments[]`：按采集顺序排列的片段。
- `text`：按确定顺序组合后的识别文本。
- `startedAtMonotonic` / `endedAtMonotonic`：单调时钟时间。
- 可选的墙上时钟时间仅用于日志和展示，不用于计算间隔。

建议 Segment 数据：
- `segmentId`：唯一 ID。
- `sequence`：采集时分配的递增序号。
- `startedAtMonotonic`、`endedAtMonotonic`。
- `transcript`、`provider`。
- 识别状态及错误信息。

**采集元数据要求：** 在片段产生时分配 `captureSessionId`、`segmentId`、`sequence`，并同时记录单调时钟开始/结束时间。不能在 ASR 返回时才分配顺序号。保留现有 `segmentStartedAt` 的墙上时钟语义，避免破坏唤醒时间窗判断；新增单调时间字段，不复用不同时间域的数字。

### 3.2 轮次合并规则

- 同一个采集会话中的片段按 `sequence` 排序。
- 同一轮中后到的片段重置 settling 计时。
- 只有轮次尚未 finalized 时，后续片段才能追加。
- 轮次 finalized 后到达的片段不得回写已交付消息；应开启新轮或按明确的过期策略报告异常。
- 不同采集会话默认不合并。
- ASR 返回顺序与采集顺序不一致时，必须按采集序号归并；缺少前序结果时等待其完成或超时后按失败策略处理。
- 空白识别结果不生成可发送消息；ASR 失败应作为片段故障显式保留。
- 不对识别文本做激进的自动改写、去重或语义拼接。默认按片段顺序组合，片段之间使用可配置的分隔策略。

**端点与轮次的区别：** 当前唤醒会话启用 Sherpa 证据端点：确认过人声后，连续 2200ms 无新的人声证据才结束 VAD 片段；未确认人声的候选噪声为 650ms。用户在 1–2 秒内停顿时通常仍处于同一 VAD 片段；更长停顿可能形成多个片段。VAD 阈值是音频切段策略，不是用户表达完成的唯一依据。

轮次 settling 窗口需要基于真实设备数据确定，不能直接把 650ms、2200ms 或任意固定值当成最终答案。实现前通过可注入时钟和参数化测试验证边界；首轮只增加轮次管理，不调整现有 VAD 阈值和采集机制。

### 3.3 MessageDeliveryManager：消息交付管理

只接收已经 finalized 的用户消息，负责排队、发送、状态与失败保留。不负责判断语音片段是否属于同一轮。

消息类别至少区分：
- `user-text`：用户手动输入。
- `user-speech`：ASR 完成的语音 Turn。
- `wake-notification`：只有唤醒词、没有指令时的唤醒反馈事件。

前两类是用户请求，必须保留各自独立文本和顺序；唤醒通知不是用户指令，不能混入用户文本或覆盖用户消息。由于当前 Nestor 将唤醒通知映射成文本发送，具体优先级和串行规则需在实现前结合后台协议确定。

建议消息记录：
- `messageId`：本地唯一 ID。
- `source` / `turnId?`：消息来源与可选轮次 ID。
- `text`：不可变的发送内容。
- `state`：交付状态。
- `createdAt`、`attemptedAt?`、`acceptedAt?`。
- `error?`：明确失败或不确定原因。

建议状态：
- `queued`：本地已保存，尚未调用后台。
- `sending`：正在调用适配器。
- `waiting-reply`：适配器返回本地接受，等待后台最终消息。
- `completed`：收到可被当前单请求模型归属的最终回复。
- `failed`：明确未被本地适配器接受，或发生可证明未发送的失败。
- `uncertain`：请求可能已被后台接受，但连接中断、超时或生命周期结束，无法确认结果。

当前没有远端 request ID，`completed` 只能表示“当前串行单请求假设下收到最终回复”，不是强关联确认。设计文档与 UI 不得把它描述成协议级确认。

### 3.4 发送与排队策略

- 所有手动文本和语音 Turn 进入同一个入口。
- 发送内容在入队时冻结；不再使用 `inputText` 充当语音暂存区。
- 输入框只负责用户编辑。手动发送时创建独立消息条目；语音识别完成时创建独立消息条目，不改写输入框。
- 同一时刻最多有一条用户请求处于 `sending` / `waiting-reply`，其余消息保持 `queued`。
- 收到当前请求的可用完成信号后，再发送下一条 queued 消息。
- 发送顺序按消息进入交付队列的顺序确定；语音 Turn 内部片段顺序由采集序号确定。
- 队列容量必须有上限；达到上限时明确提示并保留可恢复文本，不静默丢弃。
- 连接断开时，尚未发送的 queued 消息继续保留，连接恢复后再发送。
- 已经调用过 `sendText` 且结果不确定的消息不得自动重发；先标记 `uncertain`，等待可验证结果或用户明确决定。
- 页面卸载时清理定时器与订阅；尚未发送的内存队列如何跨刷新保存，属于单独的持久化决策，不在首轮实现中默认引入 localStorage/IndexedDB。

### 3.5 与 TTS、唤醒会话的关系

- TTS 播报状态、播放状态与消息交付状态保持独立。
- 用户插话仍由当前本地 KWS/VAD/播放打断机制捕获；打断本地播报不取消后台请求。
- 用户在上一条等待回复时继续说话，Turn 可以照常完成并进入 queued，不应被丢弃或塞进输入框。
- 唤醒会话 30 秒续期规则保持独立。有效人声与助手活动仍按现有规则续期；排队本身不能无限期延长唤醒会话。
- 唤醒确认通知不能错误地设置用户请求的交付状态。若当前后台协议必须共用文本通道，通知也应由交付管理器以独立类别调度。

## 4. 发送确认、断线与不确定状态

当前 `sendText(): boolean` 的 true 仅表示本地适配器接受。它不是远端 ACK，也不证明模型开始推理。当前 `onMessage(text)` 没有请求 ID，不能严格关联响应。

因此首轮实现采用保守语义：

| 情况 | 本地处理 |
|---|---|
| 未连接，尚未调用 sendText | 保留为 `queued` |
| sendText 返回 false | 标记 `failed` 或保持 queued，按适配器明确语义处理；原文保留 |
| sendText 返回 true | 标记 `waiting-reply`，不宣称远端确认 |
| 等待期间连接断开 | 标记 `uncertain`，不自动重发 |
| 收到当前串行请求的最终消息 | 在单请求假设下完成当前项，再推进队列 |
| 等待超时但连接仍在 | 标记 `uncertain`，等待用户决定；不自动重发 |
| 页面关闭/刷新 | 未发送消息可在本轮先提示未交付；持久化恢复另行设计 |

**重要协议限制：** 若后台可能主动推送无关消息，或一次请求产生多条 final 消息，则仅凭 `onMessage(text)` 无法可靠判断哪条消息完成了哪项请求。首轮交付管理器必须明确记录这一限制，并通过测试验证当前 Nestor 的实际消息行为。未来如需强关联、可靠重试或远端取消，应扩展可替换的 `BackendAdapter` 契约，增加请求 ID、ACK/完成/失败事件及幂等语义；不得把 Nestor SDK 类型泄漏到 interaction 层。

## 5. 状态与可观察性

轮次状态与消息交付状态分开观察，不合并成一个庞大状态枚举。

- UserTurnManager：`idle / collecting / settling / finalized`。
- MessageDeliveryManager：每条消息有独立状态；管理器另有队列快照（队列长度、当前活动消息、是否可发送）。
- ASR 仍由 SpeechInteraction 观察。
- 后台连接仍由 ConversationController 观察。
- TTS 仍由终端播放能力观察。

UI 状态是这些模块的只读投影。展示文案不能作为程序逻辑判断依据；稳定 code/state 才能用于逻辑。

## 6. 建议调用链

### 自主监听

```text
ContinuousListeningService
  └─ 生成带 captureSessionId / segmentId / sequence / monotonic timestamps 的片段
      └─ WakeWordSessionCoordinator
          ├─ 等待 KWS flush 并完成唤醒授权
          └─ SpeechInteraction.recognize()
              └─ 返回带原始片段元数据的识别结果
                  └─ UserTurnManager
                      └─ finalized Turn
                          └─ MessageDeliveryManager.enqueue(user-speech)
                              └─ ConversationController.sendText()
```

### 手动录音与文字输入

```text
手动录音 → SpeechInteraction.recognize() → 单片段 finalized Turn ─┐
                                                                  ├→ MessageDeliveryManager
手动输入 ───────────────────────────────→ user-text 消息 ─────────┘
                                                                    └→ BackendAdapter
```

以上为职责目标，不是当前已实现调用链。

## 7. 自动化测试要求

### UserTurnManager

| ID | 场景 | 预期 |
|---|---|---|
| T01 | 一个完整片段 | 只生成一个 Turn |
| T02 | 同一表达分成两个片段 | 在 settling 窗口内合并为一个 Turn |
| T03 | 连续三个片段 | 文本按采集序号完整排序 |
| T04 | ASR 完成顺序与采集顺序相反 | 仍按采集序号输出 |
| T05 | 新片段在 settling 期间到达 | 重置 settling，不提前 finalize |
| T06 | 超过 settling 窗口的新片段 | 创建新 Turn，不回写旧 Turn |
| T07 | 同一片段重复回调 | 不重复追加、不重复输出 |
| T08 | 一个片段 ASR 失败 | 显式保留失败状态；后续片段仍可处理 |
| T09 | 空白识别结果 | 不创建空消息 |
| T10 | capture session 改变 | 不跨采集会话误合并 |
| T11 | dispose 后 ASR 迟到返回 | 不产生新 Turn 或交付 |

### MessageDeliveryManager

| ID | 场景 | 预期 |
|---|---|---|
| T12 | 一条消息入队且连接正常 | 发送一次，进入 waiting-reply |
| T13 | 上一条等待回复时再入队 | 第二条保留 queued，不覆盖第一条 |
| T14 | 第一条收到回复 | 再按顺序发送第二条 |
| T15 | 连续多个语音 Turn | 每条独立保存，按顺序交付 |
| T16 | 手动编辑输入框时 ASR 完成 | 输入框内容不变，语音消息独立入队 |
| T17 | 发送返回 false | 原文保留，状态可恢复 |
| T18 | sendText 返回 true | 不错误显示为远端确认 |
| T19 | 等待回复期间断线 | 当前项 uncertain，后续项 queued，不自动重发当前项 |
| T20 | 断线时尚未发送的队列项 | 连接恢复后可继续发送 |
| T21 | 重复完成回调 | 不重复推进队列或重复发送 |
| T22 | 收到无关联后台消息 | 按协议限制处理，不伪称严格关联 |
| T23 | 唤醒通知与用户请求同时待发 | 类别独立，不覆盖用户消息 |
| T24 | 队列达到容量上限 | 明确拒绝/提示，不静默丢弃 |
| T25 | dispose 时仍有待处理任务 | 不发生迟到发送 |

### 回归测试

| ID | 场景 | 预期 |
|---|---|---|
| T26 | ASR 任务失败后紧接下一段 | 后续 ASR 正常执行 |
| T27 | 用户停顿 1–2 秒后继续说 | 当前 VAD 策略保留连续表达 |
| T28 | 用户在等待回复时继续说 | 第二轮进入消息队列 |
| T29 | TTS 播报期间插话 | 当前本地打断与唤醒授权行为不回归 |
| T30 | 多轮交流持续超过 30 秒 | 现有会话续期规则有效，队列不错误续期 |
| T31 | 手动录音与自主监听交替使用 | 共享麦克风生命周期不回归 |

## 8. 分阶段实施计划

每个阶段独立实现、自动化验证后再进入下一阶段：

1. **接口与时间元数据**：定义 Segment/Turn/Message 的稳定类型；为片段增加采集会话 ID、片段 ID、采集序号及单调时间戳。保留现有唤醒墙上时钟参数。
2. **UserTurnManager**：只实现轮次归并、settling、去重、失败片段和 dispose；先用虚拟时钟完成 T01–T11。
3. **MessageDeliveryManager**：实现本地消息队列、串行发送、状态与保守的 uncertain 语义；先完成 T12–T25。
4. **统一接入**：自主监听、手动录音、手动文本统一进入交付管理器；移除语音结果对 `inputText` 的暂存依赖。
5. **设备回归**：完成 T26–T31，再进行真实设备长时间连续交流测试。

每一步先审查接口与测试，再写实现；不一次性重构整个 `App.vue`。

## 9. 明确不做的事情

首轮不做：

- 修改 VAD 的 650ms / 2200ms 阈值或 Sherpa/KWS 算法。
- 修改麦克风采集、共享音轨、pre-roll、音频编码和 TTS 播放/打断实现。
- 引入 Pipecat、LiveKit 或新的通用事件总线。
- 将轮次管理绑定到 Nestor。
- 在没有幂等键和远端 ACK 时自动重发 uncertain 消息。
- 将所有能力强行合并成一个全局状态枚举。
- 把队列逻辑继续堆进 `App.vue`。
- 首轮引入跨刷新持久化、复杂优先级调度或后台请求取消。

## 10. 待实现前确认的决策

以下项目必须在接口设计/实现前通过测试或小范围审查确定：

1. settling 窗口初始值及其配置位置：以实际采集结束时间和用户连续表达体验为依据，不以 ASR 完成时间为依据。
2. 片段 ASR 失败时的轮次策略：首轮建议不静默拼接失败前后的文本；保留失败信息，并向用户明确提示该轮不完整。
3. 当前 Nestor 对一条用户文本是否稳定地产生一个可识别的 final 回调；是否存在主动消息、多 final 或延迟消息。
4. 等待回复超时的展示与人工恢复交互；超时只进入 uncertain，不触发自动重发。
5. 消息队列容量上限与满队列提示方式。
6. 唤醒通知与用户消息共用当前 Nestor 文本通道时的顺序规则。

完成上述确认后，才能冻结接口并开始分模块实现。


## 11. 核心接口契约（第一版冻结草案）

本节把前述职责描述收敛为可实现、可测试的 TypeScript 契约。它仍是设计文档，不代表代码已创建。

### 11.1 时间、身份与不可变性

- `captureSessionId`：每次连续采集运行唯一；采集服务启动时创建，停止后不复用。
- `segmentId`：每个采集片段唯一；在片段被采集服务确认结束时创建。
- `sequence`：从 0 或 1 开始的会话内严格递增整数；只在采集片段产生时分配，绝不按 ASR 开始/完成顺序分配。
- `startedAtMonotonic` / `endedAtMonotonic`：来自同一采集时钟域，单位毫秒；用于片段排序辅助、间隔计算与 settling。不得与 `Date.now()` 混算。
- `capturedAtWallClock`：保留当前 `segmentStartedAt = Date.now()` 的墙上时钟语义，用于既有唤醒时间窗与日志兼容；不参与时长计算。
- 所有身份、序号、时间与识别结果在交付后只读。音频载荷不放入轮次或消息记录。

目前 `ContinuousListeningService` 的回调只传出 `Date.now()` 起始时间和样本位置，没有单调开始/结束时间、会话 ID 或序号。因此第一阶段必须在采集服务内部补齐元数据；单靠现有回调参数无法由上层准确推算。

### 11.2 SpeechSegment 与采集/识别分层

采集事实与 ASR 结果分开，避免轮次管理器持有音频：

```ts
export interface SpeechSegmentMetadata {
  readonly segmentId: string;
  readonly captureSessionId: string;
  readonly sequence: number;
  readonly startedAtMonotonic: number;
  readonly endedAtMonotonic: number;
  readonly capturedAtWallClock: number;
  readonly speechPresenceConfirmed: boolean;
  readonly durationMs: number;
}

export interface CapturedSpeechSegment {
  readonly metadata: SpeechSegmentMetadata;
  readonly audio: AudioPayload;
}

export type SpeechRecognitionResult =
  | {
      readonly status: "recognized";
      readonly text: string;
      readonly provider?: string;
    }
  | {
      readonly status: "empty";
      readonly provider?: string;
    }
  | {
      readonly status: "failed";
      readonly error: {
        readonly code: string;
        readonly message: string;
      };
      readonly provider?: string;
    };

export interface SpeechSegment {
  readonly metadata: SpeechSegmentMetadata;
  readonly recognition: SpeechRecognitionResult;
}
```

规则：

1. `CapturedSpeechSegment` 只在采集层到 ASR 调度层短暂持有；ASR 完成后将 metadata 与识别结果组合成 `SpeechSegment`。
2. `durationMs` 继续保留当前 VAD 语音时长统计语义，不宣称等于包含 pre-roll 的 WAV 载荷精确时长。
3. `empty` 与 `failed` 必须区分；失败不是空文本，空文本也不创建交付消息。
4. `provider` 是诊断元数据，不参与排序、轮次边界或消息内容判断。
5. 同一 `segmentId` 的采集注册与识别完成均须幂等；重复完成回调不得覆盖第一次终态结果。

### 11.3 片段调度边界：先登记，再授权/识别

当前 `ContinuousListeningService.onSegment` 的契约是同步 `void`。控制器提供 async 回调并不会让采集服务等待其 Promise；协调器又会先等待 `wakeWord.flush()` 再进入 ASR 队列。因此仅给 ASR 结果排序不足以保证顺序。

第一版必须采用两阶段片段入口：

```ts
export interface SpeechSegmentScheduler {
  registerCaptured(segment: CapturedSpeechSegment): void;
  completeRecognition(
    segmentId: string,
    result: SpeechRecognitionResult,
  ): void;
  dispose(): void;
}
```

- 采集服务每次产生片段时，先同步登记 metadata 与 sequence，再把音频交给 KWS/ASR 路径。
- KWS flush 可以异步，但不能改变已分配的 sequence。
- ASR 任务可以按当前串行队列执行；结果按 `segmentId` 回填，不按 Promise 完成顺序追加。
- scheduler 必须限制未完成片段数量；达到上限时产生明确故障/背压信号，不能静默丢片段。
- 采集停止或会话失效后，迟到的 KWS/ASR 结果只可完成诊断记录，不得进入新会话或已 finalize 的 Turn。
- 如果后续证明可以通过一个有序异步队列保证 enqueue 顺序，也仍保留采集时分配的 sequence 作为最终排序依据。

### 11.4 UserTurn 与 UserTurnManager

```ts
export type UserTurnState =
  | "collecting"
  | "settling"
  | "finalized"
  | "incomplete";

export interface UserTurnSegmentFailure {
  readonly segmentId: string;
  readonly sequence: number;
  readonly code: string;
  readonly message: string;
}

export interface UserTurn {
  readonly turnId: string;
  readonly captureSessionId: string;
  readonly state: "finalized" | "incomplete";
  readonly segmentIds: readonly string[];
  readonly text: string;
  readonly startedAtMonotonic: number;
  readonly endedAtMonotonic: number;
  readonly failures: readonly UserTurnSegmentFailure[];
}

export interface UserTurnManagerSnapshot {
  readonly state: "idle" | "collecting" | "settling";
  readonly pendingSegmentCount: number;
  readonly activeTurnId: string | null;
}

export interface UserTurnManager {
  registerSegment(metadata: SpeechSegmentMetadata): void;
  completeSegment(segment: SpeechSegment): void;
  closeCaptureSession(captureSessionId: string): void;
  getSnapshot(): UserTurnManagerSnapshot;
  subscribe(listener: (turn: UserTurn) => void): () => void;
  dispose(): void;
}
```

说明与约束：

- `registerSegment` 在片段采集结束时调用，确保轮次管理器知道该 sequence 已存在，即使 KWS/ASR 还未完成。
- `completeSegment` 只回填已登记片段；未知 ID、会话不匹配或重复终态回调不得污染活动 Turn。
- 同一会话内严格按 sequence 输出。前序片段尚未完成时，后序结果即使先返回，也必须等待；达到明确的识别等待上限后将缺失项转成显式失败，不能越过后假装顺序完整。
- settling 截止时间以最后一个片段的 `endedAtMonotonic` 为依据，而不是 ASR 完成时间；但 finalize 还必须满足该轮所有已登记片段均已识别终态。
- 新片段在截止前登记，重置该轮 settling 截止时间。超过截止时间才登记的新片段进入新 Turn，不回写已输出 Turn。
- `closeCaptureSession` 是停止/设备丢失等明确采集生命周期边界；会话关闭后不得继续向该会话追加片段。仍在识别中的片段按超时/失败策略收束。
- Turn 只有在所有片段均有终态结果后才能 finalize。若含失败片段，输出 `incomplete`，保留成功文本和逐段失败；UI 必须明确告知不完整，不自动把残缺文本当作完整指令发送。
- `finalized` 是一次性输出事件，不是可继续修改的长期活动状态。已输出 Turn 不可追加。

轮次管理器必须使用可注入时钟/调度器，不直接依赖真实全局计时器，以便对 settling、超时和边界时刻做确定性测试。settling 的具体毫秒值仍待设备数据确定。

### 11.5 DeliveryMessage 与 MessageDeliveryManager

```ts
export type DeliveryMessageSource =
  | "user-text"
  | "user-speech"
  | "wake-notification";

export type DeliveryMessageState =
  | "queued"
  | "sending"
  | "waiting-reply"
  | "completed"
  | "failed"
  | "uncertain";

export interface DeliveryMessage {
  readonly messageId: string;
  readonly source: DeliveryMessageSource;
  readonly turnId?: string;
  readonly text: string;
  readonly state: DeliveryMessageState;
  readonly createdAt: number;
  readonly attemptedAt?: number;
  readonly locallyAcceptedAt?: number;
  readonly completedAt?: number;
  readonly failure?: {
    readonly code: string;
    readonly message: string;
  };
}

export interface NewDeliveryMessage {
  readonly source: DeliveryMessageSource;
  readonly turnId?: string;
  readonly text: string;
}

export interface MessageDeliverySnapshot {
  readonly connected: boolean;
  readonly queuedCount: number;
  readonly activeMessageId: string | null;
  readonly blockedByUncertainMessageId: string | null;
  readonly messages: readonly DeliveryMessage[];
}

export interface MessageDeliveryManager {
  enqueue(message: NewDeliveryMessage): string | null;
  setConnectionState(connected: boolean): void;
  handleBackendMessage(text: string): void;
  handleBackendError(error: unknown): void;
  resolveUncertain(messageId: string, resolution: "confirmed-completed" | "confirmed-not-sent"): boolean;
  getSnapshot(): MessageDeliverySnapshot;
  subscribe(listener: (snapshot: MessageDeliverySnapshot) => void): () => void;
  dispose(): void;
}
```

消息状态只允许以下转换：

- `queued → sending`：连接可用、没有活动请求且队列未被 uncertain 阻塞。
- `sending → waiting-reply`：`sendText` 返回 true；含义仅为适配器本地接受。
- `sending → failed`：`sendText` 返回 false，且适配器契约能证明没有本地接受。
- `sending → uncertain`：调用期间发生异常，无法证明后台是否接受。
- `waiting-reply → completed`：在当前单请求启发式下收到被判定为该请求完成的 final 消息。
- `waiting-reply → uncertain`：连接断开、等待超时或生命周期结束，无法确认请求结果。
- `failed`、`completed` 为终态；`uncertain` 只能通过显式、可审计的人工/协议决议离开，不能自动回到 queued。

额外安全约束：

1. 每个消息在入队时冻结文本；输入框只负责编辑，不是队列缓存。
2. 首轮单请求模式下，最多一个用户请求处于 sending/waiting-reply。
3. 一旦出现 uncertain，暂停后续消息派发。原因是无 request ID 时继续发送会使之后收到的回复无法可靠归属；不能为了队列吞吐牺牲指令顺序与安全性。
4. `confirmed-completed` 只用于用户或未来可靠协议明确确认已完成；`confirmed-not-sent` 只用于能够证明没有发送/执行的情况。用户选择“重新发送”不能直接把 uncertain 改成 queued，必须明确告知可能重复执行的风险并走独立确认流程。
5. 队列容量满时 `enqueue` 返回 null，并通过快照/故障向 UI 反馈；调用方必须保留原始文本并告知用户，不能静默丢弃。
6. 唤醒通知是独立来源，但当前 Nestor 将其编码成文本发送；首轮必须先确定通知是否占用单请求通道及优先级。未确定前不得让 wake notification 越过用户请求。
7. `completed` 在当前协议中只能称为“按单请求假设收到回复”，不能在 UI 或文档中称为远端 ACK/严格请求关联。

### 11.6 后台协议演进边界

当前 `BackendAdapterCallbacks.onMessage(text)` 不携带消息 ID，`sendText(text): boolean` 仅表达本地接受。第一版管理器必须以单请求、保守暂停策略工作，并对 Nestor 是否存在主动 final、多 final、延迟 final 做专项验证。

未来可替换的通用后台契约可演进为带有 `requestId` 的提交与事件模型（accepted/completed/failed），并支持幂等键；这些能力应定义在 `BackendAdapter` 抽象层，不得让 Nestor SDK 类型渗透到 `interaction` 层。本阶段不修改后台协议。

### 11.7 第一阶段冻结范围

本次接口冻结只包括：

- `SpeechSegmentMetadata` / `CapturedSpeechSegment` / `SpeechRecognitionResult` / `SpeechSegment`。
- `SpeechSegmentScheduler` 的两阶段登记与识别完成边界。
- `UserTurn` / `UserTurnManager` 的登记、识别完成、会话关闭、快照与一次性输出。
- `DeliveryMessage` / `MessageDeliveryManager` 的入队、连接变化、后台消息、故障、快照、订阅与 uncertain 显式决议。

暂不冻结 settling 毫秒值、队列容量数值、ASR 等待超时数值、唤醒通知优先级，以及 Nestor final 的完成判定规则；这些必须由设备观察或参数化测试确定。

本节接口契约已落实到 `src/interaction/SpeechTurnContracts.ts`，并由 `SpeechTurnContracts.contract.test.ts` 提供编译期正反向类型样例。CI 已验证架构检查、现有单元测试、TypeScript 类型检查与 Vite 构建通过。下一阶段才开始实现有状态的片段调度与轮次管理器；本阶段仍不接入 Vue 页面，也不改现有音频采集行为。


## 12. 第一阶段进度记录

- 核心契约文件：`src/interaction/SpeechTurnContracts.ts`。
- 编译期契约样例：`src/interaction/SpeechTurnContracts.contract.test.ts`，覆盖有效识别、空识别、失败识别、未完成 Turn、消息来源联合类型和只读序号约束。
- 类型文件与契约样例均已进入当前功能分支。
- GitHub Actions Validate Web Satellite：成功；架构边界检查、既有 Node 单元测试、TypeScript 类型检查及 Vite 构建全部通过。
- Docker 镜像构建工作流：成功。此次仅增加类型契约，不要求部署新镜像进行设备验收。
- 当前仅完成类型契约与编译期测试；尚未实现 scheduler、UserTurnManager 或 MessageDeliveryManager，也没有改变运行时行为。


## 12. UserTurnManager 第一版实现记录（未接入业务）

### 12.1 已实现范围

新增 `src/interaction/UserTurnManager.ts`，实现纯内存的轮次归并器：

- 采集会话内只接受严格递增的 `sequence`；重复登记相同片段幂等，ID 冲突或序号倒退明确拒绝。
- 按片段采集时间判断是否处于同一静默合并窗口，不使用 ASR 完成时间决定轮次边界。
- 片段 ASR 可以乱序完成；最终文本与 segmentIds 始终按采集序号排列。
- `recognized / empty / failed` 三种识别终态分别处理；失败保留逐段原因，空结果不生成文本。
- 只有静默窗口结束且本轮所有片段进入识别终态后才输出不可变 Turn。
- 识别超时转为显式 `asr.recognition-timeout` 失败；超过待识别容量时拒绝新登记，不静默丢弃。
- 关闭采集会话只封闭该会话的轮次，不取消已经发出的 KWS/ASR 工作；迟到结果仍可完成旧会话 Turn，超时才转为失败。
- dispose 取消所有计时器、清理订阅和内部记录；销毁后拒绝新登记。

### 12.2 时间与容量参数

`UserTurnManagerOptions` 不提供隐式默认值，构造时必须显式传入：

- `settlingMs`：静默合并窗口；具体数值仍由后续设备测试确定。
- `recognitionTimeoutMs`：从片段登记时起计算的识别等待上限，包含后续 KWS/ASR 排队时间；需结合实际 ASR 延迟校准。
- `maxPendingSegments`：尚未得到识别终态的片段数量上限。
- `scheduler`：提供单调时钟、延迟调度和取消能力；其时钟必须与片段元数据的 monotonic 时间处于同一时钟域。

所有参数均可注入，单元测试使用虚拟时钟，不依赖真实等待。

### 12.3 自动化验证

新增 `src/interaction/UserTurnManager.test.mjs`，覆盖：

- 同一表达多片段合并与按采集顺序拼接；
- 超出静默窗口后新建 Turn；
- ASR 逆序完成；
- 重复登记、重复识别完成和冲突元数据；
- 序号倒退拒绝；
- 不同采集会话隔离；
- 识别超时与显式失败；
- 空识别结果；
- 采集会话关闭后仍允许旧 ASR 完成；
- 会话关闭后禁止新片段进入；
- 容量上限背压；
- dispose 后计时器清理和迟到回调抑制。

截至提交 `461972fbe8518b000016850186727553d328d45d`，GitHub Actions 验证结果：

- 架构边界检查：通过。
- 单元测试：214/214 通过。
- TypeScript 类型检查与 Vite 生产构建：通过。
- Docker 镜像构建与推送：通过。

### 12.4 尚未完成

- `UserTurnManager` 尚未接入 `ContinuousListeningService`、`WakeWordSessionCoordinator` 或手动录音路径。
- settling、识别超时和容量上限尚无设备调优值；当前只提供显式参数，不把测试值当作生产默认值。
- `SpeechSegmentScheduler` 已有独立实现，但尚未接入现有 KWS/ASR 业务路径；因此当前运行时调度顺序未改变。
- 尚未实现 `MessageDeliveryManager`。
- 本阶段不要求用户更新设备镜像或做真实设备验收；后续接入完成后再安排整体验收。


## 13. SpeechSegmentScheduler 第一版实现记录（未接入业务）

### 13.1 已实现范围

新增：

- `src/interaction/OrderedSpeechSegmentScheduler.ts`
- `src/interaction/OrderedSpeechSegmentScheduler.test.mjs`

并在 `SpeechTurnContracts.ts` 增加显式配置契约 `SpeechSegmentSchedulerOptions`。

第一版调度器遵循以下规则：

1. `registerCaptured` 同步执行片段元数据登记回调；登记成功后才将音频放入异步队列。
2. `sequence` 必须在同一采集会话内严格递增；不同会话分别维护序号。
3. 重复登记仍在等待中的同一片段且元数据一致时幂等；ID 冲突和序号倒退明确拒绝。
4. 队列串行执行完整的 `processCaptured` Promise，而不只是串行执行 ASR。未来接入时，KWS flush、唤醒授权、音频裁剪和 ASR 必须处于同一个处理回调中。
5. 处理失败转换为 `speech.segment-processing-failed` 终态，再继续执行后续片段，不让单段故障卡住队列。
6. 识别结果通过 `segmentId` 回填；未知 ID、重复完成和已销毁后的迟到完成不会重复通知。
7. 队列容量覆盖排队中与正在处理的片段；满载时报告 `speech.segment-queue-full` 并拒绝登记，不静默丢弃。
8. dispose 清除待处理表并释放排队任务持有的音频引用；已经开始执行的异步处理无法由当前接口强制取消，但其迟到结果会被忽略。

### 13.2 自动化验证

新增测试覆盖：

- 采集元数据同步登记先于异步处理；
- 完整异步处理链按采集顺序串行执行；
- 前一片段处理失败后，后续片段继续执行；
- 重复登记幂等、冲突 ID 和序号倒退拒绝；
- 不同采集会话独立维护序号；
- 队列容量背压；
- 通过 segmentId 完成回填及重复完成抑制；
- dispose 后排队片段不再处理、音频引用释放。

提交 `f92eb7b145719de73e4170da627105daccce2d0b` 的 GitHub Actions 验证：

- 架构边界检查：通过。
- 单元测试：223/223 通过。
- TypeScript 类型检查与 Vite 生产构建：通过。
- Docker 镜像构建与推送：通过。

### 13.3 后续状态

本节记录 scheduler 初版提交时的状态。后续采集元数据与运行时组合接入见第14、15节。手动录音仍是独立路径；MessageDeliveryManager 尚未实现。


## 14. 采集层片段身份与单调时间（已实现）

### 14.1 元数据来源

新增平台无关类型 `src/core/SpeechSegmentMetadata.ts`，由采集层、交互层共同引用，避免 service 反向依赖 interaction。

每个实际交付给 `onSegment` 的片段，在同步回调前生成：

- `captureSessionId`：一次自主监听生命周期一个 ID。
- `segmentId`：由 `captureSessionId` 与该会话内序号组成。
- `sequence`：从 0 开始，仅在片段实际交付时递增。
- `startedAtMonotonic / endedAtMonotonic`：来自 `AudioFrame.timestampMs` 的同一单调时钟域。
- `capturedAtWallClock`：片段交付时的墙上时钟时间。
- `speechPresenceConfirmed` 与 `durationMs`：沿用现有本地人声门控和 VAD 时长语义。

### 14.2 生命周期规则

- 自主监听 start 创建新采集会话；stop、设备丢失或完整清理结束该会话。
- AEC 音频处理重新配置会重启 Monitor，但不创建新采集会话，也不重置序号。
- TTS 播报期间插话与普通自主监听共用同一会话 ID 和序号。
- 带有 pre-roll 的音频片段，其单调起点取实际进入音频载荷的第一帧时间；VAD 语音时长仍单独保留。
- 原有 `segmentStartedAt` 墙上时钟参数没有改变，继续用于唤醒窗口判断；不以单调时间替代它。
- 手动录音仍是独立路径，尚未纳入此采集会话身份。

### 14.3 自动化验证

新增或扩展测试覆盖：

- VAD Monitor 原样传递音频帧单调时间戳；
- 普通连续监听片段具有稳定会话 ID、递增序号和正确起止时间；
- AEC Monitor 重启后会话 ID 与序号连续；
- stop/start 创建新会话并将序号重置为 0；
- 播报期间插话也生成相同元数据契约；
- PlaybackSpeechBuffer 的 pre-roll 起点保留第一帧单调时间。

本阶段不改变 VAD 阈值、分段策略、KWS 授权、ASR 提交方式或 TTS 播放行为。


## 15. 有序语音轮次管线接入（已实现，策略待校准）

### 15.1 新增组合层

新增 `src/interaction/SpeechTurnPipeline.ts`，将以下三项组合为单一入口：

1. `DefaultUserTurnManager`：采集回调同步登记片段，并按单调时间归并用户表达。
2. `OrderedSpeechSegmentScheduler`：在同步登记成功后，将完整 KWS/授权/音频裁剪/ASR 流程按采集顺序串行执行。
3. `SpeechTurnPipeline`：通过 segmentId 将识别终态回填到原始元数据，等待 Turn 结束后只输出一次不可变表达。

`CapturedSpeechSegment` 同时携带既有唤醒授权所需的 `segmentStartedAtWallClock` 与 `segmentAudioStartSample`。这样 scheduler 不需要猜测或重建原有唤醒窗口与样本时钟参数。

### 15.2 运行时接入边界

- `BrowserSatelliteAudioController` 已支持将采集片段同步登记到 `SpeechTurnPipeline`。
- `WakeWordSessionCoordinator.processSpeechSegment` 负责单段的 KWS flush、唤醒授权、本地人声门控、唤醒词裁剪和 ASR，并返回 `recognized / empty / failed`；它不再负责在新管线模式下逐段发送消息。
- 只有 `UserTurnManager` 输出 `finalized` 且文本非空时，Controller 才调用既有文本交付回调。
- `incomplete` Turn 会显示明确状态，不自动发送残缺文本。
- 轮次 settling 期间也计入唤醒会话 busy 状态，避免 30 秒空闲计时在轮次尚未完成时误触发。
- 新采集会话到来时，旧会话会被封闭；旧会话已经登记的 ASR 结果仍可完成自己的 Turn，不会混入新会话。
- 手动录音仍保留原有单段识别和交付路径，尚未纳入自主监听轮次归并。

### 15.3 显式策略门控

`BrowserSatelliteAudioDependencies.speechTurnPolicy` 是显式注入项，包含：

- `settlingMs`
- `recognitionTimeoutMs`
- `maxPendingSegments`
- 与采集帧时间戳同一时钟域的 timer scheduler

当前浏览器组合根尚未注入该策略，因此保留旧路径作为兼容运行方式。没有把测试用参数伪装成生产值。待真实设备数据确定静默合并窗口、识别超时与队列容量后，再由组合根显式启用新管线。

### 15.4 自动化验证

新增 `SpeechTurnPipeline.test.mjs`，覆盖同步登记、异步 KWS/ASR 顺序、逆序/慢任务保护、完整 Turn 输出、不完整 Turn 阻断、采集会话隔离和容量背压。扩展 Controller 测试验证启用策略后的完整表达交付与不完整表达不发送，并保留无策略时的兼容路径；扩展 Coordinator 测试验证识别结果与消息交付职责分离。

本阶段 CI 验证结果以最新提交对应的 GitHub Actions 为准。即使 Docker 镜像构建成功，在生产组合根尚未注入策略前，设备运行行为仍保持旧路径；当前无需用户更新镜像做设备验收。


## 16. MessageDeliveryManager 第一版实现（未接入页面）

### 16.1 已实现范围

新增：

- `src/interaction/DefaultMessageDeliveryManager.ts`
- `src/interaction/DefaultMessageDeliveryManager.test.mjs`

实现保守的单请求交付策略：

1. 入队时冻结并保存文本，输入框不再被当作待发送消息缓存。
2. 只允许一个消息处于 `sending / waiting-reply`；其余消息按 FIFO 排队。
3. `sendText` 返回 `true` 只记为本地接受，不当作后台确认。
4. `sendText` 返回 `false` 视为适配器明确未接受，可记录为 `failed` 并继续下一条。
5. 发送调用异常、等待回复超时、连接在请求期间断开，均转为 `uncertain`。
6. 一旦出现 `uncertain`，暂停后续派发；重连不会自动重发。
7. 只有显式 `confirmed-completed` 或 `confirmed-not-sent` 决议才能解除阻塞；后者才允许重新排队。
8. 队列满时返回 `null` 并报告 `delivery.queue-full`，不会静默丢弃。
9. 后台 final 消息只在单请求模式下完成当前活动消息；无活动消息时不误认领。
10. 终态历史保留有界，避免长期运行导致内存持续增长。

### 16.2 显式策略

`MessageDeliveryManagerOptions` 要求注入：

- `maxPendingMessages`：排队、发送中、等待回复与 uncertain 消息总容量。
- `replyTimeoutMs`：当前协议没有 requestId 时的回复等待上限。
- `now`：诊断用墙上时钟。
- `scheduler`：可注入的超时调度器。
- `send`：由组合根映射到具体 BackendAdapter；管理器不依赖 Nestor。

容量和超时尚未经过真实设备数据校准，不在本阶段设置生产默认值。

### 16.3 自动化验证

新增测试覆盖 FIFO 单飞、明确拒绝、异常 uncertain、断线 uncertain、超时 uncertain、重连不自动重发、显式解决后继续派发、队列满背压、同步 final 重入保护与快照不可变。

当前管理器尚未接入 `App.vue`、`ConversationController` 或 `SpeechTurnPipeline`。因此这只是独立实现与自动化验证，不代表连续语音的多条完整指令已经在真实设备上自动排队交付。生产接入前还需要明确唤醒通知与用户消息的通道优先级，并为 uncertain 决议提供清晰的用户界面。


## 17. ConversationDeliveryCoordinator 第一版（独立接线层，尚未启用）

### 17.1 唤醒通知类型化

`DeliveryMessage` 与 `NewDeliveryMessage` 现在采用区分联合：

- `user-text` 与 `user-speech` 必须携带非空文本；语音消息还可携带 `turnId`。
- `wake-notification` 是独立的无文本意图，不再伪造普通用户文本。
- Nestor 当前将唤醒通知翻译成特殊提示词的实现继续留在 `NestorAdapter`；通用交付管理器只识别消息意图，不包含 Nestor 协议内容。

### 17.2 协调层

新增 `src/interaction/ConversationDeliveryCoordinator.ts`，负责：

- 将手动文本、已完成的语音 Turn 和唤醒通知映射为统一交付队列；
- 拒绝 `incomplete` 语音 Turn，避免残缺识别内容被自动发送；
- 将连接状态、后台 final 和后台错误转交 `MessageDeliveryManager`；
- 通过注入的通用传输接口调用 `sendText` 或 `notifyWakeWithoutCommand`，不依赖 Nestor SDK；
- 暴露队列快照、订阅和显式 uncertain 决议入口。

### 17.3 当前边界

协调层与消息管理器均已实现，但尚未接入 `App.vue` 或生产组合根。当前运行时消息发送行为没有改变，尚未启用生产队列、uncertain 用户界面或新的语音 Turn 策略。队列容量和回复超时仍需设备数据校准。

Nestor final 仍没有通用 requestId。当前单飞队列只能在“一个活动请求对应一个 final”的协议假设下关联回复；迟到 final、多 final 或后台主动 final 的语义仍需单独验证，不能将本阶段描述为端到端消息关联已解决。

### 17.4 自动化验证范围

新增 `ConversationDeliveryCoordinator.test.mjs`，覆盖：

- 手动文本、完整语音 Turn 和唤醒意图共用 FIFO；
- 唤醒通知以无文本类型进入队列，不泄漏 Nestor 特殊提示词；
- incomplete Turn 不进入交付队列；
- 后台错误将活动消息置为 uncertain 并阻塞后续派发。

本阶段只完成契约与独立协调层，不要求更新镜像或真实设备验收。


## 18. Nestor 0.7.0 回复语义审查与多段文本修复

### 18.1 已从锁定 SDK 源码确认的事实

当前项目依赖固定为 `@nestor-home/satellite@0.7.0`。本节依据该版本 `v0.7.0` 的 `src/satellite.ts`、`src/dispatch.ts` 与 `src/wire.ts` 审查，不以最新版 SDK 行为替代当前版本事实。

1. `Satellite.sendText(text)` 创建 `input.text` 信封并调用当前 WebSocket sender。返回 `false` 表示当前没有可用连接；返回 `true` 只表示 sender 在 WebSocket OPEN 时调用了 `socket.send`，不代表服务器已处理或模型已回复。
2. `text.display(text, final)` 的 `final` 定义是助手本轮输出的最后一段。SDK 按顺序分发每个 `intent.text`；一轮可以先有一个或多个 `final=false` 片段，再以 `final=true` 结束。
3. SDK 的 `text.display` 回调只暴露 `text` 与 `final`，不暴露收到的 `intent.text` envelope ID。
4. `input.text` 自身有 envelope ID，但公开的 `sendText` 只返回布尔值，不把该 ID 返回给调用方，也没有在 `text.display` 回调中回传它。
5. SDK 对收到的每个服务端 intent 发送的 `ack` 是对该 intent envelope 的接收确认；它不是用户 `input.text` 的处理完成确认，也没有把两者关联起来。
6. 因此，Nestor 0.7.0 SDK 没有向当前终端提供可用于请求-回复配对的通用 requestId。单飞队列只能降低并发错配概率，不能从协议层证明某个 final 一定属于当前活动的本地消息。

### 18.2 已修复的多段回复截断

原 `NestorAdapter` 只在 `final=true` 时调用 `onMessage(text)`，会丢弃同一助手轮次中所有 `final=false` 的前置文本。

新增 `src/adapters/nestor/NestorTextTurnBuffer.ts`：

- 按 SDK 交付顺序缓存同一轮次的文本片段；
- 收到 `final=true` 后按原顺序无分隔拼接，向上层只交付一次完整回复；
- 连接断开或运行异常时清空未完成片段，避免跨连接拼接；
- 不把 Nestor SDK 类型或协议字段泄漏到通用交互层。

新增测试覆盖多片段拼接、单片段 final、断线清理和连续轮次隔离。

### 18.3 回复关联仍未解决的边界

`final=true` 能确认“当前助手输出轮次已结束”，但不能证明“该输出轮次对应某个本地 messageId”。SDK 当前没有提供 requestId 回显，也没有证明服务端不会产生与本地活动消息无关的助手输出。

因此：

- 交付管理器继续保持单飞，不允许多个本地请求同时等待回复；
- 超时、断线或发送异常仍进入 `uncertain`，不得自动重发或派发下一条；
- 不活动时收到的 final 不得认领任何消息；
- 发生 uncertain 后，迟到 final 不能自动解除阻塞或完成下一条消息；
- 用户显式解决 uncertain 前，队列保持暂停；
- 即使如此，若用户在无法确认旧轮次已彻底结束时手动放行，协议缺少 ID 仍使迟到 final 存在错配风险。

要获得严格的端到端关联，最终仍需后台协议支持请求 ID（或等价的会话轮次 ID）并在助手输出事件中回显。不能仅靠终端本地计时器或队列算法补出服务端没有提供的关联信息。

### 18.4 当前状态

本节完成 SDK 协议源码审查和 Nestor 多段回复缓冲修复。它没有改变 Nestor 协议，也没有启用生产消息队列或新的语音轮次策略。生产接入和设备验收仍待后续完成。


## 19. 后台请求关联协议 v1（设计草案，待实现）

### 19.1 目标与边界

终端本地的 `messageId` 只标识队列记录；它不能自动成为后台可识别的请求身份。协议必须显式携带并回传请求 ID，才能把传输事件与本地消息可靠关联。

v1 目标：

- 每条有回复预期的用户请求有一个端到端稳定的 `requestId`。
- 同一请求的所有流式输出、最终完成和明确失败事件都回传相同 `requestId`。
- 后台主动发言与用户请求的回复使用不同事件类型。
- 事件可去重、排序；未知请求或旧请求事件绝不完成当前活动请求。
- 断线后可以查询请求状态或恢复事件；不能依靠猜测、计时器或“当前只有一条活动消息”制造关联。
- 不把 Nestor SDK 或其他供应商协议暴露给交互层。

本节是通用协议草案，不代表当前 Nestor 0.7.0 已实现这些能力，也不改变现有生产行为。

### 19.2 三种身份不可混为一谈

| 身份 | 生成方 | 生命周期 | 用途 |
|---|---|---|---|
| `messageId` | 桂芬儿终端 | 本地队列记录 | UI、队列和诊断 |
| `requestId` | 桂芬儿终端 | 一次逻辑请求，重试时保持不变 | 端到端请求/回复关联与幂等去重 |
| `eventId` | 事件发送方 | 单个协议事件 | 重复事件去重 |

`requestId` 在同一逻辑请求的重试中必须保持不变，并由后台直接作为幂等键使用。若将来需要区分每次网络发送尝试，可另加 `attemptId`，但它不能替代 `requestId`，也不能改变请求的幂等身份。

### 19.3 请求类型

建议使用显式区分联合：

```ts
type BackendRequest =
  | {
      type: "request.submit";
      protocolVersion: 1;
      requestId: string;
      kind: "user-message";
      text: string;
    }
  | {
      type: "notification.wake";
      protocolVersion: 1;
      notificationId: string;
    };
```

规则：

- `user-message` 是需要助手处理并产生最终结果的请求。
- `notification.wake` 是“用户唤醒了终端，但尚未提供具体指令”的通知，不应伪装成用户文本，也不应默认占用一个等待回复的请求槽位。
- 若产品确实希望唤醒后助手主动说一句话，那句话是独立的后台主动输出事件；它不是用户命令的完成结果。
- 若某个唤醒流程确实要求请求-回复语义，应显式建模为另一种 request kind，并分配自己的 `requestId`，不能悄悄把 notification 变成普通消息。

### 19.4 后台事件

建议的 v1 事件：

```ts
interface BackendEventBase {
  protocolVersion: 1;
  eventId: string;
}

type BackendEvent =
  | (BackendEventBase & {
      type: "request.accepted";
      requestId: string;
    })
  | (BackendEventBase & {
      type: "assistant.output.delta";
      requestId: string;
      sequence: number;
      text: string;
    })
  | (BackendEventBase & {
      type: "request.completed";
      requestId: string;
      finalSequence: number;
    })
  | (BackendEventBase & {
      type: "request.failed";
      requestId: string;
      code: string;
      message: string;
      outcome: "not-executed" | "execution-failed";
      retryable: boolean;
    })
  | (BackendEventBase & {
      type: "notification.accepted";
      notificationId: string;
    })
  | (BackendEventBase & {
      type: "assistant.unsolicited";
      sequence: number;
      text: string;
      causedByNotificationId?: string;
    });
```

规则：

1. `request.accepted` 仅表示后台已接收该请求，不表示模型已完成。
2. `assistant.output.delta` 是流式展示内容，必须按同一 request 的 `sequence` 排序；它不能完成消息。
3. `request.completed` 是唯一成功终态，且必须携带原始 `requestId`。终端确认已收到截至 `finalSequence` 的所有输出后，才能将消息置为 completed；无文本回复时 `finalSequence` 使用 `-1`。
4. `request.failed` 是后台明确给出的终态。只有 `outcome="not-executed"` 且服务端保证幂等语义时，才允许安全重试；`execution-failed` 不代表此前没有副作用，不能自动重试。
5. `assistant.unsolicited` 没有 requestId，永远不能完成或失败任何用户请求。
6. 唤醒通知只由 `notification.accepted` 确认接收；它可能引发一条独立的 `assistant.unsolicited`，但不与普通用户消息的请求槽位竞争。
7. 所有事件的 `eventId` 必须唯一；同一请求内的输出 `sequence` 从 0 单调递增。重复 eventId 去重，序号缺口等待补发或通过恢复接口补齐，不能直接把不完整文本当成完整回复。

### 19.5 断线恢复、幂等与状态查询

仅在 WebSocket 上发送请求 ID 仍不够。还需要后台提供以下至少一种可靠恢复能力：

- `request.status(requestId)`：查询请求是否未接收、处理中、已完成或明确失败；或
- `events.resume(afterEventId)`：从最后确认的事件位置补发事件，并保证请求终态不会静默丢失。

同时，后台必须对同一 `requestId` 的重复提交做幂等处理：重复提交不得执行两次，而应返回已有请求状态或继续原请求。

终端处理原则：

- 断线时活动请求进入 `uncertain`，不能因为重连就重新发送。
- 重连后先查询状态/恢复事件；确认完成后再完成本地消息。
- 若后台不支持状态查询或事件恢复，uncertain 必须继续阻塞后续请求，直到有可靠人工处置；不能用“用户点了继续”伪造协议确认。
- 只有后台明确确认 `not-executed`，并且幂等键语义成立，才允许重发同一逻辑请求。

### 19.6 通用适配器契约建议

通用层未来不再把单一 `onMessage(text)` 当作所有后台消息的完整表达，而是接收有类型的事件：

```ts
interface BackendAdapterCallbacks {
  onEvent(event: BackendEvent): void;
  onConnectionChange(connected: boolean): void;
  onError(error: unknown): void;
}

interface BackendAdapter {
  connect(signal: AbortSignal): void;
  submit(request: BackendRequest): boolean;
}
```

这里的 `boolean` 仍只表示本地传输层是否接受提交；远端接收必须通过 `request.accepted` / `notification.accepted` 事件表达。适配器负责将供应商协议映射为通用事件，核心交付管理器只处理稳定的通用契约。

### 19.7 与现有 Nestor 适配器的兼容策略

当前 Nestor 0.7.0 适配器没有向终端暴露可用于关联请求与回复的 requestId，因此只能标记为：

```ts
type BackendCorrelationCapability =
  | { mode: "request-id"; version: 1 }
  | { mode: "legacy-uncorrelated"; reason: string };
```

第二个联合成员 `"legacy-uncorrelated"` 表示旧协议输出没有可验证的请求关联身份。

旧模式约束：

- 保留现有 Nestor 对话能力和完整文本轮次缓冲。
- 不把 `text.display(final=true)` 升格为带 requestId 的完成事件。
- 不允许通用 FIFO 自动连续派发多条请求。
- 不允许把断线后迟到的 final 自动认领给重连后的新请求。
- 不把本地超时、重连或人工点击当作后台确认。
- 旧模式只可继续使用既有单条交互路径，并明确其关联保证弱于 request-id 模式；若无法排除迟到 final，应保持交付暂停，而不是猜测。

当后台真正支持 v1 后，适配器通过能力协商声明 `request-id`，再启用严格队列。不能仅因为 SDK 升级或类型中出现一个可选字段，就宣称服务器已保证 requestId 回显、幂等和恢复能力。

### 19.8 实施顺序

1. 冻结本节协议字段、终态语义和唤醒通知语义。
2. 在核心层新增纯类型与事件验证器，不接页面、不改现有运行行为。
3. 为 `MessageDeliveryManager` 增加 requestId-aware 模式：只接受匹配 requestId 的完成/失败事件；未知 ID、重复事件和乱序事件均有测试。
4. 增加 legacy capability 标记，确保 Nestor 旧模式不会误启用严格队列。
5. 为未来后台编写协议 conformance tests：重复提交幂等、跨请求事件隔离、迟到事件、乱序/重复片段、断线恢复、后台主动输出、唤醒通知不完成用户请求。
6. 最后再接入页面和真实设备；生产队列策略值仍需单独校准。

本节只冻结设计方向，不代表以上协议类型、Nestor server 能力、状态查询或幂等机制已经实现。


## 20. 请求关联协议核心类型与事件校验器（已实现，未接线）

新增：

- `src/core/BackendProtocol.ts`
- `src/core/BackendProtocol.test.mjs`

### 20.1 已落地的纯核心契约

- `BackendRequest`：区分需要最终回复的 `request.submit` 与不占用回复槽位的 `notification.wake`。
- `BackendEvent`：区分请求接收、流式输出片段、请求完成、明确失败、唤醒通知接收和后台主动输出；可选 `streamCursor` 是有序续传游标，与 `eventId` 去重身份分离。
- `BackendCorrelationCapability`：显式区分 `request-id` 与 `legacy-uncorrelated`。
- `isBackendRequest` / `isBackendEvent`：运行时检查协议版本、必要身份、事件类型、序号与终态边界。
- `isRequestIdCorrelation`：只有声明 v1 且保证幂等的能力才进入 request-id 模式。

### 20.2 当前实现边界

- 只新增平台无关类型和无副作用校验函数。
- 没有修改 `BackendAdapter` 的运行时回调、`ConversationController`、`App.vue` 或 Nestor 适配器。
- 没有接入 `MessageDeliveryManager`，也没有自动派发、自动重试或状态恢复行为。
- 校验器只验证单个事件结构；事件去重、请求归属、序号连续性、终态唯一性和断线恢复仍由后续有状态管理器实现。
- `requestId` 在 v1 中同时作为逻辑请求身份与幂等键；同一逻辑请求重试时必须复用它。
- `assistant.unsolicited` 明确拒绝携带 `requestId`，不能被解释为某条用户请求的回复。

### 20.3 自动化验证范围

测试覆盖请求与唤醒通知区分、事件类型校验、身份缺失、协议版本错误、输出序号边界、无文本完成、明确失败结果、主动输出隔离和能力声明门控。

以上仅是协议核心类型第一步。当前 Nestor 0.7.0 仍属于 `legacy-uncorrelated`，不因新增类型而获得请求关联能力。


## 21. BackendRequestTracker 第一版（有状态关联器，未接线）

### 21.1 新增组件

新增：

- `src/core/BackendRequestTracker.ts`
- `src/core/BackendRequestTracker.test.mjs`

该组件只依赖核心协议类型，负责把单个后台事件安全地归入已登记的逻辑请求。它不负责网络传输、请求发送、自动重试、断线恢复或页面展示。

### 21.2 请求状态

每个已登记请求具有以下状态：

- `submitted`：终端已登记请求，尚未收到后台接收确认。
- `accepted`：后台已确认接收；这不是完成。
- `awaiting-output`：已收到 `request.completed`，但声明的输出序号仍有缺口。
- `completed`：已收到完成边界，且从序号 0 到 `finalSequence` 的所有输出均已到达；`finalSequence=-1` 表示无文本完成。
- `failed`：收到后台明确失败事件，并保留失败 outcome、code、message 与 retryable。

输出片段按 sequence 排序保存。事件可以乱序抵达；完成事件可以先于输出抵达，但在缺片段时只能停留在 `awaiting-output`，绝不提前标记完成。不同事件占用相同 sequence、输出越过 finalSequence、冲突完成边界，以及完成边界声明后又收到失败终态，都会产生协议故障，不覆盖已有数据。

### 21.3 事件隔离

- 所有请求事件必须匹配已登记的 requestId；未知 requestId 返回 `unknown-request`，不会影响任何其他请求。
- 已进入 completed/failed 的请求不再接受状态变更；迟到事件返回 `terminal-request`。
- eventId 在有界历史窗口内全局去重。
- `assistant.unsolicited` 只交给独立主动输出回调，不进入请求状态。
- `notification.accepted` 只确认 notificationId，不完成或改变任何用户请求。
- 快照及其输出列表不可变，避免调用方修改内部状态。

### 21.4 容量和生命周期

构造时必须显式提供正整数 `maxTrackedRequests` 与 `maxSeenEventIds`，以及请求更新、主动输出、通知确认和协议故障回调。

请求记录不会静默淘汰。达到容量时拒绝登记新请求；调用方只能在请求进入 completed/failed 后显式调用 `releaseRequest` 释放记录。requestId 属于一次逻辑请求，调用方不得复用已释放的 ID。事件去重采用有界先进先出窗口；超出窗口的极晚重复事件不再保证由本地去重，但终态请求仍会阻止其改变状态。

### 21.5 自动化验证与边界

测试覆盖请求登记和容量、accepted 非终态、输出乱序组装、完成先到与缺片段等待、无文本完成、eventId 去重、sequence 冲突、未知请求与迟到事件隔离、输出越界、冲突终态、失败 outcome、主动输出/唤醒确认隔离、有界去重、显式释放、不可变快照和 dispose。

本组件目前仍是独立核心能力，尚未接入 `DefaultMessageDeliveryManager`、`ConversationDeliveryCoordinator`、`BackendAdapter`、Nestor 适配器或 `App.vue`。Nestor 0.7.0 仍为 `legacy-uncorrelated`，当前设备运行行为没有变化，不需要更新镜像或进行设备验收。

## 22. CorrelatedMessageDeliveryManager（requestId 严格交付模式，未接线）

### 22.1 与旧交付路径隔离

新增 `src/interaction/CorrelatedMessageDeliveryManager.ts`，作为严格 requestId 模式的独立实现，不替换或改变 `DefaultMessageDeliveryManager`。构造时必须提供 `BackendCorrelationCapability`，并且只有 `mode="request-id"`、协议版本 1、服务端幂等保证为 true，且声明支持 request status query 或 event resume 至少一种恢复能力时才能创建。Nestor 0.7.0 的 `legacy-uncorrelated` 能力会被拒绝。

### 22.2 恢复操作真正经过适配器

严格管理器现在要求注入 `recoverRequest(requestId, afterStreamCursor)`：

- 适配器按已协商能力执行权威 `request.status(requestId)` 查询，或从 `afterStreamCursor` 续传事件。
- 适配器必须把查询/续传结果归一化为协议 v1 的 `BackendEvent[]`；事件的 `eventId` 用于去重，`streamCursor` 用于有序续传，二者不能混用。终端不根据模糊的状态字符串猜测请求结果。
- “处理中”或空事件数组只表示当前仍无法确认，不能推导为未执行。
- 后台只有明确返回匹配 requestId 的完整 `request.completed` 或 `request.failed` 终态，才能解除阻塞；若状态查询确认未执行，适配器必须映射为协议定义的明确失败事件，并保留 `outcome="not-executed"`。
- 恢复事件中的其他 requestId 会被隔离；无效事件被拒绝。支持事件续传的后台必须在事件中提供稳定的有序 `streamCursor`。恢复失败、仍在处理或只收到 accepted/部分输出时，消息继续保持 `uncertain`，FIFO 不会继续派发。
- 超时/提交结果不明时尝试一次恢复；重连后可再次调用恢复。恢复只查询/续传，不会重新提交用户请求。
- 本地 submit 返回 false 且没有观察到该 requestId 的后台事件时，才视为确定未发送；若返回 false 前已观察到匹配事件（包括结构无效事件），结果矛盾，必须进入 uncertain 并继续阻塞，不能当作确定未发送。
- requestId 由随机/全局唯一的注入基值加管理器内单调序号构成；序号避免单个管理器生命周期内重复，也不需要永久保留全部历史 ID。注入基值仍必须保证不同管理器生命周期之间不会碰撞。
- `maxHistoryMessages` 单独限制已完成/失败交付记录的保留数量；清理只作用于最旧终态，不会淘汰 queued、sending、waiting-reply 或 uncertain 消息。

### 22.3 助手回复有正式输出出口

新增可选 `onRequestUpdate` 回调，向会话层提供不可变的完整请求快照，包括按 sequence 排序的全部输出片段及当前状态。上层应按 `requestId` 替换该请求的展示内容，而不是把每次快照重复追加。这样即使输出片段乱序抵达，也能保持最终展示顺序；完成事件仍必须等所有片段齐全后才能将请求置为 completed。

### 22.4 uncertain 状态一致性

- uncertain 请求收到 `request.accepted` 或部分输出时，仍保持 `uncertain`，并继续占据唯一阻塞槽。
- 只有匹配请求的完整终态可以清除 `blockedMessageId`。
- 恢复中再次断线时，恢复结果不会被用于放行队列；重连后可重新查询/续传。
- 连接恢复本身、accepted、部分文本、无关联 final 均不能解除不确定状态。

### 22.5 当前边界

该管理器尚未接入 `ConversationDeliveryCoordinator`、`BackendAdapter`、Nestor 或 `App.vue`。恢复接口是适配器契约，当前没有真实后台实现可供端到端验证；Nestor 0.7.0 仍不支持 requestId。该管理器不实现自动重试、持久化或跨页面/跨重启恢复。生产接线前仍需后台 conformance tests、适配器集成测试、UI uncertain 决议和真实设备验收。

本轮代码只完善严格模式核心接口与自动化测试，不改变当前设备运行行为，不需要更新镜像或设备验收。


## 23. 严格后台适配器边界（接口已定义，尚无生产实现）

只读审查确认，当前旧接口 `BackendAdapter` 只有 `sendText(text)`、`notifyWakeWithoutCommand()` 和完整文本 `onMessage(text)`。Nestor 0.7.0 的 SDK 回调不提供 requestId，因此不能通过包装旧接口来获得严格关联。

新增 `src/core/CorrelatedBackendAdapter.ts`，定义与旧接口并行的严格协议边界：

- `CorrelatedBackendTransport`：向严格交付管理器提供 `capability`、`submit(request)` 和 `recoverRequest(requestId, afterStreamCursor)`。
- `CorrelatedBackendAdapter`：在 transport 之上增加连接生命周期和 typed event 回调。
- `CorrelatedBackendAdapterCallbacks.onEvent` 使用 `unknown`，确保外部适配器事件必须经过严格管理器的协议校验，不能依赖 TypeScript 类型断言作为信任依据。
- `notifyWake(notificationId)` 是独立通知通道，不进入用户请求 FIFO。
- `capability` 必须来自真实后台握手或可信配置；不能仅凭 SDK 类型、客户端配置或“当前只有一个活动请求”宣称 request-id、幂等和恢复能力。

`CorrelatedMessageDeliveryManager` 的选项现在直接继承 `CorrelatedBackendTransport`，避免适配器与管理器维护两套不一致的提交/恢复函数签名。

### 当前状态与限制

- 只定义平台无关接口；没有实现新的 WebSocket 客户端或后台服务。
- 旧 `BackendAdapter`、`ConversationController`、Nestor 适配器和 `App.vue` 均未改变。
- 当前项目仍没有一个可声明并通过协议 v1 conformance tests 的真实后台适配器。
- 下一步应先确定后台协议服务端的归属与部署位置，再实现适配器和服务端 conformance tests；不能先接线再猜测协议行为。


## 24. CorrelatedConversationCoordinator（适配器桥接层，未接生产）

新增 `src/interaction/CorrelatedConversationCoordinator.ts`，将严格后台适配器与 `CorrelatedMessageDeliveryManager` 组合起来，但与旧 `ConversationController` / `ConversationDeliveryCoordinator` 保持隔离。

职责：
- 通过 `CorrelatedBackendAdapter.connect` 订阅协议事件、连接变化和错误。
- 所有后台事件统一交给严格管理器验证；连接恢复时触发 uncertain 请求状态查询/事件续传。
- 手动文本和 finalized 语音 Turn 进入同一 requestId FIFO；incomplete Turn 被拒绝。
- 唤醒通知直接走适配器的独立 `notifyWake(notificationId)`，不占用用户请求 FIFO；其 `notification.accepted` 由 Tracker 独立处理。
- 向上层提供请求快照订阅、显式恢复入口和生命周期 dispose。
- 终态历史保留上限由 `maxHistoryMessages` 显式注入，避免长时间运行时交付元数据无限增长。

自动化测试使用 fake correlated adapter 验证文本/语音 FIFO、通知隔离、断线恢复、legacy capability 拒绝和 adapter error 阻塞。

当前仍无真实协议 v1 后台实现；本协调器没有接入 `App.vue`，也不改变 Nestor 0.7.0 的生产路径。它只是把未来接入点提前做成可测试的独立层，不能作为端到端已完成的证明。


## 25. Backend Protocol v1 一致性规格（规范草案，未有服务端通过）

新增独立规格文档：`docs/backend-protocol-v1-conformance.md`。

该规格把严格 requestId 模式的服务端保证转化为可执行验收清单，覆盖：

- 同 requestId、同 payload 的顺序与并发幂等；同 ID 不同 payload 的冲突拒绝。
- accepted 非终态、delta 请求归属与 sequence 稳定性。
- completed 只能在全部输出持久化且可恢复后发布；failed 区分 not-executed 与 execution-failed。
- 权威 request.status 查询、events.resume 无缺口续传，以及 eventId / streamCursor 分离。
- 服务崩溃、状态副本延迟、事件推送中断、并发多实例提交等故障注入。
- notification.wake、notification.accepted 与 assistant.unsolicited 的独立通道语义。
- CP-001 至 CP-024 测试编号、黑盒 conformance driver 最小接口和通过门槛。

**当前状态：规范草案已提交；尚无真实服务端、适配器或 conformance runner。** 这份规格不改变 Nestor 0.7.0 的 legacy 路径，不接入生产，也不要求更新设备。下一步先确定协议 v1 后台的归属和部署边界，再实现服务端与黑盒测试运行器。


## 26. 识别超时取消与排队时间语义（已实现，待组合验证）

### 26.1 超时从实际处理开始计时

`UserTurnManager` 不再在片段登记时立即启动 ASR 执行超时。`OrderedSpeechSegmentScheduler` 在该片段真正进入有序处理队列并开始执行时，通过 `onSegmentProcessingStarted` 通知 Turn Manager 启动超时计时。因此排在队列中的片段不会因为前一片段占用执行时间而提前被判定为 ASR 超时。

### 26.2 超时取消与队列恢复

- `SpeechTurnPipeline` 将识别超时回调连接到 `OrderedSpeechSegmentScheduler.cancelSegment`。
- Scheduler 对每个正在处理的片段创建独立 `AbortController`，并将 `AbortSignal` 传给完整处理函数。
- `WakeWordSessionCoordinator` 将信号继续传给 `SpeechInteraction.recognize`；`SpeechInteraction` 再传给 ASR Provider。
- 当前 `OpenAICompatibleASRProvider` 已将 signal 传给 `fetch`，因此 Faster-Whisper HTTP 请求可响应取消。
- Scheduler 同时竞速处理 Promise 与取消信号。即使某个 Provider 未及时响应取消，已取消的任务也不会继续占住 Scheduler 的串行队列；迟到结果因 segment 已被移除而忽略。
- 取消不是成功识别，也不会自动发送文本；Turn Manager 保留 `asr.recognition-timeout` 失败并输出 incomplete Turn。

### 26.3 采集会话资源回收

- Scheduler 与 Turn Manager 在采集会话关闭时清理该会话的序号/活动状态。
- 仍在处理的已登记片段可以在旧会话关闭后正常完成；会话关闭只禁止新片段登记，不会强行丢弃旧任务。
- 已关闭会话 ID 仅保留有界 tombstone，用于拒绝短期迟到登记；Turn 完成后释放会话状态。
- Controller 在自主监听停止和销毁时关闭当前采集会话。

### 26.4 当前边界

`App.vue` 已注入初始 `browserSpeechTurnPolicy`：`settlingMs=500`、`recognitionTimeoutMs=30000`、`maxPendingSegments=8`。这三个值基于当前 VAD 的 2200ms 确认人声静默端点做初始配置，仍需真实设备校准，不能视为最终参数。新流水线已进入浏览器生产组合根；是否在不同设备/浏览器上稳定，仍须由真实设备验收确认。


## 27. 全局事件流恢复与跨 requestId 隔离（已实现，未接真实适配器）

协议 v1 的 `events.resume(afterStreamCursor)` 是全局有序事件流，恢复结果可以包含多个 requestId。它不能被误当作只含当前活动请求的数组。

- `CorrelatedBackendAdapter.recoverRequest` 的恢复结果允许包含多个 requestId；适配器必须保留全局事件顺序、原始 eventId、requestId 和 streamCursor，不得重新编号或重写身份。
- `BackendRequestTracker` 对未登记 requestId 的有效事件仍进行 eventId 去重和全局 streamCursor 记录，但不创建请求、不改变其他请求状态。
- `CorrelatedMessageDeliveryManager` 将恢复流中的所有有效事件交给 Tracker；其他 requestId 只用于推进全局恢复位置，不会完成当前活动消息。
- `assistant.unsolicited` 与 `notification.accepted` 仍按各自独立语义处理，不进入用户请求终态。
- `streamCursor` 只有在适配器按全局有序流交付连续事件时才可作为安全恢复水位。适配器不得先投递后续游标，再遗漏前序事件。

该改动解决协议文档允许多 requestId 恢复、但终端恢复管理器此前拒绝其他 requestId 的边界不一致。当前仍没有真实协议 v1 服务端/适配器；该行为由单元测试验证，不代表已通过真实后台 conformance tests。


## 28. 生产组合根接线：语音轮次与 legacy FIFO

`App.vue` 当前已将 `SpeechTurnPipeline` 与 `ConversationDeliveryCoordinator` 接入默认浏览器路径：

- 浏览器音频依赖显式注入 `browserSpeechTurnPolicy`，不再默认走逐 VAD 片段的旧兼容发送路径。
- 一个完整 finalized speech turn 带着稳定 `turnId` 进入 `enqueueUserSpeech`；未完成 Turn 不进入消息队列。
- 手动输入与自主语音进入同一个 FIFO。正在等待当前回复时，新指令只排队，不再覆盖 `inputText` 或与当前消息并发发送。
- FIFO 保持 single-flight：前一条收到完整助手回复后，才提交下一条。
- 适配器明确返回未接受时，消息标记 `failed` 并阻塞 FIFO；用户可以明确选择重试或跳过，不自动越过。
- 断线、发送异常或回复超时导致结果不确定时，进入 `uncertain` 并阻塞 FIFO；不自动重发。只有用户明确确认已完成或确认未执行后才继续。
- Nestor 0.7.0 不支持 notificationId/requestId 关联，因此 legacy 模式不发送独立唤醒确认，避免唤醒回复被误认为用户请求回复。UI 明示 legacy 关联限制。

### 28.1 仍未解决的 legacy 限制

单飞 FIFO 可以避免多条用户请求并发交叉，但 Nestor 0.7.0 的纯文本助手回调仍没有 requestId。若后台在用户请求等待期间发出真正的 unsolicited 文本，终端无法从协议上证明它不是当前请求的回复。UI 已明确提示此限制；只有真实协议 v1 后台提供 requestId、幂等提交与事件恢复后，才能获得严格请求级关联。

当前自动化验证覆盖模块组合与队列状态，不替代真实设备验收。该接线仍在 Draft PR 中，未合并 main；设备验收通过前不创建 Release/Tag。


## 29. 队列背压拒绝必须使用户轮次不完整

当 `OrderedSpeechSegmentScheduler` 达到 `maxPendingSegments` 时，不能只抛错后继续发送之前成功识别的部分文本。Scheduler 会通过 `onSegmentRejected` 将被拒绝片段登记为显式失败；`UserTurnManager.recordRejectedSegment` 将其加入所属 Turn 并封闭该 Turn。该 Turn 等待已登记片段终态后只能输出 `incomplete`，不会调用 `onRecognizedText`，因此不会把残缺指令自动交给后台。

该规则同时适用于当前初始容量 8 的生产候选配置。队列满时优先保证不执行残缺指令，而不是尽可能发送部分内容。


## 30. Core browser Outbox 与显式交付处置（2026-12-20）

Core 模式现在使用设备隔离的浏览器本地 write-ahead Outbox：

- Outbox 使用同步 `localStorage` 写入，按已配对设备 ID 分区。同步写入保证每条消息先持久化为 `queued`，再持久化为 `sending`，之后才允许调用 Core HTTP 传输。
- requestId 在入队时生成并持久化；同一逻辑请求从始至终使用同一个 requestId。刷新后不会生成替代 ID，也不会盲目重发。
- 页面重载时，`sending/waiting-reply` 记录一律恢复为 `uncertain`，先查询 Core 原 requestId。Core 404/unknown 不代表未发送，不会自动重试。
- `queued` 记录可在连接恢复后按原 requestId 发送；已被 Core 接收的记录由 Core pending/status API 恢复。历史快照与实时回复仍按 turnId/messageId 去重。
- Outbox 只保存用户文本、requestId、会话/Turn 身份和有限状态元数据；不保存设备令牌、Cookie、音频或模型凭据。每设备最多保留 32 条未完成记录和 100 条终态历史，序列化数据上限 2 MB。
- 本地存储不可用、格式损坏、容量不足或写入失败时 fail-closed：暂停新 Core 消息发送，不覆盖损坏日志，也不把不确定请求伪装成未发送。
- 终态记录保留在有界历史中；用户显式跳过明确失败请求后，该选择也持久化，刷新不会再次阻塞。

### 30.1 放弃等待，不取消执行

Core 模式的不确定请求提供“放弃等待这条请求，继续后续消息”操作。必须由用户明确确认。Satellite 调用 Core 的 `POST /core/v1/requests/{requestId}/disposition`，Core 通过 migration v19 将处置作为独立审计记录保存。

该操作只解除本终端交付 FIFO 的阻塞，并让 Core 后续同会话 Turn 不再被该条已处置的 indeterminate Turn 阻塞。原 Turn 和模型 invocation 仍保持 `indeterminate`；后台任务不会因此取消，系统也不会声称请求未执行或已完成。刷新后若 Outbox 仍有旧记录，状态查询会读取 Core 保存的 disposition 并恢复本地终态 `abandoned`。

### 30.2 明确边界

- 这是浏览器终端的本地持久化实现，不等于 ESP32 NVS 实现；未来设备必须实现相同协议语义。
- 多会话恢复仍使用一个有界全局 FIFO，尚未实现每会话并行。
- 本地 Outbox 是同源浏览器存储，不是加密保险箱；不要在其中放密码、令牌或音频。
- 自动化测试不能替代真实浏览器刷新、断网、Core 重启和多会话设备验收。
