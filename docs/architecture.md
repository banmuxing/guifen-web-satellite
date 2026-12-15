# 桂芬儿 Web Satellite 架构说明
本文记录当前功能分支的真实架构状态。阶段 7.1–7.6 架构治理已完成；阶段 8.1–8.5 已完成，其中 8.5 统一真实设备回归与封存已由用户确认全部通过，长语音 ASR 上传失败已修复并验收。当前开发分支为 `feature/v0.8.2-tts-interruption-race`；PR #9 保持 Draft/open、未合并，base 为 `ci-base/request-correlation-2026-12-13`；main 未修改。当前工作聚焦终端内部可靠性：ASR 超时取消、排队与执行超时分离、会话资源回收和语音轮次组合验证。严格 requestId 核心尚无真实协议 v1 后台；Nestor 0.7.0 仍为 legacy-uncorrelated。

**当前阶段结论：** 阶段 6.1–6.5 与 7.1–7.6 已完成；阶段 8.1–8.5 已完成代码、自动化与约定范围内的真实设备验收。8.5 不再作为待办。连续交流偶发未回应问题的根因仍需通过新的语音轮次与消息交付链路验证，不能直接归因 ASR 服务端拥堵。设备验收结论只适用于用户实际测试的设备和浏览器，不代表跨设备全面兼容。

**文档状态规则：** 本文后续按章节保留实现细节和历史验证记录；若旧记录中的“进行中 / 待验收 / 未迁移”与本文当前状态摘要冲突，以当前摘要和各阶段最终封存结论为准。代码完成、自动化通过、当前设备验收、Release 发布和 PR 合并是不同状态，不得互相替代。Release 是否已发布，以 GitHub Releases 页面实际 Tag 与目标提交为准。

## 1. 设计目标与不可破坏的边界

桂芬儿不是某个网页、模型或 Nestor Agent 的别名。Web Satellite 是她当前的一个交互终端；终端负责采集、播放、设备交互和本地感知，独立核心中枢负责身份、记忆、理解、推理、规划、权限与决策。

- **终端与中枢分离：** 更换中枢不应要求重写音频和设备能力。
- **本地优先感知：** 唤醒词与未唤醒阶段的声音筛选在本地完成；未唤醒环境音不上传 ASR。
- **能力可替换：** KWS、VAD、ASR、TTS、平台硬件和后台中枢必须逐步形成独立契约。
- **权限可见、可控：** 自主监听由用户主动开启，状态清晰可见，用户可以停止监听。
- **先可靠，再强大：** 代码、自动化检查、真实设备验收、合并 main 和 Release 分开记录。
- **避免伪解耦：** 把代码移动到另一个文件但保留循环依赖、全局状态或对 Vue 的直接依赖，不算完成架构解耦。

当前 Nestor 是后台适配器实现，不是不可替换的核心。当前分支仍未合并 main。

## 2. 目标分层

```text
交互终端（Web / Windows / Android / ESP32）
                       ⇅
平台能力适配（麦克风 / 扬声器 / 摄像头 / 传感器）
                       ⇅
感知与表达能力（KWS / VAD / ASR / TTS / 视觉）
                       ⇅
终端控制层（设备生命周期 / 会话 / 语音交互协调）
                       ⇅
BackendAdapter（稳定的中枢通信契约）
                       ⇅
桂芬儿独立核心（身份 / 记忆 / 理解 / 推理 / 规划 / 权限）
                       ⇅
任务执行层（MCP / 工具 / 自动化 / 结果验证）
```

这里的“终端控制层”属于卫星侧的应用协调，不是桂芬儿智能中枢。它负责协调终端能力和事件，不负责替中枢做长期记忆、人格、推理或规划决策。

## 3. 当前代码目录与真实职责

| 路径 | 当前职责 | 现状与边界 |
|---|---|---|
| `src/core/AudioDetectionProviders.ts` | KWS、语音活动检测器和人声门控契约 | 不包含具体引擎或平台 SDK |
| `src/core/AudioFrameSource.ts` | 平台无关的单声道 Float32 PCM 帧流契约 | 只描述帧数据、采样率、单调时间戳和生命周期，不暴露 MediaStream/AudioContext |
| `src/core/AudioPayload.ts` | 跨终端音频载荷契约 | 使用 `ArrayBuffer`、MIME 类型及可选时长/采样率/声道元数据；不暴露 Blob/File/FormData |
| `src/core/BackendAdapter.ts` | 后台中枢通信契约 | 已隔离 Nestor SDK 与 Nestor 专属诊断回调；只描述事件驱动连接、文本发送接受和唤醒事件 |
| `src/adapters/nestor/` | Nestor SDK 适配与工厂 | 当前唯一后台适配实现；SDK 依赖留在该目录 |
| `src/core/TerminalCapabilities.ts` | 平台无关的基础终端能力契约 | 录音采集、停止与回放统一使用 `AudioPayload`；浏览器专属共享麦克风会话由 `BrowserTerminalCapabilities` 扩展提供 |
| `src/terminal/browser/` | 浏览器平台能力 | `BrowserAudioFrameSource` 将共享 MediaStream 转为 PCM 帧；终端工厂拥有共享麦克风会话；`BrowserSatelliteAudioController` 组合运行时；不负责后台中枢实现 |
| `src/services/audio/` | 平台无关音频诊断与流式 PCM 重采样工具 | 不拥有浏览器麦克风会话或页面运行时资源；共享麦克风会话与浏览器音频诊断位于 `src/terminal/browser/` |
| `src/terminal/browser/providers/` | 浏览器默认 KWS/VAD Provider 工厂 | 当前选择 Sherpaw KWS + Sherpa Silero；可由控制器注入替代工厂 |
| `src/terminal/browser/providers/` | 浏览器默认 KWS/VAD Provider 工厂与 Sherpaw 实现 | `WakeWordService` 实现 `WakeWordProvider`；具体浏览器 Worker、IndexedDB 模型缓存和 Sherpaw 引擎归属浏览器终端 |
| `src/services/vad/` | PCM 帧消费、RMS 候选分段、语音活动检测、人声门控和插话缓存 | `VoiceActivityMonitor` 只消费 `AudioFrameSource`；`ContinuousListeningService` 接收帧源工厂与抽象 Gate，不创建 AudioContext |
| `src/services/asr/` | ASR Provider / Manager | Provider 契约使用 `AudioPayload`；具体 multipart HTTP Provider 仅在传输边界转换为 Blob；默认选择仍由工厂固定 |
| `src/services/tts/` | TTS Provider / Manager、播放队列 | 已有 Provider 契约，但默认选择由工厂固定 |
| `src/interaction/` | ASR 识别状态、串行任务队列、`WakeWordSessionCoordinator`、`ConversationController` | 唤醒授权、语音交接、会话计时和后台连接生命周期已从 Vue 页面抽离 |
| `src/App.vue` | 页面与用户交互 | 主要负责 UI 状态绑定、聊天展示和命令转发；不再装配音频服务或直接依赖 Nestor SDK |

## 4. 当前语音数据链路

### 4.1 共享音频采集

`createBrowserTerminalCapabilities` 是浏览器音频资源的所有权入口，创建唯一 `BrowserMicrophoneSession` 并将它提供给手动录音与连续监听。两者都必须显式注入该会话，禁止服务在缺少依赖时静默创建自己的麦克风会话。`BrowserMicrophoneSession` 使用 acquire/release 引用计数共享 MediaStream：

- 第一个消费者申请时调用 `getUserMedia`。
- 后续消费者复用活动音轨。
- 每个消费者释放自己的 lease。
- 最后一个消费者释放时停止物理音轨。
- 连续监听先停止 Monitor 并释放自己的 lease；随后终端释放语音输出与手动录音；最后终端工厂强制 dispose 共享会话，取消未完成的 getUserMedia 请求并停止残留音轨。

默认请求 echoCancellation、noiseSuppression 和 autoGainControl。浏览器报告这些设置已开启，只能说明音轨设置状态，不代表声学效果已经通过验证。

### 4.2 KWS 与 VAD 并行

```text
共享麦克风 MediaStream
          |
          v
BrowserAudioFrameSource
共享 MediaStream → PCM 帧
          |
          v
平台无关 AudioFrameSource
          |
          +---------------------------+
          |                           |
          v                           v
本地 Sherpaw KWS                 RMS VAD
识别“桂芬儿”                     候选边界
          |                           |
          |                           v
          |                      Sherpa Silero
          |                      人声活动确认
          |                           |
          +-------------+-------------+
                        |
                        v
             唤醒会话授权与片段协调
                        |
             +----------+----------+
             |                     |
           未授权                 已授权
             |                     |
        留在本地          唤醒词裁剪 / ASR 队列
                                   |
                                   v
                                中枢 / TTS
```

不能把 Sherpa Silero 放在 KWS 前面。轻声唤醒词可能被 Silero 漏检，但仍能被 KWS 识别。KWS 始终独立接收 PCM；RMS 负责候选边界；Silero 负责普通语音活动确认。

### 4.3 唤醒授权与片段处理

候选片段结束时，连续监听回调等待 `WakeWordService.flush()`，确保 KWS 已处理对应音频，再判断：

1. 没有有效唤醒会话，且本段没有唤醒词：音频留在本地，不上传 ASR。
2. 已有有效唤醒会话，且本段没有唤醒词：必须通过 Sherpa 人声门控才允许进入 ASR。
3. 本段含唤醒词：KWS 结果作为唤醒证据；同段指令通过 token 时间戳在本地裁剪唤醒词后进入 ASR。
4. 只有唤醒词没有指令：不把唤醒词上传 ASR；延迟向中枢发送唤醒事件，由中枢决定是否回应。

