# 本地语音活动检测、连续监听与唤醒门控

本文以稳定备份 `8342725a3157cca3004fbd6b9f170fbd8e9bfbb8` 为行为回归基线，并记录 KWS/VAD Provider 边界重构。这里的 VAD 包含两个不同职责：RMS 负责候选片段边界，Sherpa Silero 负责本地语音活动确认；唤醒词由独立的 Sherpaw KWS 完成。

## 1. 模块职责

| 模块 | 职责 | 不负责什么 |
|---|---|---|
| `BrowserMicrophoneSession` | 通过引用计数共享唯一 MediaStream | 不识别语音或关键词 |
| `AudioFrameSource` | 定义平台无关 PCM 帧、采样率、单调时间戳和生命周期契约 | 不暴露浏览器 API 或申请设备权限 |
| `BrowserAudioFrameSource` | 将终端提供的 MediaStream 转为连续单声道 Float32 PCM 帧 | 不申请或停止麦克风音轨，不执行 VAD |
| `VoiceActivityMonitor` | 消费注入的 PCM 帧并运行 RMS 端点检测 | 不创建 AudioContext，不接触 MediaStream |

| `VoiceActivityDetector` | 根据 RMS、噪声底和端点规则划分候选片段 | 不判断片段是否一定是人声 |
| `LocalSpeechPresenceGate` | 将抽象 `SpeechPresenceDetector` 组织为片段级人声确认 | 不绑定具体模型，不识别说话者，不负责 KWS |
| `ContinuousListeningService` | 协调 PCM、候选片段、缓存、播报观察和插话捕获 | 不直接调用 ASR 或 Nestor |
| `WakeWordService` | 当前 `WakeWordProvider` 的 Sherpaw 实现，本地识别“桂芬儿” | 不上传麦克风音频 |
| `WakeWordCommandGate` | 管理唤醒后的 30 秒连续交流授权 | 不判断用户身份或高风险操作权限 |
| `PlaybackSpeechBuffer` | 播报期间有界缓存候选插话 PCM | 不自行决定授权或调用 ASR |
| `BrowserPlaybackInterruptionCoordinator` | 浏览器端管理播报插话状态、TTS 中断触发和捕获音频交接 | 不判断唤醒授权，不决定是否上传 ASR |
| `BrowserAudioDiagnostics` | 本地输入电平、浏览器音轨设置读取和 AEC 对照 | 不保存或上传 PCM，不把 dBFS 当作 ERLE |
| `AudioDetectionProviders` | 定义 KWS、语音活动检测器和人声门控契约 | 不包含 Sherpaw/Sherpa SDK 类型 |
| `StreamingPcmResampler` | 提供跨 KWS/VAD 共用的流式 PCM 重采样 | 不属于某个识别引擎 |
| `terminal/browser/providers/` | 装配当前浏览器默认 Sherpaw/Sherpa 实现 | 具体引擎依赖限制在 Provider 工厂与实现内 |

## 2. 核心原则：KWS 与人声 VAD 并行

```text
共享麦克风 PCM
      |
      +--------------------------+
      |                          |
      v                          v
Sherpaw KWS                 RMS VAD
识别“桂芬儿”                候选片段边界
      |                          |
      |                          v
      |                    Sherpa Silero
      |                    本地人声活动确认
      |                          |
      +------------+-------------+
                   |
                   v
          唤醒会话与片段协调
                   |
          +--------+--------+
          |                 |
        未授权             已授权
          |                 |
       留在本地       唤醒词裁剪 / ASR
```

不能把 Sherpa Silero 放在 KWS 前面。轻声唤醒词可能被 Silero 漏检，但 Sherpaw KWS 仍可能识别。因此 KWS 必须独立接收共享麦克风 PCM。

## 3. 共享麦克风与音频帧

`BrowserMicrophoneSession` 使用 acquire/release 引用计数：

- 第一个消费者申请时调用 `getUserMedia`。
- 后续消费者复用同一条活动音轨。
- 每个消费者释放自己的 lease。
- 最后一个消费者释放时停止物理音轨。
- 终端销毁可以强制释放。
- 默认请求 AEC、降噪和自动增益；浏览器报告开启不等于声学效果验收通过。

