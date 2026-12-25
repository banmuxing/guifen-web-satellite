# Satellite 语音能力中心

状态：首版按终端配置；不改变 Core/Satellite 权责。

## 目标与现状复用

- ASR 已有 `ASRProvider` / `ASRManager` 和 OpenAI Audio Transcriptions 兼容适配器；此前工厂只注册 Faster-Whisper。
- TTS 已有 `TTSProvider` / `TTSManager`；此前浏览器只装配 Edge-TTS。
- VAD 已分为 RMS 候选片段边界、Sherpa Silero 本地人声确认、Sherpaw 独立唤醒词识别。
- 麦克风、播放、插话和语音轮次控制继续由既有终端能力和 Controller 持有。

## 首版范围

1. Faster-Whisper、SenseVoice Small（FunASR GGUF）与自定义 OpenAI Audio Transcriptions 兼容 ASR Provider 可选；默认仍为现有 Faster-Whisper，SenseVoice 通过 Core 设备认证的同源 `/core/voice/sensevoice/` 路由转发到 Windows 主机 9001。
2. SenseVoice HTTP 服务复用 FunASR 官方 MIT 许可脚本 `server/funasr_gguf_server.py`，由现有 CUDA C++ 二进制执行推理；项目提供 PowerShell 启动器，下载固定 commit 的官方脚本，不复制或重写推理层。
3. 浏览器 MediaRecorder 可能输出 WebM/Opus 或 MP4；SenseVoice 入口会在浏览器本地解码并转成单声道 PCM16 WAV，再发送给 FunASR。原始录音不会为格式转换额外上传。
3. Edge-TTS 与 OpenAI Audio Speech 兼容 TTS Provider 可选；支持 endpoint、可选 model、voice/speaker、speed，以及 MP3/WAV 响应格式。
4. 可配置 RMS 结束静音、最短语音、起声下限、噪声倍数，以及 Sherpa Silero threshold / minSpeech / minSilence。
5. 设置保存在当前浏览器终端 localStorage；应用要求语音关闭、无录音/识别/播放/自主监听，并刷新页面重建音频实例。
6. endpoint 仅允许无凭据 HTTP(S) URL 或同源绝对路径；拒绝 URL 用户名/密码、query、fragment 和路径穿越。API Key 不进入浏览器配置。

## 明确不做

- SenseVoice Small 使用 FunASR 官方 HTTP wrapper；wrapper 本身无认证。Windows 防火墙只允许 Unraid 主机 192.168.0.2 访问 Windows 9001 端口；Satellite 的 `/core/voice/sensevoice/` 代理必须先通过 Core `/core/v1/me` 校验 HttpOnly 设备 Cookie。不要移除 Windows 防火墙边界，也不要把 9001 直接暴露到公网。
- Qwen TTS 通过 `/core/voice/qwen-tts/` 同源代理转发到 Windows 9002；该路由同样要求 Core 设备 Cookie，且 Qwen 服务响应格式必须按实际服务选择 WAV。
- 不展示未执行探测得出的“在线/健康”状态。Provider 选择不等于加载成功；实际调用失败必须显示真实错误。
- 不更改 Caddy 代理、Docker 网络、模型部署、Core 数据库或生产服务；Satellite Nginx 只增加受 Core 设备认证保护的语音代理。
- 不改变 Core 身份、人格、长期记忆、权限和规划的唯一权威地位。
- 不替换 Sherpaw KWS，不把人声检测等同于说话者身份识别。
- 不加入 LiveKit / Pipecat 等完整实时框架依赖。

## 开源项目借鉴

- LiveKit Agents：借鉴 VAD、STT、LLM、TTS、turn detection、endpointing、interruptions 作为有状态会话管线管理的思路；不引入 LiveKit 服务端。
- Pipecat：借鉴 Provider 与 transport 分离及可观察管线的设计；不复制完整框架运行时。
- Open-LLM-VTuber：借鉴多 ASR/TTS 后端可替换与语音打断体验；不照搬其 Agent/记忆架构，桂芬儿记忆仍由 Core 唯一持有。
- sherpa-onnx / Silero：继续复用现有本地 Silero VAD 运行时；不额外引入第二套 VAD 模型服务。
- FunASR：复用其 MIT 许可的 GGUF HTTP wrapper（固定到 commit `414a50e35713c11d500c0dfe38741a028a8dfab3`）；它每个请求启动一次 CLI 子进程，适合本地低并发接入/验证，不宣称是高并发生产推理服务器。