`WakeWordCommandGate` 管理 30 秒会话。有效人声刷新用户活动；助手处理、等待回复和播报活动延长已有会话但不创建新会话；噪声不能续期。当前计时器与待处理片段、ASR 队列和播报状态协同工作。

### 4.4 会话内自然端点

有效唤醒会话期间启用 Sherpa 证据端点：

- Sherpa 曾确认当前片段有人声后，连续 2200ms 没有新的 Sherpa 人声活动才结束。
- Sherpa 从未确认人声的候选噪声使用 650ms 短端点。
- RMS 高电平、键盘或敲击本身不能重置已确认人声的端点计时。
- 只有 Sherpa 再次确认语音活动才清除静音计时。
- 端点等待期间继续保留同一段 PCM；单段仍有 20 秒上限。
- 播报期间关闭普通会话端点模式，走独立的插话捕获路径；播报结束后按当前会话状态恢复。

Sherpa 仍是语音活动检测，不是说话者识别。若模型把噪声误判为人声，端点仍可能延长。

## 5. 播报期间观察、插话与打断

### 5.1 播报期间本地观察

TTS 实际播放期间，`ContinuousListeningService.suspend()` 不停止麦克风音轨和 Monitor：

- KWS 持续接收 PCM。
- RMS 继续寻找候选片段。
- Sherpa Silero 继续判断语音活动。
- 本地诊断输出候选数、确认数和最近检测结果。
- 只有本地聚合结果，不把观察音频提交 ASR。

当前设备测试中，静默播报与键盘/敲击没有触发 Sherpa 确认；用户普通说话与连续说话得到确认。该结论仅限当前设备和环境。

### 5.2 播报期间插话捕获与 TTS 打断

当前实现已从纯观察扩展为受控插话捕获：

- `PlaybackSpeechBuffer` 最多保留 4 帧滚动预缓存。
- RMS 候选开始后缓存候选 PCM；单段最长 20 秒，超限丢弃。
- 只有 Sherpa 确认且当前候选持续达到 350ms，才触发 TTS 中断。
- 通过 `SpeechOutput.interrupt()` 取消合成、停止播放并清空旧队列。
- 打断后继续收集同一段音频，直到候选片段结束。
- 只有 RMS 接受且 Sherpa 确认的片段才编码 WAV。
- 片段继续经过既有唤醒授权门控；未授权音频留在本地，不上传 ASR。
- 缓存位于浏览器内存，不自动持久化；页面可提供显式本地下载。

当前用户设备验收：静默播报不误打断；有效唤醒会话内普通插话可停止播报并识别回应；“桂芬儿 + 指令”可打断旧内容；旧 TTS 队列清空。跨设备兼容性仍未全面验收。

### 5.3 真实打断的边界

Sherpa 只判断语音活动，不识别说话者。扬声器回灌若通过 AEC 后仍被确认，可能误触发打断。现有“语义继续”是中枢根据上下文重新生成，不是从原 TTS 音频断点续播。

普通插话无需重复唤醒词，只适用于已有有效唤醒会话。待机状态仍需唤醒词建立授权，不能把这项能力描述成无唤醒词待机监听。

## 6. ASR 串行队列

`SpeechInteraction` 使用 `SerialTaskQueue` 保证 ASR 请求按片段到达顺序串行执行：

- 不并发调用同一个 ASR Provider。
- 上一段仍在识别时，后续有效片段进入等待队列。
- 前一任务失败后，后续任务仍可继续。
- 待处理识别任务也计入 busy 状态，避免会话计时误判为空闲。
- 空音频和极短无效片段仍会过滤。
- 未通过唤醒授权的音频不会进入 ASR 队列。

当前队列没有最大长度、优先级或背压策略。若采集速度长期超过 ASR 处理速度，等待队列可能增长；后续应增加排队深度、等待时间和超限策略，并保持片段顺序与隐私门控。

### 6.1 平台无关音频载荷

阶段 7.4 引入 `src/core/AudioPayload.ts`，统一终端、交互与服务契约之间的音频表示：

- `bytes: ArrayBuffer`：承载已编码音频字节。
- `mimeType: string`：描述编码格式。
- `durationMs`、`sampleRate`、`channels`：可选元数据。
- Core、Interaction、ASR 服务契约和 VAD 编码算法不再使用浏览器 `Blob`、`File` 或 `FormData`。
- `BrowserAudioInput` 在浏览器录音边界把 MediaRecorder 的 Blob 转换为 AudioPayload；回放和下载仅在浏览器边界重建 Blob。
- OpenAI-compatible ASR Provider 仅在 multipart HTTP 传输边界将 AudioPayload 转为 Blob；此处是具体 Provider 的实现细节，不向上泄漏。
- TTS Provider 已使用 ArrayBuffer，无需额外迁移。
- BackendAdapter 仍然是文本与唤醒事件通信契约；本阶段不向中枢发送原始音频。

架构检查明确禁止 Core / Interaction 暴露 Blob、BlobPart、File、FormData，并禁止服务契约和算法使用这些浏览器二进制类型；仅允许具体 ASR HTTP Provider 在传输边界进行转换。

## 7. TTS 与后台适配

### 7.1 TTS

`TTSProvider` 描述文本到音频数据的服务契约；`TTSManager` 注册和选择 Provider；`SpeechOutput` 管理合成取消、播放、队列和中断。当前浏览器工厂只注册 Edge-TTS，因此“接口可替换”已具备基础，但运行时切换和配置化选择尚未完成。

阶段 8.2 音频输出可靠性治理中，`SpeechOutput` 的异步边界采用操作代次校验：

- TTS 合成后若需等待 `AudioContext.resume()`，恢复完成后必须再次检查播报操作代次、AbortSignal、语音开关和 AudioContext 状态，避免已被唤醒打断的旧播报继续创建播放节点。
- `decodeAudioData()` 同样是异步边界；解码期间若发生打断，解码完成后必须再次检查操作代次和取消状态，旧音频不能进入播放节点创建阶段。该路径已有挂起解码的确定性测试。
- `enable()` 等待音频环境恢复期间，`disable()` 会使该次开启请求失效；恢复完成后校验开启代次和 AudioContext 实例身份，避免关闭或销毁后的迟到请求重新启用输出。
- 播报恢复、音频解码、开启期间关闭/销毁均有确定性单元测试覆盖；GitHub Actions 的架构检查、单元测试、TypeScript 与生产构建已通过。用户使用 `v0.8.2-rc1` 完成六组真实设备专项验收，均通过。另观察到咳嗽和短促语气词可能误触发播报打断，作为独立后续优化项，不在本阶段改变门控策略。

### 7.2 ASR

`ASRProvider` 描述音频识别契约；`ASRManager` 管理 Provider；`SpeechInteraction` 串行调度识别。当前工厂只注册 Faster-Whisper Provider。OpenAI-compatible Provider 文件存在，但并未作为当前工厂的可选配置完成接入。不能把“有接口”描述成“已经可在 UI/配置中切换”。

### 7.3 KWS / VAD Provider 契约

`src/core/AudioDetectionProviders.ts` 定义三个与算法和平台无关的契约：

- `WakeWordProvider`：启动/停止、接收 PCM、等待处理队列、状态和唤醒词结束采样位置。
- `SpeechPresenceDetector`：接收 16 kHz 单声道 PCM，返回是否检测到语音活动及处理诊断。
- `SpeechPresenceGate`：将帧级检测组织为片段级确认，供连续监听和端点控制使用。

当前实现与装配关系：

- `WakeWordService` 实现 `WakeWordProvider`，内部仍使用 Sherpaw KWS。
- `SherpaSpeechPresenceDetector` 实现 `SpeechPresenceDetector`，内部仍使用 Sherpa Silero。
- `LocalSpeechPresenceGate` 只依赖 `SpeechPresenceDetector`，不再自行创建 Sherpa 实例。
- `ContinuousListeningService` 只接收 `SpeechPresenceGate`，不直接依赖具体门控实现。
- `src/terminal/browser/providers/` 负责创建当前浏览器默认的 Sherpaw/Sherpa Provider；`BrowserSatelliteAudioController` 可注入不同工厂。
- `StreamingPcmResampler` 已迁到共享音频服务目录，VAD 不再从 `WakeWordService` 导入重采样器，消除跨能力反向依赖。

这完成了第一层依赖倒置和 Provider 注入点，但尚未实现运行时选择 UI、配置持久化或第二套引擎。当前仍以 Sherpaw KWS + Sherpa Silero 为默认组合。

### 7.4 后台中枢

`BackendAdapter` 隔离连接、文字发送和唤醒事件；`NestorAdapter` 负责当前 Nestor SDK 适配。未来替换中枢时应新增适配器，而不是让语音服务直接依赖 Nestor SDK。

## 8. 当前架构债务与治理优先级（阶段 6.5 完成后的状态）

### 8.1 页面、音频运行时与中枢连接拆分

重构前 `src/App.vue` 约 866 行，页面同时承担服务装配、语音会话状态机、KWS/VAD 片段交接、ASR 发送、AEC 诊断和资源销毁。

当前已完成四块职责拆分：

