# 桂芬儿 Web Satellite

桂芬儿的独立交互终端项目。当前以 Vue 3 网页卫星作为第一个终端形态，逐步建设可复用的听觉、语音、视觉和设备能力。

**长期目标：同一套终端能力标准，适配电脑、手机、ESP32 和其他智能设备；中枢、ASR、TTS 均可替换。**

## 项目原则

- 桂芬儿终端负责采集、播放、感知和设备交互。
- ASR、TTS 是可替换的服务，不绑定单一供应商。
- Nestor 当前作为后台中枢适配器，不是终端核心依赖。
- 终端能力接口与具体硬件、平台实现分离。
- 每个阶段保持可运行、可验证、可回退。

## 当前能力

- Vue 3 + TypeScript + Vite 网页终端。
- 浏览器设备身份与 Nestor Satellite 配对、连接和重连。
- 文字消息收发。
- 浏览器麦克风录音、录音回放和下载。
- ASR Provider / Manager 架构；当前默认接入本地 Faster-Whisper 兼容接口。
- TTS Provider / Manager 架构；当前默认接入 Edge-TTS。
- 识别成功后自动发送；后台不可用或上一条消息仍在等待回复时，识别文字保留在输入框。
- 录音、识别、发送和等待回复状态展示。
- Docker 部署与 GitHub Actions 自动构建。

## 当前尚未实现

- 持续监听、唤醒词、自动 VAD 结束录音和语音打断。
- 其他云端 ASR / TTS Provider 的实际接入。
- 摄像头、图片理解和屏幕感知。
- 手机原生终端、ESP32 终端和跨终端设备管理。
- 与 Nestor 之外的中枢适配器。

## 架构

```text
终端平台
  浏览器 / Windows / Android / iOS / ESP32
        |
        v
桂芬儿终端能力
  音频输入 / ASR / TTS / 视觉 / 传感器 / 设备操作
        |
        v
中枢适配层
  Nestor Adapter / Future Backend Adapter
        |
        v
AI 中枢
  大模型 / 记忆 / 推理 / 规划 / 工具
```

### ASR

ASR 统一契约位于 `src/services/asr/ASRProvider.ts`，由 `ASRManager` 注册和选择 Provider。

当前默认 Provider：

- `FasterWhisperProvider`：通过 `/asr/v1/audio/transcriptions` 调用当前部署的本地 Faster-Whisper 服务。
- `OpenAICompatibleASRProvider`：通用兼容接口实现，可作为后续兼容服务的基础。

需要 API Key 的云端服务应通过安全的服务端代理接入，不要把密钥写进浏览器代码。

### TTS

TTS 统一契约位于 `src/services/tts/TTSProvider.ts`，由 `TTSManager` 管理 Provider。

当前默认 Provider 是 `EdgeTtsClient`。浏览器音频播放和队列由 `SpeechOutput` 管理，不直接依赖 Edge-TTS 的实现。

### 终端与中枢边界

- `TerminalCapabilities` 描述终端本地能力。
- `BrowserAudioInput` 实现浏览器麦克风采集和录音回放。
- `SpeechInteraction` 管理语音识别流程和交互状态。
- `BackendAdapter` 定义终端与中枢之间的通信契约。
- `NestorAdapter` 负责将统一通信契约适配到 Nestor SDK。

更多设计说明见 [docs/architecture.md](docs/architecture.md)。

## Docker 镜像

正式主分支镜像：

```text
ghcr.io/banmuxing/guifen-web-satellite:latest
```

开发分支验证镜像：

```text
ghcr.io/banmuxing/guifen-web-satellite:architecture-refactor
```

开发中的功能请先使用开发分支镜像验证，不要把开发镜像当作正式稳定版。

## Unraid 部署

使用 Compose Manager 创建项目，粘贴仓库中的 `compose.yaml`。

部署后访问：

```text
http://UNRAID-IP:8088
```

当前 Nginx 通过内部代理路径访问 ASR 和 TTS 服务。具体服务地址应按部署环境配置。

## 本地开发

安装依赖：

```bash
npm install
```

启动开发服务器：

```bash
npm run dev
```

执行 TypeScript 检查和生产构建：

```bash
npm run build
```

GitHub Actions 会在推送到 `main` 或 `architecture/refactor` 时执行验证和 Docker 镜像构建。

## 版本路线

| 版本 | 阶段 | 目标 |
|---|---|---|
| v0.3.5 | 基础语音交互版 | 文字、手动录音、本地 ASR、Edge-TTS |
| v0.4.0 | 听觉交互增强版 | ASR/TTS 可插拔、语音流程与状态管理、短语音优化 |
| v0.5.0 | 自主交互版 | 持续监听、唤醒词、VAD、语音打断 |
| v0.6.0 | 多模态感知版 | 摄像头、图片、屏幕与环境感知 |
| v1.0.0 | 终端完全体 | 多平台、多服务、多中枢与统一终端能力体系 |

## License

MIT
