# 桂芬儿 Web Satellite

桂芬儿的独立多模态交互终端。当前以 Vue 3 网页卫星作为第一个终端形态，逐步建设可复用的听觉、语音、视觉和设备能力。

**长期目标：电脑、手机、Windows、Android、ESP32 等设备都只是桂芬儿可替换的终端；身份、记忆、推理、规划和决策属于独立核心中枢，不绑定 Nestor、某个模型或某一种终端。**

## 项目原则

- 终端负责采集、播放、感知和设备交互；核心中枢负责身份、记忆、理解、推理、规划、权限与决策。
- ASR、TTS、KWS、VAD、平台硬件和后台中枢都必须有清晰边界，不能把业务逻辑写死在供应商或 SDK 中。
- 本地优先感知、按需上传；未唤醒时不把持续环境音上传 ASR。
- 监听、摄像头、记忆保存和工具执行必须由用户掌握权限，并有可见状态与撤销路径。
- 先可靠，再强大；代码实现、自动化检查、真实设备验收、合并 main 和 Release 发布分别记录。
- 不为抽象而抽象；但任何新功能都不得让终端、能力或桂芬儿身份与某个具体实现形成不可拆分的依赖。

## 当前版本与状态（2026-12-12）

本分支以 v0.5.6 Release 为历史基线，已完成 v0.5.7-A/B/C 相关开发。v0.5.7-C 三阶段均已在当前用户测试设备完成验收；ASR 串行队列和会话计时保护也已完成当前设备回归。当前稳定备份提交为：

`8342725a3157cca3004fbd6b9f170fbd8e9bfbb8`