- `src/terminal/browser/BrowserSatelliteAudioController.ts`：只负责协调浏览器音频交互，接收页面提供的可观察状态对象、后台交互回调和一组依赖工厂；不直接导入或创建具体终端、ASR、KWS/VAD、连续监听、会话、诊断和插话实现。
- `src/terminal/browser/createBrowserSatelliteAudioDependencies.ts`：浏览器组合根，集中装配当前默认的浏览器终端、Faster-Whisper ASR、Sherpaw KWS、Sherpa Silero 人声门控、连续监听、唤醒会话、AEC诊断和播报插话协调。更换具体实现时，替换组合根中的工厂，不改控制器协调逻辑。
- `src/interaction/WakeWordSessionCoordinator.ts`：负责唤醒授权、唤醒词与指令交接、唤醒反馈延迟和 30 秒会话生命周期。它依赖窄接口 `WakeWordSessionPort`、`ListeningSessionPort`、`SpeechRecognitionPort`，计时器可注入，不依赖 Vue、DOM、Nestor 或具体 KWS/VAD 类。
- `src/interaction/ConversationController.ts`：负责创建/销毁后台适配器、连接生命周期、文字消息发送和唤醒事件转发。它只依赖 `BackendAdapter` 契约与工厂；`createNestorBackendAdapter` 将 Nestor SDK 保留在适配器目录。

`BrowserSatelliteAudioController.test.mjs` 通过注入测试替身覆盖手动录音交接、连续监听启停、播报暂停/恢复及幂等销毁；无需启动 Vue 页面或真实麦克风。为兼容 Node 22 原生 TypeScript 测试运行器，控制器模块只保留类型依赖，具体运行时实现由浏览器组合根导入。

`App.vue` 已从 866 行缩减到约 450 行（含模板），不再直接创建音频服务、持有 WakeWordCommandGate、处理音频片段状态机或实例化 Nestor SDK。
**阶段 6.4 自主监听与唤醒装配（已封存）：**

- KWS 推理结果采用运行代次隔离。stop/restart/dispose 使旧推理结果失效；旧结果即使迟到也不能重新打开已关闭的唤醒会话。
- KWS 模型 reset 与音频推理进入同一异步队列，避免 Worker 同时执行推理和重置。
- 自主监听启停使用单一 in-flight 转换；dispose 等待正在进行的启动收尾，销毁后不再继续申请麦克风。
- 麦克风进入 device-lost、permission-denied 或 unavailable 时，控制器同步停止 KWS，避免无有效输入时唤醒引擎仍显示 ready。
- 自动化：主测试 137/137、VAD 81/81；TypeScript、Vite 生产构建、官方唤醒词 Token 校验通过。Docker 镜像 ghcr.io/banmuxing/guifen-web-satellite:sha-aa2a5c7，摘要 sha256:4ab3ef8858ffbfa5c266836c0eedefe269d4d94c0902dcd2cb58b9bc7c9dc14a。
- 用户于 2026-12-12 完成当前设备回归，正常唤醒、拔麦停止、重连后主动恢复和播报期间唤醒打断全部通过。该结论仅适用于本次实际设备与浏览器。

**阶段 6.5 控制器职责收敛（已完成并封存）：**

BrowserSatelliteAudioController.ts 当前 418 行。它同时包含浏览器运行时端口契约/状态投影、服务事件装配、用户动作编排和资源销毁协调。当前不能据此直接认定它是新的“大单体”：AEC 诊断、播报插话、唤醒授权、ASR 交互和连续监听已经由独立模块拥有各自的业务规则与状态机。

首轮确认的边界：

1. TerminalCapabilities 是麦克风、录音回放和语音输出资源状态的事实来源；控制器只能发起动作和转发状态。
2. ContinuousListeningService 拥有自主监听生命周期；WakeWordProvider 拥有 KWS 引擎生命周期；WakeWordSessionCoordinator 拥有唤醒授权和会话超时。
3. SpeechInteraction 拥有 ASR 处理/排队状态；BrowserAudioDiagnostics 拥有 AEC 切换锁与诊断采样；BrowserPlaybackInterruptionCoordinator 拥有播报插话捕获状态。
4. 控制器保留跨能力协调和页面展示投影，不应重复实现上述模块内部规则。
5. 需要进一步验证并发 dispose、销毁期间用户动作、启停交错和销毁后迟到回调；随后才决定是否抽取最小生命周期/装配辅助模块。

阶段 6.5.1 已完成第一轮销毁边界修复：

- 并发 dispose 调用共享同一个 teardown Promise，后续调用者不会在资源仍释放中时提前得到完成结果。
- 释放顺序保持：唤醒会话协调器停止计时/授权；等待正在进行的自主监听转换；释放连续监听和 KWS；最后释放终端能力。若前置销毁步骤抛错，finally 仍保证终端资源释放。
- dispose 后拒绝新的手动录音、自主监听、AEC 切换、录音回放、TTS 开关和播报调用。
- 测试先行提交 8a266ab8d2687e5e9275169d15c67be2dadfdb37；代码提交 e3de2f56430e76597c33d4f93d0f143a00641722。
- 主测试 139/139、VAD 81/81、TypeScript、Vite 生产构建、官方 Sherpa Token 校验、PR Web/VAD 检查通过。
- Docker 镜像 ghcr.io/banmuxing/guifen-web-satellite:sha-e3de2f5，摘要 sha256:c36fc1463d085a7712040b774073d9ce2b54e3cae3e4a9debdc25c75caf3d7a7。当前设备回归尚未进行。

下一轮继续检查构造期间回调时序、销毁后迟到事件和启停请求交错，再判断是否需要调整回调装配边界。控制器不以行数作为拆分指标；不新增通用事件总线，不把已有业务状态机搬家。

**阶段 6.1 自动化与设备验收：** 提交 `b743b14` 的主测试 112/112、VAD 测试 79/79、TypeScript 检查、Vite 生产构建、Docker 构建/推送及 PR 事件 Web/VAD 检查全部成功。用户随后在当前设备完成 1–5 项回归：语音输出、手动录音/ASR、自主监听唤醒与回答、播报期间唤醒打断及恢复、关闭/刷新/重新开启后的麦克风资源状态均正常。该验收只覆盖本次实际测试设备和浏览器。

**阶段 6.2 状态所有权治理（已封存）：**

- 手动录音：`BrowserAudioInput` / `ListeningCapability.isRecording` 是实际录音资源状态来源；`SpeechInteraction` 的 `recording` / `idle` 是交互层状态。页面不再维护独立 `microphoneRecording` 布尔值，而由 `speechState === "recording"` 派生展示；控制器的录音启停判断直接读取 `terminal.listening.isRecording`。
- 自主监听：`ContinuousListeningService` 的生命周期状态是唯一业务来源。页面不再维护独立 `continuousListeningEnabled` 布尔值，而由 `continuousListeningState !== "stopped"` 派生开关展示；控制器启停判断使用 `continuousListening.isActive`。
- 录音回放：`ListeningCapability.isPlaying` 是实际播放状态来源；控制器停止/播放判断直接读取该能力。`recordingPlaying` 目前仅作为 Vue 响应式展示投影，由终端播放回调更新，不参与业务决策。
- ASR：`SpeechInteraction.isProcessing` 是当前识别与排队任务的业务忙碌来源；`asrProcessing` 仅是页面展示投影。唤醒会话超时判断直接读取 `SpeechInteraction.isProcessing`，不再依赖 UI 投影。
- KWS 与授权会话：`wakeWordState` 表示唤醒引擎的加载/就绪/错误生命周期；`wakeSessionActive` 是唤醒授权会话的页面投影。它不是瞬时 KWS 命中事件，也不替代 `WakeWordSessionCoordinator` 内部的授权状态。
- 语音输出与录音回放：`SpeechOutputCapability.isSpeaking` 是合成/队列/播放处理的真实忙碌状态；`isPlaybackActive` 是扬声器实际播放状态。控制器的业务判断直接读取这两个能力属性；`speaking` 和 `playbackActive` 只是页面投影。录音回放 `recordingPlaying` 是独立的第三种状态，业务判断读取 `ListeningCapability.isPlaying`。
- 状态提示：`microphoneStatus` 是手动音频交互区域的最近事件提示，覆盖采集、ASR、录音回放和识别文字交接；`continuousListeningStatus` 是自主监听/唤醒区域的最近事件提示，覆盖监听、人声门控、唤醒会话和播报插话。两者是“最近事件优先”的展示通道，不是资源状态机，也不参与业务判断；多个写入方是有意的，不强行抽成单一写入者。真实生命周期分别由 `SpeechInteractionState`、`ContinuousListeningState`、`WakeWordProviderState` 和 `AudioInputState` 等能力状态提供。
- AEC诊断：实际音轨处理状态从 `AudioInputCapability.getDiagnostics()` 读取；切换方向和采样率均基于实时诊断，不读取页面投影。AEC忙碌锁由 `BrowserAudioDiagnostics` 内部持有，页面 `aecDiagnosticBusy` 仅用于展示；浏览器未报告 AEC 状态时以 null 表示未知，并禁用切换。
- `BrowserSatelliteAudioState` 是页面展示投影，不是资源或服务状态的所有者；业务决策应读取相应能力或服务的真实状态。

阶段 6.2 最终代码提交 `f7a0582`：主测试 120/120、VAD 测试 79/79、TypeScript 检查、Vite 生产构建、Docker 构建/推送及 PR 事件 Web/VAD 检查全部成功。镜像为 `ghcr.io/banmuxing/guifen-web-satellite:sha-f7a0582`，摘要 `sha256:5dc0efc9734363eea7682e437265cdc5cd33876efd571b4edd44463400deaf70`。用户于 2026-12-12 确认该镜像当前设备真实回归通过，覆盖语音输出/打断、连续交流、AEC诊断切换、手动录音与回放；结论仅限本次实际测试设备和浏览器。阶段 6.2 的状态所有权、UI 投影、事件提示与 AEC 诊断边界已完成代码、自动化和当前设备验收并封存。浏览器组合根仍属于浏览器平台，不是未来 Windows/Android/ESP32 共用的跨平台终端契约。

