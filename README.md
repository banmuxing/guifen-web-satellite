# 桂芬儿 Web Satellite

桂芬儿的独立多模态交互终端。当前以 Vue 3 网页卫星作为第一个终端形态，逐步建设可复用的听觉、语音、视觉和设备能力。

**长期目标：让电脑、手机、ESP32 等设备成为桂芬儿可替换的终端；身份、记忆、推理与决策属于独立核心中枢，不绑定 Nestor、某个模型或某一种终端。**

## 项目原则

- 终端负责采集、播放、感知和设备交互；核心中枢负责理解、记忆、推理、规划与决策。
- ASR、TTS、唤醒引擎、VAD 和后台中枢均通过边界清晰的接口隔离，避免绑定单一供应商。
- 本地优先完成唤醒与环境声音筛选；未唤醒时不把持续环境音上传到 ASR。
- 用户主动开启监听，并能明确看到状态、关闭监听和管理权限。
- 每项能力都要区分代码实现、自动化检查、真实设备验收和进入稳定主线的状态。
- Nestor 当前只是后台适配器，不是桂芬儿永久不可替换的核心。

## 当前版本与状态

当前功能分支以 v0.5.6 Release 为基线，已推进 v0.5.7-A 播报状态协调与唤醒词打断验证；本分支新增代码尚未发布 Release，也未进入 `main`。下方 v0.5.6 Release 链接仍指向原始快照。