浏览器采集由 `BrowserAudioFrameSource` 负责：优先使用 AudioWorklet，不支持时回退到 AnalyserNode。它接收终端提供的 MediaStream，不自行申请或停止麦克风轨道，并输出带采样率与单调时间戳的 PCM 帧。`VoiceActivityMonitor` 只依赖 `AudioFrameSource`，不接触浏览器对象；它将每帧交给 `VoiceActivityDetector`，再把同一帧送入连续监听回调供 KWS 与 Sherpa Gate 使用。

## 4. RMS 候选片段检测

当前默认参数：

| 参数 | 默认值 | 作用 |
|---|---:|---|
| 环境噪声校准 | 700ms | 估计环境底噪 |
| 开始阈值下限 | RMS 0.012 | 避免极低幅度噪声触发 |
| 噪声倍数 | 2.8 | 开始阈值相对噪声底倍数 |
| 结束阈值比例 | 0.65 | 开始/结束双阈值 |
| 普通端点静音 | 650ms | 候选片段结束窗口 |
| 最短有效语音 | 250ms | 过滤过短片段 |
| 开始确认帧数 | 2 | 避免单帧尖峰 |
| 噪声底平滑系数 | 0.04 | 更新噪声估计 |

RMS 只描述声音幅度。敲击、碰撞也可能形成候选片段，因此必须结合 Sherpa 与唤醒授权。

普通候选片段保留最多 4 帧预缓存，尽量保护首字；单段超过 20 秒会丢弃，避免无限占用内存。

## 5. Sherpa Silero 本地人声门控

`LocalSpeechPresenceGate` 将 PCM 重采样到 16 kHz，再交给注入的 `SpeechPresenceDetector`。当前浏览器默认 Provider 是 `SherpaSpeechPresenceDetector`，参数：

- threshold：0.5
- minSpeechDuration：0.15 秒
- minSilenceDuration：0.3 秒

新候选片段开始时重置检测器与重采样器，避免前一段结果泄漏。检测结果只代表模型认为存在语音活动，不是声纹或说话者识别。

## 6. 唤醒授权与唤醒词裁剪

候选片段结束时先等待 KWS 异步队列处理完成，再检查唤醒会话：

1. 无有效会话且本段无唤醒词：音频留在本地，不上传 ASR。
2. 已有有效会话且本段无唤醒词：必须通过 Sherpa 人声门控才进入 ASR。
3. 本段有唤醒词：KWS 结果作为唤醒证据；同段指令按 token 时间戳在本地裁剪唤醒词。
4. 只有唤醒词没有指令：不上传 ASR，等待用户继续说话或按既有协议通知中枢。

`WakeWordCommandGate` 的 30 秒窗口由有效人声刷新。助手处理、等待回复和 TTS 播报不消耗用户空闲时间；助手活动只延长已有会话，不创建新会话。噪声不续期。

## 7. 有效会话内自然端点

有效唤醒会话期间启用 Sherpa 证据端点：

- Sherpa 曾确认当前片段有人声后，连续 2200ms 没有新的人声活动才结束。
- Sherpa 从未确认人声的候选噪声使用 650ms 短端点。
- RMS 高电平、键盘/敲击本身不能重置已确认人声的静音计时。
- 只有 Sherpa 再次确认语音活动才清除端点静音计时。
- 等待期间持续保留同一段 PCM，结束后只提交一次。
- 单段仍有 20 秒上限。

Sherpa 自身如果把噪声误判为人声，仍可能延长端点；不能承诺所有噪声绝不误判。

## 8. TTS 播报期间的本地观察、插话捕获与打断

当前代码已包含三个阶段，不再是“播报期间只观察、不缓存、不打断”的旧策略。

### 8.1 本地观察

TTS 实际播放期间，`ContinuousListeningService.suspend()` 进入观察模式：

- 不停止麦克风音轨、Monitor 或 KWS。
- 每帧继续执行 KWS、RMS 和 Sherpa Silero。
- 仅输出本地候选片段数、Sherpa 确认数和最近检测结果。
- 播报声音可能被 VAD 视为语音活动；Sherpa 不识别说话者。