### 阶段 6.3：手动录音工作流（代码、自动化与当前设备验收已完成）

本阶段审查 `BrowserAudioInput` 从开始、停止、异常中断、快速重试、回放到 dispose 的完整生命周期。原则是不改变已验收的语音业务行为，只修复可复现的异步竞态和资源所有权问题。

**录音器生命周期与采集：**

- `startRecording()` 用单一 in-flight Promise 合并并发启动；麦克风权限申请未完成时重复点击，不会创建多个 MediaRecorder。
- `stopRecording()` 用单一 stop Promise 合并并发停止；所有调用共享同一完成结果，录音内容只交付一次。
- 空录音不生成空 Blob，不交给 ASR。
- MediaRecorder 变为 inactive 不代表停止过程已经结束。新录音必须等待旧录音器的 stop 事件完成、旧 chunks 清理和麦克风租约释放。
- 手动停止期间发生 track-ended 时，标记录音中断并丢弃 chunks；不提前释放旧流，统一由旧 stop 事件收尾，之后才允许重新申请输入。
- 自发 `MediaRecorder.onerror` 即使没有用户发起的 stop Promise，也必须等待对应 stop 事件完成。独立 recorder-finalization Promise 是重新录音和 dispose 的门槛；旧录音器回调绑定到具体 recorder 实例，不能清理或覆盖新录音。
- 如果 recorder.stop() 本身失败，则解除旧实例的事件回调、丢弃 chunks、释放对应流、结束 finalization，并拒绝未完成的 stop 请求，避免永久挂起或迟到事件污染新实例。
- dispose 对活动录音或正在收尾的录音按取消处理，丢弃部分音频并等待录音器收尾；但不等待用户可能长期不响应的浏览器权限提示。权限请求稍后返回时仍会释放迟到租约。

**回放与采集边界：**

- 回放使用独立 generation 标识；停止、结束或 dispose 后，迟到的 `play()` Promise 和旧事件不能恢复播放状态，也不能影响下一次回放。
- 浏览器控制器在开始手动录音前停止已有录音回放；手动录音期间拒绝启动录音回放，避免扬声器回灌污染麦克风输入。
- 手动录音回放仍是独立于 TTS 播放的状态，不将两种输出状态合并。

**自动化覆盖：**

- 并发启动合并、权限申请期间 dispose、活动录音 dispose 丢弃。
- MediaRecorder error 丢弃部分音频并只报告一次。
- 并发 stop 请求共享 Promise、空录音不交付。
- 异步 stop 未完成时快速重录，等待旧流释放。
- stop 期间麦克风中断后重试，旧录音不提交 ASR。
- 自发 MediaRecorder error 后快速重试，等待旧 stop 事件完成。
- 回放停止后迟到的 play Promise 不恢复播放。
- 开始录音前停止回放、录音期间拒绝回放。

最新代码提交 `14ba0601d2dfad5e6fd77b82914666d1b0087b79`：主测试 **132/132**、VAD 测试 **79/79**、TypeScript 检查、Vite 生产构建和 Docker 构建/推送均成功。固定镜像 `ghcr.io/banmuxing/guifen-web-satellite:sha-14ba060`，摘要 `sha256:d0a98315e09cbb29914bd9ad1a3b18c070dc8596498fdee8de61d27be795c969`。

**验收状态：** 用户完成固定镜像对应的当前设备测试并反馈正常，阶段 6.3 已封存。结论仅覆盖本次实际设备与浏览器，不代表跨设备全面兼容。


### 阶段 6.4：自主监听与唤醒装配审查（已完成并封存）

组合关系已核实：浏览器组合根选择具体 KWS/VAD Provider；连续监听服务拥有 PCM 帧消费、候选分段和本地人声 Gate；KWS 始终先于 Sherpa Gate 接收原始帧，不能让 VAD 漏检阻断唤醒词；唤醒会话协调器等待 KWS 队列完成后，再判断同段唤醒授权、裁剪唤醒词并决定是否进入 ASR。

本轮发现控制器的自主监听启停入口没有合并并发转换的机制。重复点击可能在第一次启动尚未完成时再次调用启动；销毁页面与 KWS 启动交错时，启动流程也可能继续向下申请麦克风。已提交修复：

- `3ff12399e7d1dcf0ced08cf3add584c89badcb2e`：`BrowserSatelliteAudioController` 使用单一转换 Promise，避免重复启停；dispose 等待正在进行的转换，并在 KWS 启动返回后检查销毁状态。
- `623c2b7a98ae6e7bc926b16ab7fc46965255b68f`：新增并发启动合并、dispose 与唤醒启动交错的自动化测试。
- `835e21654cd241b640f30a6a65d3df5b9f52c584`：KWS 运行代次隔离；旧推理任务完成后必须检查代次，stop/restart/dispose 后不得发出过期唤醒事件；模型 reset 与推理进入同一队列，避免并发操作 Worker。
- `5a1a5eee0a69d7909d14ed6fe370e960cd55b62c`：覆盖 stop/restart 和 dispose 时 Worker 推理仍在执行的迟到结果。
- `5d63704daaeff7ccd18b8fc89d0984e83a8a6c31`：麦克风输入断开或不可用时同步停止 KWS，避免唤醒引擎在没有有效输入源时继续显示 ready。
- `aa2a5c7fab7e9aaeafa2fe76b5473c9ea0df23fc`：增加输入中断时停止 KWS 的控制器测试。

**历史自动化验证记录：** 阶段 6.4 当时的 PR Web/VAD 检查与 Docker 构建均成功，固定镜像为 `sha-aa2a5c7`。当时文档记录的“真实设备验收尚未进行”已被后续用户回归结果取代：用户已确认正常唤醒、拔麦停止、重连后主动恢复及播报期间唤醒打断全部通过。

后续重点是 KWS 队列 stop/restart 的迟到事件、输入异常时 KWS 与授权会话的同步收尾，以及播报插话与端点模式切换。继续保持既有唤醒授权和本地隐私门控，不调整算法阈值或已验收业务行为。

### 8.2 终端能力契约的剩余边界

`TerminalCapabilities` 的平台无关基础契约目前暴露语音输出与手动录音。浏览器扩展 `BrowserTerminalCapabilities` 由 `createBrowserTerminalCapabilities` 创建并拥有唯一 `BrowserMicrophoneSession`，供手动录音与连续监听共享；服务必须显式注入会话，不允许隐式创建第二条麦克风音轨。

基础 PCM 帧契约 `AudioFrameSource` 已建立：统一输出单声道 Float32 PCM、采样率和单调时间戳，并定义 start/stop 生命周期。浏览器实现 `BrowserAudioFrameSource` 独占 AudioContext、MediaStreamSource、AudioWorklet/AnalyserNode；它只读取终端提供的 MediaStream，不申请或停止麦克风轨道。`VoiceActivityMonitor` 只依赖 `AudioFrameSource`，执行 RMS 端点检测；`ContinuousListeningService` 通过浏览器组合根注入帧源工厂，并继续负责片段缓存、Sherpa Gate、KWS 转发和授权前置处理。

后续已建立 `AudioInputCapability` 并完成消费者迁移、处理选项配置、诊断、输入异常状态、设备变化通知和显式恢复。仍未完成的是 Windows/Android 等平台适配器、设备选择 UI、跨设备真实验收；不能将浏览器适配器等同于跨平台实现。

#### 阶段 8.3：麦克风输入生命周期状态收敛（代码、CI 与五项设备验收已完成）

- `BrowserAudioInputCapability` 现在在最后一个租约完成帧源停止并释放底层麦克风引用后发布 `idle`；多租约期间只在最后一个租约结束后转为空闲。
- 最后租约释放时若另一个申请仍在等待，状态转为 `requesting`，避免先前租约的迟到释放将新申请覆盖为 `idle`。
- 麦克风申请等待期间若能力被销毁，异步申请返回后会再次检查 disposed；迟到的 MediaStream 只归还引用，不创建 AudioFrameSource，也不允许状态复活为 `live`。
- 租约释放 Promise 幂等；并发 `dispose()` 共用同一 Promise，等待已有帧源停止后再发布 `disposed`。
- 新增 5 项专项测试；GitHub Actions run #955：架构检查通过、单元测试 177/177、TypeScript 检查通过、Vite 生产构建通过。
- 用户已完成本阶段五项真实设备专项验收并逐项确认通过；结论仅覆盖本次实际测试设备与浏览器，不代表 Windows/Android 等跨平台实现。

### 8.3 KWS / VAD Provider 边界

第一阶段已完成：`AudioDetectionProviders.ts` 定义 `WakeWordProvider`、`SpeechPresenceDetector` 和 `SpeechPresenceGate`；Sherpaw/Sherpa 作为默认实现，通过浏览器 Provider 工厂装配，控制器可以注入替代工厂。尚未完成第二套引擎、运行时选择 UI 和配置持久化。会话策略继续只依赖契约，不依赖模型专有返回结构。

### 8.4 资源生命周期与背压