以上是设计借鉴，不等于对这些项目完成了本轮全量安全、性能或许可证审计。

## SenseVoice Small 本机服务

Windows 语音主机上的现有模型与运行时路径：

- Binary：`I:\AI\ASR\SenseVoice\runtime\llama-funasr-sensevoice.exe`
- Model：`I:\AI\Models\SenseVoice\sensevoice-small-q8.gguf`
- FSMN-VAD：`I:\AI\Models\SenseVoice\fsmn-vad.gguf`
- HTTP：Windows 9001；Satellite 同源入口 `/core/voice/sensevoice/v1/audio/transcriptions`
- Whisper 仍保留在 Windows 9000，作为现有回退路径。

在 Windows 管理员 PowerShell 运行 `tools/windows/start-sensevoice-http.ps1`。脚本从 FunASR 固定 commit 下载官方 wrapper，使用 CUDA 后端启动服务，并创建仅允许 Unraid 主机 `192.168.0.2` 访问的 Windows 防火墙规则。脚本保持前台运行；关闭窗口或 Ctrl+C 即停止服务。启动后先在 Windows 本机检查 `http://127.0.0.1:9001/health`，再从 Satellite 语音中心选择 SenseVoice 并执行真实中文识别验收。

该 wrapper 不提供认证，不能把 Windows 9001 端口直接映射到公网；Windows 防火墙只允许 Unraid 主机访问。Satellite 同源语音代理位于 `/core/voice/`，Core 设备 Cookie 的 Path 正好覆盖该前缀；Nginx 使用内部 `auth_request` 调用 Core `/core/v1/me`，未配对、过期或撤销设备会被拒绝。请求仍受 POST 方法、大小、速率、并发和超时限制。它每个请求启动一次 CLI 子进程，适合低并发自用验证；若后续需要高并发，再评估 FunASR 原生服务，不先重写现有推理链路。

## Qwen 音色目录与试听

- 内置 Qwen TTS 的音色列表通过 `GET /core/voice/qwen-tts/v1/audio/voices` 获取；Satellite Nginx 先调用 Core `/core/v1/me` 验证设备 HttpOnly Cookie，再转发到 Windows Qwen 服务 `/v1/audio/voices`。
- 音色目录只允许 GET，受既有速率/并发限制；Core Cookie 不会转发给 Windows。浏览器不接触设备令牌，也不直接访问 Windows 9002。
- 进入语音能力中心或切换到内置 Qwen TTS 时自动读取列表；列表可手动刷新。读取失败时保留当前音色，不伪造在线状态。
- 试听使用现有 OpenAI-compatible TTS Provider，经同一认证代理合成短句并在浏览器本地播放；不上传录音、不保存试听音频。切换音色会自动保存到当前浏览器终端 localStorage，应用到音频实例仍遵循原有“空闲时保存并应用”流程。
- 自定义 OpenAI 兼容 TTS 仍保留手动 Voice ID 输入；动态音色目录仅对已配置的内置 Qwen 代理启用。

## 后续阶段

- 对 Core 设备认证保护的 SenseVoice 同源代理做端到端上传/中文识别、未配对拒绝、超时和错误回传验收。
- 从真实浏览器验收 `/core/voice/qwen-tts/v1/audio/speech` 的设备认证、WAV 响应与播放；不要把模型名称当作服务健康证明。
- 在真实 Chrome/Windows 环境验收 MediaRecorder WebM/MP4 到 WAV 的本地转换、SenseVoice 中文识别与取消/超时行为。
- 再考虑 Provider 健康探测、试听、配置预设、设备级 Core 同步与 Android/ESP32 适配。