- 稳定备份分支：`backup/v0.5.7-c-stable-2026-12-12`
- 开发分支：`feature/v0.5.4-speech-gate`
- Draft PR：[#7](https://github.com/banmuxing/guifen-web-satellite/pull/7)，仍未合并。
- main 尚未包含本分支代码；本次文档封存和后续架构治理均在功能分支进行。
- v0.5.6 Release / Tag 仍指向原始快照 `6f6474decb1bf4c5e2533035efb37206a00c1a24`，没有被改写。
- 稳定备份提交的 CI：Web 检查、VAD 检查和 Docker 构建/推送均成功；对应主测试 71/71、VAD 测试 69/69。
- 功能分支镜像：`ghcr.io/banmuxing/guifen-web-satellite:feature-v0.5.4-speech-gate`。

### 当前架构治理工作（非 Release）

稳定备份之后，功能分支继续进行架构拆分，当前提交：

`ce7064be44b125d209b98e68904c0eb5b56c8eff`

- `App.vue` 从 866 行缩减到约 450 行，页面不再装配音频服务、管理唤醒会话或直接实例化 Nestor。
- `BrowserSatelliteAudioController`：浏览器音频运行时的组合根与协调入口，不再直接承担所有诊断和插话状态。
- `BrowserAudioDiagnostics`：独立负责本地输入电平统计、浏览器实际音轨设置读取和 AEC 对照切换；不保存或上传 PCM。
- `BrowserPlaybackInterruptionCoordinator`：独立管理播报插话状态、TTS 中断触发和插话音频交接；不负责唤醒授权或 ASR 决策。
- `AudioDetectionProviders.ts`：定义平台与算法无关的 KWS、语音活动检测器和人声门控契约。
- `StreamingPcmResampler.ts`：共享音频工具，不再让 VAD 反向依赖 KWS 服务模块。
- `terminal/browser/providers/`：当前浏览器默认 Sherpaw KWS 与 Sherpa Silero VAD 的装配工厂；控制器允许注入替代 Provider。
- `createBrowserTerminalCapabilities`：浏览器终端工厂统一创建并拥有唯一 `BrowserMicrophoneSession`；手动录音和连续监听必须使用该共享会话，禁止各自隐式创建第二条麦克风会话。终端销毁先停止监听消费者，再释放语音/手动录音能力，最后释放共享音轨。
- `WakeWordSessionCoordinator`：平台无关的唤醒授权、片段交接与会话生命周期。
- `ConversationController`：依赖 `BackendAdapter` 契约管理后台连接、消息发送和生命周期；Nestor SDK 通过独立工厂注入。
- 上一轮 `8b11cac` 的自动化：主测试 80/80、VAD 检查 69/69；TypeScript 检查与生产构建成功。
- 上一轮浏览器运行时拆分已通过主测试 91/91、VAD 检查 69/69、TypeScript 检查、Vite 生产构建和 Docker 镜像推送。本轮 KWS/VAD Provider 解耦代码提交 `92dae758` 已通过主测试 92/92、VAD 72/72、TypeScript、生产构建和 Docker 推送。共享麦克风资源所有权代码提交 `ce7064be` 通过主测试 92/92、VAD 72/72、TypeScript、生产构建、Docker 构建/推送以及 PR 事件检查。最新 PCM 帧源解耦代码提交 `d9152c7` 通过主测试 95/95、VAD 75/75、TypeScript、生产构建、Docker 推送和 PR 事件 Web/VAD 检查。
- 这轮属于架构重构，不是新版本 Release；当前设备尚未对本轮 Provider 边界重构后的代码进行真实语音回归，不能直接把 CI 通过视为真实设备验收。
- 稳定回滚锚点仍是 `8342725a3157cca3004fbd6b9f170fbd8e9bfbb8`，未被覆盖。

**验收范围：** v0.5.7-C 的真实设备通过结论仅适用于用户实际测试的设备、浏览器、音量和环境，不代表跨设备全面兼容。AEC 是阶段性正向验证，不代表完整声学回声消除已经通过。

## 当前能力

### 终端连接与交互

- Vue 3 + TypeScript + Vite 网页终端。
- 浏览器设备身份、当前 Nestor Satellite 配对、连接和重连。
- 文字消息收发通过 `BackendAdapter` 契约与具体 Nestor SDK 隔离。
- 当前 Nestor 实现位于 `NestorAdapter`；Nestor 只是当前后台适配器，不是桂芬儿永久核心。

### 本地音频感知与隐私门控

- 用户主动开启自主监听；`BrowserMicrophoneSession` 以引用计数共享麦克风音轨。
- `BrowserAudioFrameSource` 只负责将共享麦克风流转换为连续单声道 PCM 帧；它不申请或释放麦克风音轨。
- 平台无关的 `AudioFrameSource` 契约统一 PCM 帧、采样率和单调时间戳；`VoiceActivityMonitor` 只消费帧并运行 RMS 端点检测。
- `ContinuousListeningService` 负责候选片段、预缓存、音频边界和插话捕获，不再直接创建 AudioContext 或读取 MediaStream 音频帧。
- RMS VAD 只负责声音候选与片段边界；Sherpa Silero 负责本地人声活动确认。
- Sherpaw KWS 独立接收麦克风 PCM，识别唤醒词“桂芬儿”，不受 Silero 前置门控。
- 未唤醒的环境声音留在本地，不上传 ASR。
- 唤醒词与指令同段时，按 KWS 时间戳在本地裁剪唤醒词，再提交指令音频。
- 本地模型使用浏览器 IndexedDB 缓存（缓存可用时）。

### 连续对话、插话与语音输出

- 唤醒后建立 30 秒连续交流会话；只有本地有效人声刷新用户活动时间。
- ASR 排队/识别、中枢等待和助手播报不被误计为用户空闲时间；助手活动只延长已有会话，不创建新会话。
- 有效唤醒会话内采用 Sherpa 语音证据驱动端点：已确认人声后 2200ms 无新的人声活动才结束；未确认候选噪声使用 650ms 短端点。
- ASR 任务通过 `SerialTaskQueue` 串行执行，前一任务失败不阻塞后续任务。
- TTS 使用 Provider / Manager；当前默认 Edge-TTS。播放、队列、取消合成和打断由 `SpeechOutput` 管理。
- 播报期间 KWS、RMS 和 Sherpa 继续本地运行；用户人声达到确认条件后可打断 TTS、清空旧播报队列并保留有界插话音频。
- 插话缓存仅存在浏览器内存，预缓存最多 4 帧、单段上限 20 秒；未通过唤醒授权的音频不会上传 ASR。
- 手动录音、回放和下载仍保留，并与自主监听共享麦克风资源管理。

### KWS / VAD Provider 边界

- `WakeWordProvider` 定义启动、停止、PCM 输入、队列刷新、状态和唤醒采样位置等契约。
- `SpeechPresenceDetector` 定义 16 kHz PCM 人声活动检测契约；`SpeechPresenceGate` 定义连续监听所需的片段级门控契约。
- `WakeWordService` 仍是当前 Sherpaw 实现；`SherpaSpeechPresenceDetector` 仍是当前 Silero 实现。
- 浏览器默认实现通过 `src/terminal/browser/providers/` 工厂装配；`BrowserSatelliteAudioController` 可注入替代 Provider，不直接绑定具体引擎类。
- 这一步只完成依赖边界和注入点，不代表已经提供用户可见的运行时切换界面，也不代表已完成另一套 KWS/VAD 引擎。

### AEC 诊断

- 可读取浏览器实际应用的 AEC、降噪、自动增益、采样率和声道设置。
- 可在自主监听期间重新申请音轨进行 AEC 开/关对照。
- 本地输入 dBFS 只是浏览器处理后音频强度，不是 ERLE，也不能直接代表 AEC 消除量。
- 手机和笔记本观察到正向迹象；台式机蓝牙音响链路结果波动。完整 AEC 与跨设备验收仍未完成。

## 当前设备验收记录

注意：Provider 边界重构后的真实设备回归尚未完成。

v0.5.7-C 三阶段在当前用户测试设备上的结果：

1. **播报期间本地人声观察：** 静默播报与键盘/敲击噪声未触发候选确认；用户普通说话与连续说话通过 Sherpa 确认。
2. **播报期间插话与打断：** 静默播报不误打断；普通插话、唤醒词加指令可打断并进入识别；旧 TTS 队列被清空。
3. **有效会话内自然接续：** 1–2 秒思考停顿、连续交流、噪声干扰及停顿后继续说话的用户回归测试 1、2、3、4 完整通过。
4. **ASR 串行排队：** 原“上一段语音仍在识别”拒绝错误已改为串行排队；用户完成连续交流回归。
5. **会话计时：** 用户有效交流与助手处理/播报期间的计时保护已修正并完成当前设备回归。

这些结果是当前设备验收，不是对所有设备、浏览器、蓝牙链路和声学环境的承诺。Sherpa VAD 只判断语音活动，不识别说话者身份。

## 当前明确未完成

- 跨设备、跨浏览器的完整实时双工和系统性 AEC 验收。
- 说话者识别、声纹和身份授权。
- 摄像头、图片理解、屏幕感知和传感器输入。
- Windows 原生、Android、ESP32 等独立终端。
- 第二套 KWS / VAD 引擎和运行时切换 UI；目前完成的是 Provider 契约与注入点，默认仍为 Sherpaw/Sherpa。
- ASR / TTS 的运行时配置切换与健康检查；当前工厂仍选择固定默认 Provider。
- 基础 `AudioFrameSource` 帧流契约与浏览器 `BrowserAudioFrameSource` 适配器已实现；更完整的 `AudioInputCapability` 设备授权、路由、设备状态和跨平台资源生命周期契约仍待设计。
- `App.vue` 已退回页面展示与用户交互入口；浏览器音频服务装配由 `BrowserSatelliteAudioController` 协调，唤醒会话由 `WakeWordSessionCoordinator` 管理，后台连接由 `ConversationController` 管理。AEC 诊断与播报插话交接已进一步拆成独立模块；`BrowserMicrophoneSession` 也增加异步申请与 dispose 竞争保护，旧请求完成时会自行停止过期音轨，不能覆盖新请求。
- 麦克风申请与销毁的 generation 保护及两项自动化竞态测试已实现；浏览器真实生命周期、音轨意外 ended 和 ASR 队列背压仍需专门验证。
- Nestor 之外的中枢适配器和迁移验证。
- 独立身份、长期记忆、规划、权限策略和工具执行系统。

## 目标架构与当前实现边界

目标结构：

```text
Web / Windows / Android / ESP32 等终端
                 ⇅
平台终端能力适配（采集 / 播放 / 摄像头 / 传感器）
                 ⇅
可替换感知与表达能力（KWS / VAD / ASR / TTS / 视觉）
                 ⇅
终端控制与会话协调层
                 ⇅
BackendAdapter（稳定的中枢通信契约）
                 ⇅
桂芬儿独立核心（身份 / 记忆 / 理解 / 推理 / 规划 / 权限）
                 ⇅
任务执行层（MCP / 工具 / 自动化 / 结果验证）
```

**当前实现并未完全达到目标架构。** `BackendAdapter` 已隔离 Nestor；ASR/TTS 有 Provider / Manager，但默认 Provider 仍由工厂固定选择；KWS/VAD 已形成第一层 Provider 契约；终端通用接口目前覆盖语音输出与手动录音，浏览器扩展由终端工厂统一拥有共享麦克风会话。`BrowserSatelliteAudioController` 是浏览器平台运行时，不是跨平台终端契约；`App.vue` 仍保留聊天消息与 Nestor 连接协调。

## 主要代码边界（现状）

| 路径 | 当前职责 | 后续治理方向 |
|---|---|---|
| `src/core/` | 中枢通信和部分终端能力契约 | 明确完整、平台无关的终端能力接口 |
| `src/terminal/browser/` | 浏览器麦克风、播放与 `BrowserSatelliteAudioController` 音频运行时 | 保持浏览器实现；未来由平台无关终端契约约束 |
| `src/services/audio/` | 共享麦克风与音频诊断 | 补强异步申请、销毁和资源租约边界 |
| `src/services/vad/` | RMS、Sherpa 人声门控、连续监听和插话缓存 | 逐步隔离 VAD Provider 与会话策略 |
| `src/services/wake-word/` | KWS、唤醒授权、会话生命周期 | 隔离 KWS 引擎实现 |
| `src/services/asr/` | ASR Provider / Manager | 配置化选择、超时、取消与背压 |
| `src/services/tts/` | TTS Provider / Manager、播放与队列 | 配置化 Provider 与平台播放边界 |
| `src/interaction/` | ASR 交互、串行队列、`WakeWordSessionCoordinator`、`ConversationController` | 保持平台无关；协调语音会话和中枢消息契约 |
| `src/adapters/nestor/` | Nestor SDK 适配与适配器工厂 | 保持 SDK 依赖仅存在于该目录 |
| `src/App.vue` | Vue 页面、状态绑定、聊天展示和用户操作转发 | 只保留展示与交互入口，不放业务状态机或平台服务装配 |

## 架构治理顺序

本分支接下来的工作不是立即进入新功能版本，而是先做架构治理：

1. 完成 v0.5.7-C 与当前稳定提交的文档封存。
2. 已将浏览器音频服务装配、麦克风/VAD/KWS/ASR/TTS 协调和资源生命周期迁入 `BrowserSatelliteAudioController`；将唤醒授权、片段交接和会话计时迁入 `WakeWordSessionCoordinator`。
3. KWS / VAD Provider 契约与浏览器工厂注入已完成第一阶段；当前 Sherpaw/Sherpa 仍是默认实现。
4. 浏览器终端工厂统一拥有共享麦克风会话，手动录音与自主监听必须注入同一会话；终端销毁按消费者停止、终端资源释放的顺序执行。
5. `AudioFrameSource` 已建立平台无关 PCM 帧契约；浏览器采集与 VAD 消费已拆分。下一步补齐完整 `AudioInputCapability` 设备生命周期和授权语义。
6. 为 ASR 队列增加可观测的排队状态与背压策略，并补齐音轨意外 ended、资源压力和跨设备回归。
7. 每次重构都执行测试、类型检查、生产构建和必要的真实设备回归。

不为了减少 `App.vue` 行数而把它拆成一堆仍互相依赖的文件。重构的验收标准是依赖方向清晰、业务逻辑可测试、平台可替换、行为不回退。

## Docker 镜像与部署

稳定主线镜像：

```text
ghcr.io/banmuxing/guifen-web-satellite:latest
```

v0.5.6 历史 Release 镜像：

```text
ghcr.io/banmuxing/guifen-web-satellite:v0.5.6
```

功能分支镜像：

```text
ghcr.io/banmuxing/guifen-web-satellite:feature-v0.5.4-speech-gate
```

使用开发镜像前，应确认其对应分支和提交。镜像构建成功不代表真实设备验收，也不代表已进入 main。

## 本地开发

```bash
npm install
npm run build
npm run dev
```

## 版本与分支约定

- `main`：稳定主线。
- 功能分支：开发、验证和架构治理；未经用户明确授权不合并。
- Draft PR：审查与追踪，不代表合并。
- Tag / Release：可指向功能分支提交作为回滚快照；发布不代表合并。
- Docker 镜像、CI、真实设备验收和 main 合并必须分别记录。
- 不未经用户授权修改 main、合并 PR 或发布 Release。

## 历史记录索引

- v0.5.7-B：浏览器音频处理诊断与 AEC 开关对照；当前只有阶段性正向观察，完整 AEC 未验收。
- v0.5.7-C：播报期间本地人声检测、TTS 打断与插话捕获、有效会话内 Sherpa 证据端点；当前设备三阶段验收通过。
- 2026-12-12：ASR 识别任务改为串行排队，避免上一段识别期间拒绝后续有效片段。
- 2026-12-12：会话空闲计时在有效人声、助手处理和播报期间的保护完成当前设备回归。
- 稳定备份：`8342725a3157cca3004fbd6b9f170fbd8e9bfbb8`，分支 `backup/v0.5.7-c-stable-2026-12-12`。

## License

MIT


## AudioInputCapability（架构迁移中）

当前开发分支已在 `src/core/AudioInputCapability.ts` 建立平台无关的音频输入契约，并将其纳入 `TerminalCapabilities`。契约只暴露 PCM 帧租约、处理设置、诊断状态和释放生命周期，不暴露 `MediaStream`、`MediaStreamTrack` 或 `AudioContext`。

浏览器适配器 `BrowserAudioInputCapability` 复用终端工厂创建的唯一 `BrowserMicrophoneSession`，每次 acquire 创建独立帧源租约；释放时先停止帧源，再释放共享麦克风 lease。手动录音仍复用同一个共享会话。

**迁移状态：第一步完成，消费者迁移尚未完成。** 当前 `ContinuousListeningService` 仍通过浏览器组合层传入共享麦克风会话和帧源工厂；下一步将它迁移到 `AudioInputCapability.acquire()`，并统一 AEC 重配置与诊断入口。当前不能将其描述为完整跨平台设备管理：权限状态查询、设备枚举/选择、设备意外断开恢复仍待设计和实现。

### AudioInputCapability 第二阶段：语音消费者迁移

连续监听服务已从浏览器专用 `BrowserMicrophoneSession` / `MediaStream` / 帧源工厂迁移到平台无关的 `AudioInputCapability`：

- `ContinuousListeningService` 通过 `audioInput.acquire()` 获得 `AudioInputLease`。
- `VoiceActivityMonitor` 只消费租约提供的 `AudioFrameSource`。
- 停止监听时先停止 VAD 帧消费，再释放输入租约。
- AEC 重配置通过能力接口读取实际诊断、释放租约、配置处理选项并重新申请租约；失败时尝试恢复原设置。
- `BrowserAudioDiagnostics` 通过 `AudioInputCapability.getDiagnostics()` 读取状态，不再直接访问浏览器麦克风会话。
- 浏览器终端组合根负责注入浏览器 PCM 帧源；语音服务不再引用 `MediaStream`、`navigator`、`window` 或 `BrowserMicrophoneSession`。

当前浏览器手动录音能力仍与自主监听共享同一个终端麦克风资源所有者。设备权限查询、枚举/选择、意外断开恢复策略仍未实现；跨平台适配器尚未开发。

### AudioInputCapability 第三阶段：输入异常生命周期

浏览器麦克风资源层现在监听活动音轨的 `ended` 事件，并通过平台无关的生命周期订阅通知上层：

- `requesting`：正在申请输入。
- `live`：输入已建立。
- `device-lost`：音轨意外结束，可能是设备拔出、系统音频路由变化或权限撤销。
- `permission-denied`：浏览器拒绝麦克风权限申请。
- `unavailable` / `disposed`：输入不可用或能力已释放。

设备音轨意外结束时，能力适配器会停止并释放所有 PCM 帧租约；连续监听收到异常状态后停止 VAD、清理缓存并进入 stopped，页面显示可理解的错误信息。权限拒绝不会自动反复弹窗，用户恢复网站权限后可主动重新开启监听。

浏览器通常不会通过 `ended` 事件精确说明设备拔出与权限撤销的具体原因，因此统一报告 `track-ended`，不猜测根因。当前没有自动重试、设备枚举或设备选择；这些仍是后续阶段。

### AudioInputCapability 第四阶段：设备变化与显式恢复

浏览器麦克风会话额外监听 `mediaDevices.devicechange`。该事件只说明系统音频设备列表发生变化，不代表当前麦克风一定断开，因此只发布 `device-change` 通知，不自动切换设备、不枚举或暴露设备标识，也不自动弹出权限申请。

设备异常后的重新申请通过用户再次开启监听触发。浏览器适配器会先等待旧音轨的所有 PCM 帧租约完成停止与释放，再申请新输入，避免旧租约的引用计数误释放新音轨。常见申请错误已归一化为权限拒绝、设备不存在、设备占用/不可读、配置不支持和未知错误。

本阶段仍不实现自动切换设备、后台自动重试或设备选择 UI；用户仍掌握重新授权和恢复时机。

另外，物理麦克风引用计数现在按具体 `MediaStream` 分组；每个消费者释放自己实际取得的流。即使旧流结束后新流已经建立，旧租约的迟到释放也不会减少新流的引用计数或停止新流。终端销毁时每条流只停止一次。

### 手动录音异常收尾

手动录音现在订阅同一麦克风会话的生命周期事件。活动音轨意外结束时，MediaRecorder 会被停止，当前不完整录音块被丢弃，不会作为有效录音交给 ASR；麦克风租约会按原始 MediaStream 释放，页面状态回报录音中断。设备列表变化只提示，不会中止仍然有效的录音。组件销毁时解除订阅。