### 8.2 插话候选、ASR 判定与 TTS 音量控制

当前开发分支已开始 9.1「播报期间的有效插话判定与无意识发声抑制」实现。旧行为是 Sherpa 确认人声且达到 350ms 后立即停止 TTS；新行为改为先降低音量、保留候选音频，再由现有唤醒授权与 ASR 流程决定是否真正打断。

- `PlaybackSpeechBuffer` 最多保留 4 帧滚动预缓存；RMS 候选开始后缓存完整片段，单段上限 20 秒。
- Sherpa 确认且活动候选达到 350ms 后，进入候选阶段并通过 `SpeechOutput.duckPlayback()` 将当前播放音量平滑降低至约 22%；这一步不停止音频源、不清空 TTS 队列。
- 候选结束后，音频继续经过 `WakeWordSessionCoordinator` 的唤醒授权、唤醒词裁剪与 ASR；未授权片段仍只留在本地，不上传 ASR。
- ASR 轮次完成后，`PlaybackInterruptionDecision` 只忽略完全匹配的少量独立语气词（例如「嗯」「啊」「哦」「咳」）。「停」「等一下」「继续」等短指令不因长度而被过滤；「嗯，我知道了」也作为有效表达。
- 判定为无效语气词、空结果或识别失败时，调用 `restorePlayback()` 平滑恢复原音量，继续当前 TTS；不把语气词交给消息 FIFO。
- 判定为有效文本时，才停止当前 TTS 并将识别文本交给既有 FIFO。
- ASR 等待期间继续保持播报观察模式；同一轮决策未完成前不再启动第二个候选，避免重复采集。
- 本地 KWS 仍独立接收每一帧 PCM；确认唤醒词时保留即时打断优先级，不等待普通候选的 ASR 判定。
- 停止监听、麦克风故障或终端销毁时，清理候选状态并恢复仍活动的音频源；迟到的旧识别结果不得影响新播报。

`SpeechOutput.interrupt()` 仍是破坏性中断，只用于确认有效插话或 KWS 唤醒；它不会被用来模拟暂停/恢复。暂时降低音量使用独立 GainNode，音频源在候选判定期间持续存在。

**当前边界：** 以上为代码与自动化实现状态，不代表真实设备验收已经通过。需要重点验证咳嗽、单独「嗯/啊」、短命令「停」、明确唤醒词、自然语言插话、ASR 超时/失败、播报自然结束、麦克风拔出和不同扬声器回声环境。
### 8.3 当前设备真实验收（2026-12-12）

用户完成当前设备测试：

- 静默播报期间不误打断。
- 普通插话能够停止播报并识别、回应。
- “桂芬儿 + 指令”能够打断旧播报并处理新指令。
- 旧 TTS 队列清空；要求“继续刚才的”时，中枢依据对话上下文重新生成承接内容。
- 第一阶段静默、普通说话、键盘/敲击和连续三句话检测结果符合预期。

该结果仅代表当前用户测试设备和环境，不代表不同浏览器、蓝牙链路和房间声学环境全面兼容。语义续答是重新生成，不是 TTS 音频断点续播。

## 9. ASR 串行处理

当前兼容生产路径中的 `SpeechInteraction` 使用 `SerialTaskQueue` 串行调用 ASR。连续监听采集不等待上一段 ASR 完成，因此多个有效片段可能在短时间内到达：

- 按片段到达顺序串行调用 ASR。
- 不并发调用同一个 Provider。
- 前一任务失败不阻塞后续任务。
- 等待队列中的任务也保持 busy 状态，避免会话空闲计时误关闭。
- 未通过唤醒授权的片段不会进入队列。

以上描述的是未启用新语音轮次策略时的兼容路径。`App.vue` 已通过 `browserSpeechTurnPolicy` 在默认浏览器组合根启用新策略：settling 500ms、识别执行超时 30s、最大待处理片段 8。该策略是根据当前 2200ms 确认人声端点设定的初始候选值，仍需真实设备校准。新旧路径不可混为一谈；新链路的生产设备验收尚未完成。

## 10. AEC 诊断与验收边界