- Release：[`v0.5.6`](https://github.com/banmuxing/guifen-web-satellite/releases/tag/v0.5.6)
- Tag 对应提交：`6f6474decb1bf4c5e2533035efb37206a00c1a24`
- 关联 Draft PR：[#7](https://github.com/banmuxing/guifen-web-satellite/pull/7)，尚未合并。
- 开发镜像：`ghcr.io/banmuxing/guifen-web-satellite:v0.5.6`
- Release、镜像发布、PR 合并和真实设备验收是不同状态，不能互相替代。

## 当前能力（v0.5.6 开发分支）

### 终端与连接

- Vue 3 + TypeScript + Vite 网页终端。
- 浏览器设备身份、Nestor Satellite 配对、连接与重连。
- 文字消息收发；后台消息协议通过 `BackendAdapter` 隔离。
- `NestorAdapter` 将统一中枢通信契约适配到当前 Nestor SDK。

### 音频采集与本地感知

- 用户主动开启自主监听；通过共享的 `BrowserMicrophoneSession` 管理麦克风音轨。
- `ContinuousListeningService` 复用该音轨进行本地 PCM 采样、候选语音分段与缓存。
- RMS VAD 只负责发现声音候选片段和划分边界，不负责最终判断是否为人声。
- 本地 Sherpa Silero VAD 对候选片段进行人声存在性确认。
- 本地 Sherpa KWS 独立接收麦克风 PCM，识别唤醒词“桂芬儿”；KWS 不被 Sherpa Silero VAD 前置门控。
- 未唤醒的环境声音只在本地处理，不上传 ASR。
- 唤醒词与指令出现在同一片段时，使用 KWS 时间戳在本地裁剪唤醒词，再将指令音频交给 ASR。
- 唤醒词本身不会作为指令上传 ASR；只有唤醒词时，延迟发送事件，由中枢决定是否自然回应。
- 本地模型使用浏览器 IndexedDB 缓存；刷新页面后不必每次重新下载模型（缓存可用时）。

### 连续对话与语音输出

- 唤醒后建立 30 秒连续交流会话。
- 只有本地确认的有效人声才刷新空闲计时；键盘、敲击等噪声不会续期。
- ASR、等待中枢回复和 TTS 播报期间不会因为用户空闲计时而提前退出；播报结束后重新开始完整空闲窗口。
- TTS 使用 Provider / Manager 架构；当前默认接入 Edge-TTS。
- `SpeechOutput` 管理音频播放、队列和中断；检测到唤醒词时可触发当前播报中断。
- v0.5.7-A 将 TTS 整体任务状态与扬声器实际播放状态分离：网络合成/解码等待期间继续运行本地 VAD 与人声门控；真正播放期间暂时暂停人声片段处理，KWS 仍持续运行。
- 实际播放状态通过终端能力回调单独暴露，为后续回声处理和自然语言插话检测建立边界。
- **真实设备验收（2026-12-11）：** 用户验证了播报期间说“桂芬儿”可立即停止当前 TTS；“桂芬儿 + 新问题”可打断并回答新问题；先说“桂芬儿”打断、再说“你继续”，中枢能够依据原对话上下文生成承接内容。该“继续”属于语义级续答/重新生成，不是从原音频停止位置断点续播。

### 手动语音交互

- 浏览器手动录音、回放和下载。
- ASR Provider / Manager 架构；当前默认接入 Faster-Whisper 兼容接口。
- 识别成功后自动发送；后台不可用或上一条消息仍在等待回复时，识别文字保留在输入框。
- 录音、识别、发送和等待回复状态展示。

## 当前明确未完成的能力

以下事项不能因为已有基础实现而标记为完成：

- 真正完整的实时双工语音交互。
- TTS 播报期间对任意用户语音的可靠检测与无缝打断。
- 完整 AEC（声学回声消除）和复杂扬声器/麦克风环境下的回声处理。
- 面向桌面、手机、不同麦克风和不同声学环境的系统性真实设备验收。
- 声纹识别、说话人身份授权。
- 摄像头、图片理解、屏幕感知和传感器输入。
- Windows 原生、Android、ESP32 等独立终端。
- Nestor 之外的中枢适配器及完整中枢迁移验证。
- 独立于当前中枢的长期记忆、身份档案和任务执行系统。

**重要边界：** v0.5.7-A 只在 TTS 合成等待期间保持人声门控工作；扬声器实际播放期间仍暂停普通人声片段处理，同时让本地 KWS 继续工作。真实设备已验证通过唤醒词打断、打断后直接提出新问题，以及要求中枢语义续答；这不等于已经实现完整双工或 AEC，也不能据此宣称不带唤醒词的任意自然插话都能被可靠识别。

## 架构

```text
浏览器 / 未来 Windows、Android、ESP32 终端
                 ⇅
终端能力与平台适配
                 ⇅
音频采集 / 本地唤醒 / VAD / ASR / TTS / 视觉
                 ⇅
BackendAdapter（中枢通信契约）
                 ⇅
NestorAdapter（当前可替换实现）
                 ⇅
桂芬儿核心中枢：身份 / 记忆 / 推理 / 规划 / 权限
                 ⇅
任务执行：MCP / 工具 / 自动化 / 结果验证
```

### 主要代码边界

| 目录 | 职责 |
|---|---|
| `src/core/` | 定义中枢通信与终端能力契约 |
| `src/terminal/browser/` | 浏览器终端能力实现 |
| `src/services/audio/` | 麦克风共享会话与音频基础能力 |
| `src/services/vad/` | RMS 候选分段、本地人声门控与连续监听 |
| `src/services/wake-word/` | 本地唤醒词识别、唤醒会话门控和唤醒反馈判断 |
| `src/services/asr/` | 可替换 ASR Provider 与 Manager |
| `src/services/tts/` | 可替换 TTS Provider、播放与队列管理 |
| `src/interaction/` | 语音识别交互流程 |
| `src/adapters/nestor/` | Nestor SDK 与统一中枢契约之间的适配 |

详细数据流与模块职责见 [docs/architecture.md](docs/architecture.md)，本地 VAD 与唤醒门控见 [src/services/vad/README.md](src/services/vad/README.md)。

## Docker 镜像

稳定主线镜像：

```text
ghcr.io/banmuxing/guifen-web-satellite:latest
```

v0.5.6 开发快照镜像：

```text
ghcr.io/banmuxing/guifen-web-satellite:v0.5.6
```

功能分支镜像：

```text
ghcr.io/banmuxing/guifen-web-satellite:feature-v0.5.4-speech-gate
```

使用开发快照或功能分支镜像前，应确认其对应版本和部署配置。不要把开发镜像误当作 main 稳定主线镜像。

## Unraid 部署

使用 Compose Manager 创建项目，使用仓库中的 `compose.yaml`，并按实际部署环境配置端口和服务地址。

当前 Nginx 通过同源代理路径访问 ASR 和 TTS 服务。不要把示例 IP、端口或某个中枢地址写成终端架构的固定依赖。

## 本地开发

安装依赖：

```bash
npm install
```

启动开发服务器：

```bash
npm run dev
```

执行生产构建与 TypeScript 检查：

```bash
npm run build
```

## 版本与分支策略

- `main`：稳定主线。
- 功能分支：开发和验证新能力；未经用户明确授权，不自动合并。
- Draft PR：用于审查、讨论和记录，不代表合并。
- Tag / Release：可以单独指向开发分支提交，用于阶段备份、复现和回滚；发布 Release 不代表 PR 合并。
- Docker 镜像：按工作流生成对应分支或 Tag 的镜像；镜像构建成功不代表真实设备验收完成。
- 文档必须明确标记当前描述的是哪个分支、哪个版本，以及是否进入 main。

## 后续路线

| 阶段 | 重点 |
|---|---|
| v0.5.x | 完成本地唤醒、语音门控、连续会话、稳定语音交互；继续攻克双工、AEC 与打断 |
| 后续架构整理 | 在语音链路稳定后，逐步明确 SatelliteController 和终端能力接口，不为抽象而抽象 |
| v0.6.x | 视觉、图片、屏幕与其他环境感知 |
| 后续核心中枢 | 独立身份、长期记忆、权限、规划与工具执行 |
| 多端阶段 | Windows、Android、ESP32 等终端共享统一能力契约 |

## License

MIT


## v0.5.7-B 开发记录（进行中）

B 阶段第一步已加入浏览器麦克风音频处理诊断：自主监听开启后，页面读取当前音轨实际应用的 `getSettings()` 设置，并显示 AEC、降噪和自动增益的状态；不读取或展示设备 ID 等隐私标识。现有 `echoCancellation`、`noiseSuppression`、`autoGainControl` 请求保持不变。

**当前边界：** 浏览器报告某项处理已开启，只能证明音轨设置状态，不能证明实际声学回声已被充分消除。播报期间普通 RMS 候选片段后续处理和 Sherpa 人声门控仍按 A 阶段策略暂停；播放期间的回声/人声诊断与安全的诊断旁路仍待实现。B 尚未完成，也尚未进行真实设备验收。