需要专门覆盖：
- `getUserMedia()` 尚未完成时页面卸载、权限撤销或 dispose 的竞争（generation 保护与两项自动化竞态测试已实现，仍需真实浏览器回归）。
- 多个消费者并发 acquire/release、重复 dispose 和音轨意外 ended（共享 lease 已实现，意外 ended 的恢复策略仍待补齐）。
- KWS 异步队列 flush 与 stop/restart 交错。
- ASR 长时间慢于采集时的队列增长、用户可见等待状态与有界策略。
- TTS 取消、打断和快速连续播报时的旧任务清理。

这些是后续治理与测试目标，不代表已确认存在用户可见故障。阶段 6.5 已完成的并发销毁、初始化回调、迟到事件、麦克风申请和 AEC 重配置边界已由 6.5.1/6.5.2 测试覆盖并完成当前设备回归；此处保留的是更广泛的压力、背压与跨设备验证目标。


### 阶段 8.4：统一终端状态观察契约（代码与 CI 已完成）

本阶段建立轻量、能力本地拥有的状态观察契约，不建立全局 EventBus，不强制所有能力使用同一个状态枚举。

- 核心类型位于 `src/core/CapabilityState.ts`：`CapabilitySnapshot<TState>`、`CapabilityEvent<TState>`、`CapabilityFault` 与 `ObservableCapability<TState>`。事件区分状态变化、故障产生和故障清除；原有能力专属状态与兼容回调继续保留。
- 麦克风和 TTS 保持各自语义。TTS 的 speaking（合成/队列活动）与 playbackActive（实际播放）独立，不能互相替代。
- `SpeechInteraction`、`ContinuousListeningService` 与 `WakeWordService` 提供快照、事件订阅和结构化故障；自主监听、唤醒引擎与 ASR 仍拥有各自状态枚举。
- `ConversationController` 将 paired、connected 作为连接观察状态；sending 保留为独立操作状态，不伪装成连接状态。dispose 后的迟到后台回调被忽略。
- `BrowserSatelliteAudioController` 只组合和投影能力状态，不创建第二套事实来源。ASR 处理中不再被手动录音停止回调覆盖；销毁期间停止自主监听时，异步完成不会再更新已销毁控制器的 UI 状态或重复停止唤醒引擎。
- `BrowserSatelliteAudioState` 是 Vue 展示投影，包含能力状态的响应式副本、最近事件提示、诊断数据与录音交互数据；业务决策必须读取对应能力/服务本身。诊断采样与播报插话分别由 `BrowserAudioDiagnostics` 和 `BrowserPlaybackInterruptionCoordinator` 负责，不为了减少 Controller 行数而整体搬迁。
- 本阶段未更改麦克风采集、ASR 算法、VAD/人声门控、KWS 检测算法或 TTS 播放机制。

最新代码提交：`3411fe161217a68791e1b8d4fa7bc03e297c99eb`。GitHub Actions Validate #1016 与 Docker #592 均成功；单元测试 200/200、架构边界检查、TypeScript 类型检查、Vite 生产构建及 Docker 镜像构建/推送全部通过。镜像 `ghcr.io/banmuxing/guifen-web-satellite:sha-3411fe1`，digest `sha256:1963d894a289cf40dd8231c68aaf3b101e3752f46cdae980bf536c8e70806a3c`。

真实设备验收不由 CI 代替；阶段 8.5 已完成并封存。阶段 8.4 的代码与状态观察契约未要求用户更换运行镜像；后续可靠性修复仍在独立 Draft PR 中验证，不修改 main、不合并、不新增 Tag 或 Release。

### 当前可靠性治理（阶段 8.5 之后）

阶段 8.5 已封存。后续不是重复做设备验收，而是先补齐源码中尚未进入生产链路的能力边界：

- 识别执行超时从片段真正开始处理时计时；排队等待不消耗 ASR 执行超时。
- 超时必须触发 `AbortSignal`，并让有序调度队列通过取消竞速及时释放；具体 Provider 必须遵守取消信号。
- 采集会话关闭后，释放其序号状态；已登记的旧会话任务仍允许完成，不因会话关闭直接丢弃。
- 关闭会话后清理终态 Turn 与元数据；闭合会话 ID 只保留有界 tombstone，避免长期运行时 Map 无界增长。
- 语音轮次流水线与 legacy FIFO 已接入浏览器生产组合根；初始参数为 settling 500ms、识别执行超时 30s、最大待处理片段 8。它们是待设备校准的候选值，尚未完成新链路真实设备验收。

这些改动不修改 Caddy、ASR 服务部署、TTS 播放机制或已验收的麦克风采集路径；不新增全局事件总线，也不改变 Nestor 0.7.0 的 legacy 能力声明。

## 9. 隐私、权限和安全边界

- 自主监听必须由用户主动开启，并可随时关闭。
- 未唤醒的环境声音只在本地处理，不上传 ASR。
- KWS、RMS、Sherpa Silero 和播报期间观察在浏览器本地运行。
- 插话缓存仅在内存中有界保留；未经唤醒授权不上传。
- VAD 结果不是声纹、说话人身份或操作授权。
- 设备配对、登录和身份线索都不能单独授予高风险操作权限。
- 摄像头、长期记忆保存、工具调用和系统操作未来必须有单独权限策略。

## 10. AEC 阶段性观察

浏览器麦克风音轨可读取 AEC、降噪、自动增益等实际设置，并支持 AEC 开/关重新申请音轨。当前观察：

- 手机原生麦克风/扬声器：AEC 开启时播报期间平均输入约 -96 至 -100 dBFS，关闭约 -18 至 -20 dBFS。
- 笔记本内置麦克风/扬声器：开启约 -80 dBFS，关闭约 -25 dBFS。
- 台式机蓝牙外置音响：多轮数值波动较大，尚无稳定结论。
- 用户主观反馈手机/笔记本开启 AEC 后播报期间唤醒词更容易识别。

这些数值是浏览器处理后输入电平，不是 ERLE 或 AEC 消除量；受 AGC、音量、系统路由和房间声学影响。当前结论是手机/笔记本有正向迹象、台式机需单独验证，完整 AEC 未验收。不急于自研复杂 AEC/DSP。

## 11. 验证状态（历史阶段结果与当前边界，2026-12-12）

| 项目 | 代码 | 自动化 | 当前用户设备 | 跨设备 |
|---|---|---|---|---|
| 本地 KWS / RMS / Sherpa 门控 | 已实现 | 已通过 | 已通过 | 未全面验收 |
| 唤醒词裁剪与会话授权 | 已实现 | 已通过 | 已通过 | 未全面验收 |
| 播报期间本地人声观察 | 已实现 | 已通过 | 已通过 | 未全面验收 |
| 播报期间插话、TTS 打断和队列清理 | 已实现 | 已通过 | 已通过 | 未全面验收 |
| 有效会话内 1–2 秒停顿与端点 | 已实现 | 已通过 | 用户确认 1–4 项通过 | 未全面验收 |
| ASR 串行排队 | 已实现 | 已通过 | 已通过 | 未全面验收 |
| 30 秒会话与助手活动计时保护 | 已实现 | 有相关测试 | 当前设备回归通过 | 未全面验收 |
| 浏览器 AEC 对照 | 已实现 | 已通过相关检查 | 阶段性正向观察 | 未完成 |
| 完整实时双工 | 部分能力 | 不代表整体完成 | 当前设备部分链路通过 | 未完成 |
| 页面/运行时/后台连接职责拆分 | 已实现 | `8b11cac` 主测试 80/80、VAD 69/69；TS/生产构建成功 | 重构后需再做真实设备回归 | 未全面验收 |
| AEC 诊断与播报插话协调拆分 | 已实现，待 CI | 新增独立单元测试；主测试 91/91、VAD 69/69、TS/生产构建和 Docker 推送均通过 | 重构后需再做真实设备回归 | 未全面验收 |
| KWS / VAD Provider 契约与注入 | 已实现 | 后续阶段主测试、VAD、TS/生产构建和 Docker 检查通过 | 当前设备回归通过 | 跨设备未全面验收 |
| 第二套 KWS / VAD 引擎与运行时切换 | 未完成 | — | — | — |
| 平台无关 PCM 帧流契约与浏览器采集/VAD 解耦 | 第一阶段已实现 | 主测试 95/95、VAD 75/75、TS/生产构建、Docker 推送及 PR 检查通过 | 浏览器真实采集回归待进行 | 未全面验收 |
| AudioInputCapability 核心契约、浏览器适配及显式恢复 | 已实现 | 后续阶段主测试、VAD、TS/生产构建和 Docker 检查通过 | 当前设备回归通过 | 其他平台适配/设备选择 UI 未完成 |
| 浏览器共享麦克风资源所有权 | 已实现 | 后续阶段主测试、VAD、TS/生产构建和 Docker 检查通过 | 当前设备回归通过 | 跨设备未全面验收 |
| 独立核心身份、记忆、规划和执行 | 未开始 | — | — | — |

稳定备份提交 `8342725` 的 GitHub Actions：Web 测试 71/71、VAD 测试 69/69，TypeScript/生产构建成功。后续架构拆分提交 `8b11cac` 的 GitHub Actions：Web 测试 80/80、VAD 测试 69/69，TypeScript/生产构建成功。进一步拆分提交 `12f13df` 的 Web、VAD 和 Docker push 工作流全部成功；主测试 91/91、VAD 69/69。KWS/VAD Provider 提交 `92dae758` 的主测试 92/92、VAD 72/72、TypeScript/生产构建、Docker 推送和 PR 检查全部成功。浏览器资源所有权整理代码提交 `ce7064be` 的主测试 92/92、VAD 72/72、TypeScript/生产构建、Docker 构建/推送及 PR 事件 Web/VAD 检查全部成功。最新 PCM 帧源解耦代码提交 `d9152c7` 的主测试 95/95、VAD 75/75、TypeScript/生产构建、Docker 构建/推送及 PR 事件 Web/VAD 检查全部成功。上述状态不代表 PR 已合并或代码进入 main。