网页读取浏览器实际音轨设置，并支持重新申请麦克风音轨进行 AEC 开/关对照。用户的阶段性观察：

- 手机：AEC 开启约 -96 至 -100 dBFS，关闭约 -18 至 -20 dBFS。
- 笔记本：开启约 -80 dBFS，关闭约 -25 dBFS。
- 台式机蓝牙外置音响：数据波动较大。
- 用户主观反馈手机/笔记本开启 AEC 后，播报期间唤醒词更容易识别。

这些是处理后输入 RMS dBFS，不是 ERLE 或 AEC 消除量；AGC、系统音频路由、音量、距离和房间环境都会影响读数。当前只记录为阶段性正向观察，完整 AEC 未验收。不急于自研复杂 AEC。

## 11. 浏览器控制层职责边界

`ContinuousListeningService` 通过注入的帧源工厂接收 PCM 帧，负责候选片段、RMS/Sherpa 检测协调和有界插话 PCM 缓存；它通过回调报告播报期间人声观察、打断开始和捕获完成。浏览器终端侧的 `BrowserPlaybackInterruptionCoordinator` 接收这些事件并更新 UI 状态、触发 TTS 中断和保留录音元数据，但不决定 ASR 授权。

`BrowserAudioDiagnostics` 接收同一条麦克风 PCM 帧进行本地 dBFS 统计，并读取浏览器 `getSettings()` 返回的音轨处理参数。AEC 切换仍由 `ContinuousListeningService.reconfigureAudioProcessing()` 执行，以确保共享麦克风租约、Monitor 重建和 KWS flush 的既有顺序。

## 12. 隐私与资源生命周期

- 自主监听必须由用户主动开启，并可随时关闭。
- 未唤醒环境音只在本地处理，不上传 ASR。
- KWS、RMS、Sherpa 和播报期间观察均在浏览器本地运行。
- 播报插话缓存有界且仅在内存中存在；未通过授权不上传。
- 停止监听应释放服务持有的麦克风 lease、Monitor 和检测器资源。
- 浏览器终端工厂统一创建并拥有唯一 `BrowserMicrophoneSession`；手动录音与连续监听必须显式使用同一会话，服务不再各自隐式创建麦克风会话。
- 页面卸载时先停止连续监听并释放其 lease，再释放手动录音/语音输出，最后由终端工厂 dispose 共享会话。
- `getUserMedia()` 尚未完成时页面销毁的 generation 保护和两项自动化竞态测试已实现；权限撤销、音轨意外 ended 和真实浏览器生命周期仍需回归。

## 13. 当前验证与未完成事项

| 项目 | 代码 | 自动化 | 当前设备 |
|---|---|---|---|
| KWS / RMS / Sherpa 门控 | 已实现 | 已通过 | 已通过 |
| 唤醒词裁剪与会话授权 | 已实现 | 已通过 | 已通过 |
| 播报期间本地观察 | 已实现 | 已通过 | 已通过 |
| 插话缓存、TTS 打断和旧队列清理 | 已实现 | 已通过 | 已通过 |
| 2200ms / 650ms 证据端点 | 已实现 | 已通过 | 用户确认 1–4 项通过 |
| ASR 串行队列 | 已实现 | 已通过 | 已通过 |
| AEC 对照 | 已实现 | 已通过相关检查 | 阶段性正向观察 |
| 跨设备完整双工 | 部分能力 | 不代表整体完成 | 未全面验收 |
| KWS / VAD Provider 契约与注入 | 第一阶段已实现 | 主测试 92/92、VAD 72/72、TS/生产构建、Docker 推送通过 | 重构后待真实设备回归 |
| 第二套 KWS / VAD 引擎与运行时切换 | 未完成 | — | — |
| 麦克风异步申请/销毁竞争 | generation 保护已实现 | 新增 2 项竞态测试 | 自动化通过，真实设备生命周期仍需回归 |
| 共享麦克风会话所有权 | 终端工厂统一创建并拥有 | 主测试 92/92、VAD 72/72、TS/生产构建、Docker 推送和 PR 检查通过 | 重构后待真实设备回归 |
| 平台无关 PCM 帧源契约与浏览器采集/VAD 解耦 | 第一阶段已实现 | 主测试 95/95、VAD 75/75、TS/生产构建、Docker 推送及 PR 检查通过 | 浏览器真实采集回归待进行 |
| 浏览器采集与 VAD 消费拆分 | 已实现 | 新增 VoiceActivityMonitor 单元测试 | 重构后待真实设备回归 |
| ASR 队列背压 | 未实现 | — | — |

