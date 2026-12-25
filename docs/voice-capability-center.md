# Satellite 语音能力中心

状态：首版按终端配置；不改变 Core/Satellite 权责。

## 目标与现状复用

- ASR 已有 `ASRProvider` / `ASRManager` 和 OpenAI Audio Transcriptions 兼容适配器；此前工厂只注册 Faster-Whisper。
- TTS 已有 `TTSProvider` / `TTSManager`；此前浏览器只装配 Edge-TTS。
- VAD 已分为 RMS 候选片段边界、Sherpa Silero 本地人声确认、Sherpaw 独立唤醒词识别。
- 麦克风、播放、插话和语音轮次控制继续由既有终端能力和 Controller 持有。

## 首版范围

1. Faster-Whisper、SenseVoice Small（FunASR GGUF）与自定义 OpenAI Audio Transcriptions 兼容 ASR Provider 可选；默认仍为现有 Faster-Whisper，SenseVoice 通过同源 `/sensevoice/` 路由转发到 Windows 主机 9001。
2. SenseVoice HTTP 服务复用 FunASR 官方 MIT 许可脚本 `server/funasr_gguf_server.py`，由现有 CUDA C++ 二进制执行推理；项目提供 PowerShell 启动器，下载固定 commit 的官方脚本，不复制或重写推理层。
3. 浏览器 MediaRecorder 可能输出 WebM/Opus 或 MP4；SenseVoice 入口会在浏览器本地解码并转成单声道 PCM16 WAV，再发送给 FunASR。原始录音不会为格式转换额外上传。
3. Edge-TTS 与 OpenAI Audio Speech 兼容 TTS Provider 可选；支持 endpoint、可选 model、voice/speaker、speed，以及 MP3/WAV 响应格式。
4. 可配置 RMS 结束静音、最短语音、起声下限、噪声倍数，以及 Sherpa Silero threshold / minSpeech / minSilence。
5. 设置保存在当前浏览器终端 localStorage；应用要求语音关闭、无录音/识别/播放/自主监听，并刷新页面重建音频实例。
6. endpoint 仅允许无凭据 HTTP(S) URL 或同源绝对路径；拒绝 URL 用户名/密码、query、fragment 和路径穿越。API Key 不进入浏览器配置。

## 明确不做

- SenseVoice Small 使用 FunASR 官方 HTTP wrapper；wrapper 为无认证 HTTP 服务，PowerShell 启动器只允许 Unraid 主机 192.168.0.2 访问 Windows 9001 端口。不要移除该防火墙边界，也不要把 9001 直接暴露到公网。
- Qwen TTS 仍要求按实际服务格式选择 MP3/WAV；仅有兼容请求格式不代表服务已在线或 CORS/网络已验证。
- 不展示未执行探测得出的“在线/健康”状态。Provider 选择不等于加载成功；实际调用失败必须显示真实错误。
- 不更改 Nginx/Caddy 代理、Docker 网络、模型部署、Core 数据库或生产服务。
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
- HTTP：Windows 9001；Satellite 同源入口 `/sensevoice/v1/audio/transcriptions`
- Whisper 仍保留在 Windows 9000，作为现有回退路径。

在 Windows 管理员 PowerShell 运行 `tools/windows/start-sensevoice-http.ps1`。脚本从 FunASR 固定 commit 下载官方 wrapper，使用 CUDA 后端启动服务，并创建仅允许 Unraid 主机 `192.168.0.2` 访问的 Windows 防火墙规则。脚本保持前台运行；关闭窗口或 Ctrl+C 即停止服务。启动后先在 Windows 本机检查 `http://127.0.0.1:9001/health`，再从 Satellite 语音中心选择 SenseVoice 并执行真实中文识别验收。

该 wrapper 不提供认证，不能把 Windows 9001 端口直接映射到公网；Windows 防火墙只允许 Unraid 主机访问。注意：若 Satellite 本身通过公网提供访问，`/sensevoice/` 同源代理也会对外可达；当前 Nginx 仅限制 POST、单并发并做请求速率限制，尚未接入 Core 设备身份认证，因此只适用于个人受控实例，不应作为多租户公共 ASR 服务。它每个请求启动一次 CLI 子进程，适合低并发自用验证；若后续需要高并发，再评估 FunASR 原生服务，不先重写现有推理链路。

## 后续阶段

- 对 SenseVoice 同源代理做端到端上传/中文识别、超时和错误回传验收。
- 核对 Qwen TTS 实际服务的 endpoint、响应格式、CORS/网络与认证；用 MP3/WAV 选择匹配真实服务，不凭模型名称推断。
- 在真实 Chrome/Windows 环境验收 MediaRecorder WebM/MP4 到 WAV 的本地转换、SenseVoice 中文识别与取消/超时行为。
- 再考虑 Provider 健康探测、试听、配置预设、设备级 Core 同步与 Android/ESP32 适配。