## 12. 架构治理顺序（当前计划）

1. 阶段 6.5 已完成并封存；当前先进行阶段 0 文档基准收敛。
2. 浏览器音频运行时、唤醒会话协调和后台连接生命周期已从 App.vue 抽离。
3. KWS / VAD Provider 契约和浏览器工厂注入已完成第一阶段，Sherpaw/Sherpa 保持当前默认实现。
4. 浏览器终端工厂统一拥有共享麦克风会话；手动录音和连续监听必须使用同一会话，终端销毁按消费者到所有者的顺序释放。
5. `AudioFrameSource` 与 `AudioInputCapability` 核心契约、浏览器适配器、消费者迁移、输入异常生命周期及显式恢复均已实现；下一步不是继续堆设备接口，而是先审计核心依赖方向，并明确其他平台适配的真实需求。
6. 在依赖审计后，评估 ASR 队列背压、TTS 播放边界与跨设备回归的优先级。
7. 再规划 BackendAdapter 替换验证、第二终端接入，以及独立身份/记忆/规划/权限/工具执行核心。

重构验收标准不是文件行数，而是：依赖方向清晰、控制层不依赖 Vue 或具体平台、中枢不依赖终端、Provider 可替换、资源可释放、自动化测试覆盖关键状态机、现有真实设备行为不回退。

### 阶段 7.1：依赖规则与架构测试（代码与 CI 已完成）

阶段 7.1 将已审计确认的依赖边界固化为自动化检查：

- `core` 只能依赖 `core`，不得直接访问浏览器运行时全局对象。
- `services` 不得依赖终端实现、后台适配器或 App 组合根。
- `interaction` 不得依赖 `services`、终端实现、后台适配器或 App 组合根。
- `terminal` 不得依赖后台适配器或 App 组合根。
- `adapters` 只能依赖 `core` 契约和自身适配器实现。
- Nestor SDK 只能在 `adapters` 层导入。

检查入口为 `npm run check:architecture`，脚本位于 `scripts/check-architecture.mjs`，架构规则回归测试位于 `scripts/check-architecture.test.mjs`。GitHub Actions 的 Web CI 在单元测试前运行该检查。阶段 7.2 完成后，架构检查不再保留任何 `interaction -> services` 例外。



### 阶段 7.2：Interaction 依赖倒置（代码与 CI 已完成；设备回归基本通过，连续交流偶发异常仍待查）

本阶段将交互层对具体语音服务的依赖改为由交互层拥有的端口契约，并由浏览器组合根注入实现：

- `src/interaction/SpeechRecognitionPort.ts` 定义 `SpeechRecognitionRequest`、`SpeechRecognitionResult`、`ASRTranscriptionPort` 和会话协调器消费的 `SpeechRecognitionPort`。
- `SpeechInteraction` 只依赖 `ASRTranscriptionPort`；不再导入 `ASRManager` 或 `ASRProvider`。当前 `ASRManager` 通过结构化类型满足该端口，具体绑定发生在浏览器组合根。
- `src/interaction/WakePhraseAudioProcessor.ts` 定义唤醒短语裁剪端口。会话协调器不再直接依赖 `services/vad/encodePcmWav.ts`，而由浏览器组合根注入 `trimMonoPcm16Wav`。
- `WakeWordCommandGate` 与 `WakeAcknowledgement` 属于唤醒会话授权和交互策略，现位于 `interaction/`；对应测试随职责归属迁移。
- `scripts/check-architecture.mjs` 已取消历史例外名单，直接禁止全部 `interaction -> services` 源码依赖。
- 新增 `SpeechInteraction.test.mjs`，覆盖 ASR 端口调用、请求串行化、异常后队列恢复、空/过短音频拦截；`WakeWordSessionCoordinator.test.mjs` 覆盖裁剪能力注入及销毁边界。

**行为边界：** 本阶段不改变唤醒授权规则、音频裁剪算法、ASR Provider 选择、串行队列语义或会话计时策略。ASR 仍由当前浏览器组合根选择 Faster-Whisper；本阶段不宣称已完成第二 Provider 的替换验证。

**设备回归遗留观察（2026-12-12）：** 连续交流过程中曾偶发出现“上一段语音正在识别，当前语音已排队等待处理”，随后桂芬儿没有自动回应；最近录音曾显示 `audio/wav`、约 `0.38 秒`，用户随后复测恢复正常。原因尚未确认，暂不定性为 ASR 服务端拥堵，保留为待查项。

### 阶段 7.4：平台无关音频载荷与中枢边界（代码与 CI 已完成；当前设备正常语音路径部分覆盖）

- 新增 `AudioPayload`，使用 `ArrayBuffer` + `mimeType` + 可选音频元数据。
- TerminalCapabilities、Interaction 端口、ASR 契约、VAD 编码和唤醒片段交接均已迁移到 AudioPayload。
- 浏览器 Blob 只保留在浏览器录音/回放/下载边界；ASR HTTP Provider 只在 multipart 传输边界转换 Blob。
- TTS 继续使用 ArrayBuffer；BackendAdapter 继续只传文本与唤醒事件，未把原始音频发送给 Nestor。
- 架构测试禁止 Core / Interaction 与服务契约/算法暴露浏览器二进制类型。
- 主测试 161/161、VAD 42/42、架构检查、TypeScript、生产构建和 Docker 推送均通过。镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-72a1a9d`，digest：`sha256:eb9d6fa932c12981637baa1f41a437783262332c03259ae43c5e8440bb6a6bb4`。
- 用户在 Nestor 初始化修复后确认卫星连接正常并可正常交流，实际运行了包含 AudioPayload 的正常 ASR/后台交互路径。但手动录音回放/下载、麦克风异常中断等 7.4 专项清单未全部独立回归，因此设备验收记为部分覆盖，不宣称完整专项验收通过。

### 阶段 7.5：BackendAdapter 通用性审查（代码、CI 与当前设备连接/正常交流验收已完成）

- `ConversationController.connect()` 只接收通用 `deviceId`；其 BackendAdapter 工厂参数不再包含 Nestor 专属 `core` 与 `room`。
- `App.vue` 作为组合根闭包注入 Nestor 的服务地址和房间配置；`NestorAdapter` 仍是唯一理解这些参数的实现。
- `BackendAdapterCallbacks` 不再暴露 Nestor 专属的 `onBehavior` 与 `onIdentify`；Nestor SDK 的专属诊断事件不再进入通用业务接口。
- Nestor 唤醒词事件的文本协议继续封装在 `NestorAdapter` 内部。
- `sendText()` / `notifyWakeWithoutCommand()` 返回 `true` 表示适配器本地接受，不等于远端已确认送达；`connect(signal)` 使用 AbortSignal 管理事件驱动连接生命周期。
- 当前没有第二种中枢实现，因此本阶段只证明 Nestor 依赖边界收敛，不宣称完成跨中枢替换验证；异步发送等未来需求留待真实第二适配器出现时再设计。
- 主测试 163/163、VAD 42/42、架构检查、TypeScript、生产构建和 Docker 推送通过。镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-4b66ae4`，digest：`sha256:19b0311feec6d41fa98c9a817f80aa4349494090bf500e7ef6c17e1f81bf887b`。
- Nestor 初始化时曾因 Manifest 声明未实现的 `IDENTIFY` 能力而失败；修复提交 `48d40e3cba797862855bf852148d1159dd89035c` 移除了未实现声明。用户随后确认卫星连接正常并可正常交流，该初始化问题关闭。此验收不代表第二种中枢适配器替换验证已完成。

### 阶段 7.6：最终只读审查与文档封存（已完成）

本阶段以 `ccd613a297f6a920edd93faae4088e285b1348e6` 为代码审查基准，仅做只读审查和文档收敛，没有修改语音行为或扩大功能范围。

审查结论：

- **依赖方向：** 当前生产源码依赖复核未发现 `core` 向外依赖、`interaction` 直接依赖具体 `services`、`services` 依赖浏览器终端/适配器/组合根、或 Nestor SDK 泄漏到适配器之外的情况。`core` 只依赖 `core`；`interaction` 使用交互层与核心契约；`services` 使用自身实现与核心契约；Nestor SDK 仅由 `src/adapters/nestor/` 导入；浏览器实现位于 `src/terminal/browser/`。
- **AudioPayload：** 跨层音频数据使用 `ArrayBuffer`、MIME 类型及可选元数据。浏览器 `Blob` 保留在录音、回放、下载边界；ASR HTTP Provider 仅在 multipart 传输边界将 payload 转为 `Blob`。没有把原始音频交给 BackendAdapter/Nestor。
- **BackendAdapter：** 通用契约只描述连接生命周期、文本发送接受和唤醒事件；Nestor 服务地址、房间、SDK 及唤醒事件文本协议仍由 Nestor 适配器封装。当前只有 Nestor 一个实现，因此尚未证明第二种中枢可以无痛替换。
- **架构检查器限制：** `scripts/check-architecture.mjs` 是源码级启发式扫描，不是 TypeScript AST 分析器。它主要识别静态相对路径导入与部分关键 API/类型名称；不完整覆盖间接依赖、循环依赖、运行时依赖、所有动态导入形式或字符串/注释中的误匹配。当前 `tsconfig` 未配置路径别名；未来引入别名或新的模块加载方式时，应同步增强检查器。CI 检查是关键边界的防回退网，不是形式化架构证明。
- **自动化：** 阶段 7.5/Nestor 修复对应代码提交及文档提交的 Push 工作流均通过；PR #7 的 Web 与 VAD 检查也通过。主测试 163/163、VAD 42/42、架构检查、TypeScript、生产构建和 Docker 推送已有阶段验证记录。
- **设备与遗留：** Nestor 初始化修复后，用户确认连接正常并可正常交流；7.4 专项设备回归仍为部分覆盖。连续交流偶发 ASR 排队/识别后未自动发送继续独立追踪，不定性为 ASR 服务端拥堵。