稳定备份提交 `8342725` 的 CI：主测试 71/71、VAD 测试 69/69，TypeScript/生产构建成功。后续架构拆分提交 `8b11cac` 的 CI：主测试 80/80、VAD 测试 69/69，TypeScript/生产构建成功。新增浏览器音频诊断和播报插话协调模块及麦克风异步生命周期保护的提交 `12f13df`：主测试 91/91、VAD 测试 69/69、TypeScript/生产构建和 Docker 构建/推送全部成功。KWS/VAD Provider 第一阶段提交 `92dae758` 与浏览器共享麦克风所有权提交 `ce7064be` 均通过主测试 92/92、VAD 72/72、TypeScript/生产构建、Docker 构建/推送和 PR 事件 Web/VAD 检查。最新 PCM 帧源解耦提交 `d9152c7` 通过主测试 95/95、VAD 75/75、TypeScript/生产构建、Docker 构建/推送和 PR 事件 Web/VAD 检查。CI 通过不等于进入 main，也不替代真实设备验收；本轮重构后的真实设备回归仍待进行。

## 14. 后续架构治理

1. 先将本文件、根 README 和架构文档的进度统一封存。
2. 语音会话交接已迁入 `WakeWordSessionCoordinator`；浏览器音频服务装配已迁入 `BrowserSatelliteAudioController`，两者都不依赖 Vue 页面。
3. 后台连接/消息控制、KWS/VAD Provider 契约与工厂注入已完成第一阶段。
4. 浏览器终端工厂统一拥有共享麦克风会话，连续监听与手动录音共享同一资源，终端销毁按序释放。
5. `AudioFrameSource` 与浏览器 PCM 帧采集/VAD 消费拆分已完成第一阶段；下一步补齐完整设备输入能力（权限、设备选择、意外 ended 恢复）。
6. 增加 ASR 队列背压和资源压力测试。
6. 保持现有本地隐私门控、唤醒体验和已验收插话行为不回退。

重构不是简单搬文件；必须减少耦合、明确依赖方向，并可通过自动化测试验证。


## AudioInputCapability 迁移记录

连续监听已通过核心层 `AudioInputCapability` 获取 `AudioInputLease`，并把租约提供的 `AudioFrameSource` 交给 `VoiceActivityMonitor`。本目录的连续监听与VAD处理不再导入浏览器麦克风会话、不接触 `MediaStream`，也不创建浏览器音频帧源。

停止监听和AEC重新配置时，先停止 `VoiceActivityMonitor`，再释放输入租约。KWS帧回调仍在VAD处理前接收原始PCM帧；Sherpa人声门控、唤醒授权、播报插话缓存和ASR端点行为保持原有流程。

浏览器输入能力由终端组合根提供。权限查询、设备枚举/选择、意外断开恢复和其他平台适配尚未实现。

## 输入设备异常处理

连续监听订阅 `AudioInputCapability` 的生命周期状态。输入音轨意外结束或权限不可用时，服务停止 VAD 帧消费、释放当前输入租约、清空本地候选缓存并进入 stopped；不会把设备异常当成静音，也不会继续向 ASR 提交数据。恢复设备或权限后，由用户主动重新开启监听，避免自动重试导致重复权限提示。

## 设备变化与恢复

系统音频设备列表变化只作为通知，不会自动切换输入。音轨意外结束后，旧帧源租约先全部停止并释放；用户再次开启监听时才重新申请麦克风。连续监听不会在旧租约尚未释放时启动新帧源，避免引用计数交叉释放。

手动录音也订阅共享麦克风会话的生命周期通知。输入音轨意外结束时，手动录音停止并丢弃不完整音频，不向 ASR 提交；释放其自身持有的流租约。