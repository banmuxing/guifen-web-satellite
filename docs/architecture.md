# 桂芬儿终端架构说明

## 设计目标

桂芬儿是独立的多平台交互终端。网页只是当前第一个运行形态。终端负责感官输入、语音输出和设备能力；AI 中枢负责理解、记忆、推理、规划与工具调用。

设计时避免让终端绑定某个 ASR、TTS、硬件平台或后台中枢。

## 分层

### 1. 平台与硬件层

提供操作系统和设备能力：

- 浏览器：Web Audio、MediaRecorder、摄像头、页面生命周期。
- Windows / macOS / Linux：原生音频、摄像头、系统集成。
- Android / iOS：移动端音频、摄像头、通知和后台能力。
- ESP32：麦克风、扬声器、按键、显示屏和传感器。

不同平台可以有不同实现，但应遵守相同的终端能力契约。ESP32 通过网络调用远程 ASR 和 AI 中枢，不在设备上运行大型 Whisper 模型。

### 2. 桂芬儿终端能力层

终端能力包括：

- 音频输入：采集、录音生命周期和音频数据。
- ASR：把音频转换成文本。
- TTS：把文本转换成音频数据。
- 音频输出：播放音频和管理播放队列。
- 视觉：摄像头、图片和屏幕内容。
- 感知与行动：传感器、按键、设备控制等。

能力接口描述“能做什么”，平台适配器负责“在当前设备上如何做”。

### 3. 中枢适配层

`BackendAdapter` 定义桂芬儿终端与 AI 中枢的通信边界。当前 `NestorAdapter` 是一个具体实现。

未来增加新的中枢时，新增 Adapter，不应要求重写录音、ASR、TTS 或视觉模块。

### 4. AI 中枢层

负责语言理解、上下文、长期记忆、推理、规划、工具调用和行动决策。中枢可以是 Nestor、其他自建服务或云端服务。

## ASR Provider

ASR 模块位于 `src/services/asr/`。

- `ASRProvider`：统一识别请求与结果。
- `ASRManager`：注册 Provider、选择默认 Provider、统一发起识别。
- `OpenAICompatibleASRProvider`：调用兼容 OpenAI Audio Transcriptions 格式的接口。
- `FasterWhisperProvider`：当前本地 Faster-Whisper 服务适配器。

增加云端 ASR 时，优先新增独立 Provider。若服务需要密钥，应通过服务端代理保存密钥，不能把密钥写入前端代码或浏览器可见配置。

当前默认端点是同源代理路径 `/asr/v1/audio/transcriptions`。部署环境由 Nginx 将该路径转发到实际 ASR 服务。

## TTS Provider

TTS 模块位于 `src/services/tts/`。

- `TTSProvider`：统一文本合成音频数据的契约。
- `TTSManager`：管理 Provider 和默认服务。
- `EdgeTtsClient`：当前 Edge-TTS 实现。
- `SpeechOutput`：只依赖 TTS Provider，负责浏览器音频上下文、播放队列和播报状态。

新增 TTS 服务时，应新增 Provider 并注册到 TTSManager，不要把供应商请求逻辑写进 SpeechOutput。

## 语音交互流程

`SpeechInteraction` 负责识别任务生命周期、处理中状态和基础音频有效性检查。它不直接操作麦克风，也不直接依赖 Nestor。

当前流程：

1. 浏览器终端开始录音。
2. 用户手动停止录音，产生 Blob 和录音时长。
3. SpeechInteraction 将音频交给 ASRManager。
4. ASR 返回文本。
5. 若中枢已连接且没有上一条消息等待回复，则自动发送。
6. 若中枢不可用或仍在等待上一条回复，则把识别文字保留在输入框。

短语音过滤只针对几乎没有音频数据的误触录音，避免把正常短词和语气词简单按时长丢弃。

## 当前实现边界

当前已实现：

- 网页终端、文字通信和 Nestor 适配。
- 手动录音、回放和下载。
- 本地 Faster-Whisper Provider。
- Edge-TTS Provider。
- ASR/TTS Provider 与 Manager。
- 语音识别生命周期和基础状态管理。

当前尚未实现：

- 云端 ASR/TTS Provider 的真实接入与服务商配置界面。
- VAD、唤醒词、持续监听、免手动停止和语音打断。
- 摄像头、图片理解和屏幕感知。
- 手机原生应用、ESP32 固件和跨设备能力发现。

## 版本演进原则

- v0.4.0：先把听觉链路的接口、状态、错误处理和短语音处理做好。
- v0.5.0：在可靠的听觉基础上增加自主交互。
- v0.6.0：再扩展视觉和其他多模态感知。
- v1.0.0：形成多平台、多服务、多中枢的终端能力体系。

每个阶段都应保持小步提交、自动构建验证和可回退。