**阶段结论：** 阶段 7.1–7.6 架构治理完成并封存。后续阶段应以真实替换验证为目标，而不是继续无目的地拆文件或增加抽象。未修改 `main`、未合并 PR #7、未发布 Release。

## 13. 分支与发布约定

- `main` 是稳定主线；本文件记录的功能不代表已经进入 main。
- 功能分支用于开发和架构治理；未经用户明确授权不合并。
- Draft PR 仅用于审查；不自动合并。
- Tag / Release 可以作为功能分支快照和回滚点；不代表合并。
- 不未经用户授权修改 main、合并 PR 或发布 Release。


### 8.5 AudioInputCapability 第一阶段（历史实现记录）

新增 `src/core/AudioInputCapability.ts`，并将 `audioInput` 纳入平台无关的 `TerminalCapabilities`。核心契约只包含：

- `acquire()`：取得一个音频输入租约，返回平台无关的 `AudioFrameSource` 与幂等 `release()`。
- `getDiagnostics()`：返回不含设备标识的输入状态、AEC/降噪/AGC 和采样率等诊断。
- `configureProcessing()`：在设备约束允许时修改处理选项。
- `dispose()`：释放该能力持有的所有租约。

浏览器实现 `BrowserAudioInputCapability` 将 `MediaStream` 保留在 `src/terminal/browser/`，通过现有唯一 `BrowserMicrophoneSession` acquire/release；帧源停止完成后才释放对应麦克风 lease。工厂仍是物理麦克风资源的最终所有者，终端销毁时先销毁各能力，再强制释放共享会话。

这是早期契约建立时的阶段记录。后续 8.6–8.8 已完成消费者迁移、输入异常生命周期、设备变化通知和显式恢复；当前状态以本文开头摘要为准。跨平台适配、设备枚举/选择 UI 与跨设备验收仍未完成。

### 8.6 AudioInputCapability 第二阶段：消费者迁移

`ContinuousListeningService` 已不再依赖 `BrowserMicrophoneSession`、`MediaStream` 或浏览器帧源工厂。它只依赖核心层 `AudioInputCapability`，通过 `AudioInputLease` 获取 `AudioFrameSource`，并将其交给 `VoiceActivityMonitor` 消费。VAD 算法、Sherpa Gate、KWS帧回调、PCM缓存、端点控制、唤醒授权门控和ASR交接逻辑保持原有职责。

资源释放顺序为：停止 `VoiceActivityMonitor` → 释放输入租约 → 终端能力销毁时释放能力剩余租约 → 浏览器终端工厂最终销毁共享 `BrowserMicrophoneSession`。AEC重配置也迁移到能力接口：读取原设置、停止帧消费、释放租约、配置处理选项、重新获取租约；失败时尝试恢复原设置。

`BrowserAudioDiagnostics` 现在通过 `AudioInputCapability.getDiagnostics()` 读取实际处理状态。浏览器 `MediaStream` 仍仅存在于 `src/terminal/browser` 和浏览器麦克风资源实现中，没有进入核心契约或连续监听服务。

**仍未实现：** 麦克风权限状态查询、设备枚举/选择、意外断开恢复策略，以及Windows/Android终端适配器。这些属于后续独立阶段，不能将当前重构描述为完整设备管理。

### 8.7 AudioInputCapability 第三阶段：输入异常生命周期

`BrowserMicrophoneSession` 对活动音轨注册 `ended` 监听，并通过订阅机制上报异常结束；麦克风申请被拒绝时上报权限拒绝。浏览器适配器将这些事件映射为平台无关的 `AudioInputStateChange`：

- `requesting`
- `live`
- `device-lost`（reason: `track-ended`）
- `permission-denied`
- `unavailable`
- `disposed`

意外结束时，`BrowserAudioInputCapability` 释放所有活动帧源租约；`ContinuousListeningService` 接收状态变化，停止 `VoiceActivityMonitor`、释放租约、清理缓存并进入 stopped。权限拒绝和设备异常通过现有页面状态回调显示，不自动重复申请麦克风，避免权限弹窗循环。用户修复浏览器权限或重新连接设备后，可主动重新开启监听。

浏览器 `MediaStreamTrack.ended` 不能可靠区分设备拔出、系统音频路由变化和权限撤销，因此当前统一报告 `track-ended`，只描述已观察到的事实，不推断具体根因。当前没有自动重试、设备枚举/选择和跨平台恢复策略；这些留待后续阶段设计。

### 8.8 AudioInputCapability 第四阶段：设备变化与显式恢复

`BrowserMicrophoneSession` 监听 `MediaDevices.devicechange`，将其作为设备列表变化提示，不推断当前输入一定丢失，也不枚举或输出设备标识。浏览器适配器发布 `reason: device-change`，保留当前真实输入状态；连续监听不会因普通设备列表变化而误停。

当音轨确实触发 `ended` 时，适配器开始释放旧输入租约，并将后续 `acquire()` 串行等待旧帧源停止及引用计数释放完成后再申请新流，避免旧租约晚释放时误停新流。重新申请只由用户主动开启监听触发，不做后台自动重试或设备自动切换。

申请失败映射为平台无关原因：权限拒绝、设备不存在、设备占用/不可读、配置不支持、未知错误。错误消息不暴露设备 ID 或浏览器异常对象。设备恢复后可重新启动连续监听；设备列表变化本身不会重置唤醒会话或自动改变当前麦克风。

另外，物理麦克风引用计数现在按具体 `MediaStream` 分组；每个消费者释放自己实际取得的流。即使旧流结束后新流已经建立，旧租约的迟到释放也不会减少新流的引用计数或停止新流。终端销毁时每条流只停止一次。

### 8.9 手动录音异常收尾

浏览器手动录音能力订阅 `BrowserMicrophoneSession` 的设备生命周期事件。活动音轨意外结束时，`BrowserAudioInput` 停止 `MediaRecorder`，丢弃本次不完整 Blob chunks，不触发 `onAudioCaptured`，并按该录音实际取得的 MediaStream 释放租约。录音中断通过错误和状态回调反馈；录音状态先完成收尾，再保留 error 状态，避免 UI 短暂回落到 idle。设备列表变化不代表当前音轨失效，因此只提示，不中断录音。dispose 时取消生命周期订阅。

## 阶段 6.5.1 / 6.5.2：控制器生命周期与异步事件边界（2026-12-12，已封存）

### 阶段 6.5.1：控制器销毁边界（已完成）

阶段 6.5.1 已完成代码、自动化和当前设备回归。用户确认连续点击启动、手动录音与 ASR、自主监听唤醒、网页刷新后麦克风重新申请均通过。该结论仅适用于本次实际设备和浏览器。

### 阶段 6.5.2：初始化与迟到事件审查（已完成并封存）

本阶段已完成。以下记录其检查范围、实现内容和验证依据。

- **构造期回调：** SpeechInteraction 先于终端创建；终端工厂可能同步触发的 playback 回调先暂存，等全部依赖装配完成后再处理，避免初始化期间访问尚未赋值的诊断或监听服务。
- **销毁后回调：** 控制器对终端、KWS、连续监听、插话与 ASR 的状态回调增加 disposed 边界；已销毁实例不再更新页面投影或继续处理 PCM。
- **麦克风资源操作：** 手动录音启动/停止作为资源转换单独跟踪。dispose 等待资源转换结束后再释放 terminal；ASR 识别不属于麦克风资源释放，不应阻塞终端销毁。
- **AEC资源操作：** AEC 重配置被跟踪；dispose 等待音轨重配置完成后再销毁连续监听和终端，避免重新申请音轨与释放共享会话交错。
- **语音片段异步链：** WakeWordSessionCoordinator 在等待 KWS flush、唤醒词音频裁剪和 ASR 结果返回后检查 disposed。已经销毁的协调器不得将迟到识别结果交给 BackendAdapter。
- **错误回调：** 销毁后才返回的异步错误不再覆盖当前页面状态。

已补充测试覆盖构造期同步回调、手动 ASR 迟到结果、KWS flush 等待期间销毁、ASR 等待期间销毁、麦克风申请期间销毁及 AEC 重配置期间销毁。

代码验证提交 c58963cb4db4d4b19579827ca6d9cd61bfd74bad：主测试 145/145、VAD 测试 81/81、TypeScript 检查、Vite 生产构建、官方 Sherpa 唤醒词 Token 校验、PR Web/VAD 检查和 Docker 构建/推送均成功。镜像标签 sha-c58963c 与 feature-v0.5.4-speech-gate；digest 为 sha256:8bba762a1a049411b2e1128bfa39273007a372553baeb9819e9fc081e7033a02。此处为阶段中间验证记录；阶段 6.5.2 后续已完成并封存。

真实设备验收：用户于 2026-12-12 使用 sha-c58963c 完成回归并确认全部通过。覆盖手动录音启动期间刷新与麦克风恢复、AEC 切换期间刷新后重新开启自主监听、正常唤醒/提问/等待回答，以及播报期间唤醒打断。阶段 6.5.2 当前设备验收通过；仅适用于本次实际设备和浏览器，不作为跨设备兼容性结论。


## 阶段 6.5 最终职责审查与封存（2026-12-12）

阶段 6.5.1（销毁边界）和 6.5.2（初始化与异步事件边界）均已完成代码、自动化和当前设备真实验收。最终只读审查确认当前职责边界：

- `createBrowserSatelliteAudioDependencies.ts`：浏览器组合根，负责选择具体浏览器实现和工厂。
- `BrowserSatelliteAudioController`：协调注入的能力、处理页面用户动作、维护 Vue 展示投影；不负责创建具体服务，也不持有底层设备资源。
- `TerminalCapabilities`：麦克风输入、手动录音/回放、语音输出资源与生命周期。
- `ContinuousListeningService`：自主监听与 PCM/VAD 采集生命周期。
- `WakeWordProvider`：具体 KWS 引擎能力与生命周期。
- `WakeWordSessionCoordinator`：唤醒授权、语音片段交接和会话超时。
- `SpeechInteraction`：ASR识别、串行处理和识别状态。
- `BrowserAudioDiagnostics` / `BrowserPlaybackInterruptionCoordinator`：分别负责音频诊断/AEC重配置与播报期间插话捕获协调。
- `ConversationController`：后端连接、消息传输与后端事件生命周期。

未发现需要新增通用事件总线或第二个总管家的理由。控制器保留跨能力动作编排属于其明确职责；不再为了减少行数继续拆分。阶段 6.5 整体封存完成。

本阶段不代表跨设备全面兼容，也不启动 0.5.8；PR 仍保持 Draft、未合并，main 未修改，未发布新 Release。


---

## 长期规划：桂芬儿多终端与桌面双足机器人（愿景已确认，尚未实施）

> 本节记录项目长期产品愿景与架构约束，不代表相关硬件、固件、通信协议或机器人功能已经实现。当前开发仍以 Web Satellite 终端可靠性和中枢通信边界为先。

### 总体目标：一个桂芬儿中枢，多种终端身体

桂芬儿应保持一个独立、连续的身份与中枢。Web、Windows、Android，以及未来的 ESP32 桌面机器人，都是桂芬儿可替换、可扩展的终端形态；不应为每种终端复制一套独立人格、记忆、推理或规划系统。

**最高架构原则：终端就是终端，中枢才是大脑。**

- **中枢负责：** 身份、记忆、理解、分析、推理、规划、决策、权限判断，以及决定是否调用某个终端能力。
- **终端负责：** 看、听、说、感知、设备状态采集、指令接收与转发、本地能力执行、执行结果反馈。
- **终端不得越权：** 不因拥有摄像头、麦克风或运动机构，就自行发展一套与桂芬儿中枢竞争的长期记忆、人格、任务规划或高层决策系统。
- **能力可以本地自治，但决策权有边界：** 实时音频处理、设备生命周期、运动闭环和安全保护可在终端本地运行；它们是执行与安全机制，不替代中枢的高层意图决策。

### 未来实体终端：20–30cm 桌面双足机器人

目标形态为一台约 20–30cm 的桌面双足机器人，具备以下能力：

| 能力域 | 目标能力 |
|---|---|
| 移动 | 双足站立、迈步、行走、转向、停止 |
| 头部动作 | 左右转头、上下点头、注视方向 |
| 表情 | 眼睛/面部显示、眨眼、开心、疑惑、思考等状态表达 |
| 手臂 | 抬手、挥手、指向及简单手势 |
| 视觉 | 摄像头采集环境图像，按授权交给中枢理解 |
| 听觉 | 麦克风采集语音与环境声音，按本地隐私门控和授权规则处理 |
| 语言 | 扬声器播放桂芬儿语音，与用户交流 |

以上是目标能力清单，不是已确定的机械自由度、器件型号或最终外观。机械结构、尺寸细节、舵机数量、显示方案和传感器选型须在开源项目审查与可行性验证后决定。

### 机器人终端的职责分层

目标数据与控制路径：

```text
桂芬儿独立中枢
  身份 / 记忆 / 理解 / 分析 / 推理 / 规划 / 决策 / 权限
                  ⇅
       稳定的终端通信与能力契约
                  ⇅
机器人终端适配层（ESP32 等设备控制器）
  设备身份 / 能力声明 / 指令校验 / 状态反馈 / 生命周期
                  ⇅
本地实时控制与安全层
  姿态 / 平衡 / 步态 / 关节限位 / 看门狗 / 急停
                  ⇅
机械与传感器
  关节 / 舵机或电机 / IMU / 摄像头 / 麦克风 / 扬声器 / 显示
```

- ESP32 是优先研究的机器人设备控制器候选，负责设备接入、传感器采集、动作执行协调、状态反馈和本地安全控制。
- ESP32 不应被默认视为必须独自承担所有高层智能与复杂双足运动算法的唯一计算平台。具体是否需要独立运动控制器或更强计算单元，应由自由度、负载、实时性和步态验证结果决定。
- 中枢下发高层动作意图，例如 `look_left`、`wave`、`stand`、`walk_to`、`stop`；不直接下发舵机 PWM、关节电流或底层电机控制序列。
- 平衡、步态闭环、关节限位、过流/过热保护、跌倒检测、通信超时停止和急停必须在机器人本地执行。网络或中枢不可用时，机器人仍须进入可预测的安全状态。
- 行走能力按风险递增验证：机械固定与单关节测试 → 安全限幅 → 站立与姿态检测 → 扶持条件下单步 → 受控转向 → 独立行走。未通过前序验收，不开放更高风险动作。

### 统一终端能力契约的预留方向

未来机器人应实现通用终端能力契约，而不是让 Web Satellite 或中枢直接依赖某一款机器人 SDK、某个 ESP32 型号或某套舵机库。契约候选范围：

- **能力声明：** 设备身份、固件/协议版本、可用能力、能力参数与限制。
- **动作意图：** 具备语义的动作名称、参数、目标、优先级和有效期。
- **任务关联：** requestId / commandId、设备事件 ID、执行状态与结果关联，避免迟到或重复命令造成错误动作。
- **状态反馈：** 空闲、执行中、完成、拒绝、失败、受限、急停等状态；提供必要的传感器摘要和故障原因。
- **取消与安全：** 取消当前动作、停止移动、急停、安全状态报告；安全命令应有明确的优先级和本地保障。
- **权限与隐私：** 摄像头、麦克风、移动和其他高风险能力具备可见状态、授权边界和停止路径。
- **能力降级：** 某个传感器或执行器失效时，单独报告能力不可用，不伪装成功，也不拖垮其他独立能力。

这是一组待设计的契约要求，不应一次性把所有字段提前固化。应先通过真实使用场景确定最小必要接口，再以模拟终端和首个硬件适配器验证。

### Docker / 局域网通信方向

未来运行在 Docker 中的桂芬儿中枢可以通过家庭局域网与 ESP32 通信。典型方式是 ESP32 加入家庭 Wi-Fi，主动连接局域网内可达的消息服务或中枢端点；Docker 网络与 Unraid 网络之间需要按实际部署配置路由和端口可达性。

MQTT 与 WebSocket 可作为候选传输方式，暂不预先锁定。协议层必须考虑设备身份认证、消息关联、顺序、重复投递、超时、断线重连、状态心跳和安全停止。Wi-Fi 负责传递高层意图与状态，不承担高频实时舵机闭环控制；不能把网络延迟作为平衡控制的一部分。

### 开源项目复用策略

优先审查成熟开源机器人项目的机械结构、固件、动作控制、传感器接口、通信协议、仿真和装配文档，再决定复用、适配或仅借鉴。候选项目需逐项检查：

1. 许可证是否允许目标用途、修改和再发布；
2. 机械结构是否适合约 20–30cm 桌面尺寸；
3. 双足稳定性与演示是否有可复现证据，而不只看宣传视频；
4. ESP32 是否承担适合的实时职责，是否需要额外运动控制器；
5. 舵机、电源、峰值电流、散热、重量和结构强度是否可行；
6. 固件、通信接口、校准工具、仿真和维护活跃度；
7. 是否容易把项目改造成“终端执行、中枢决策”，而非把另一套智能体绑定进机器人。

候选仓库只是研究对象，未经代码审查、许可证审查和实物测试，不视为已选型或已适配。

### 建议实施顺序

1. 完成当前 Web Satellite 的语音轮次、消息交付与中枢协议可靠性治理。
2. 继续明确平台无关的终端能力契约，避免将浏览器专属实现误当作所有终端的公共实现。
3. 研究并对比开源桌面双足机器人，形成机械、控制器、供电和许可证评估。
4. 设计最小机器人终端协议，以模拟器验证能力声明、动作意图、状态反馈、取消和急停。
5. 先实现低风险能力：表情、头部动作、手臂动作和传感器反馈。
6. 再逐步验证站立、平衡、单步、转向与行走。
7. 最后将机器人接入桂芬儿中枢，验证多终端身份一致、权限一致和故障隔离。

**当前决策：** 将桌面双足机器人列入桂芬儿长期路线图；暂不启动硬件采购、机器人固件开发或独立机器人代码仓库。先保持终端与中枢边界清晰，并在后续开源项目审查后再确定硬件路线。
