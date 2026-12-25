# Satellite 语音能力中心

状态：首版按终端配置；不改变 Core/Satellite 权责。

## 目标与现状复用

- ASR 已有 `ASRProvider` / `ASRManager` 和 OpenAI Audio Transcriptions 兼容适配器；此前工厂只注册 Faster-Whisper。
- TTS 已有 `TTSProvider` / `TTSManager`；此前浏览器只装配 Edge-TTS。
- VAD 已分为 RMS 候选片段边界、Sherpa Silero 本地人声确认、Sherpaw 独立唤醒词识别。
- 麦克风、播放、插话和语音轮次控制继续由既有终端能力和 Controller 持有。

## 首版范围

1. Faster-Whisper 与 OpenAI Audio Transcriptions 兼容 ASR Provider 二选一；支持 endpoint、可选 model 和语言。
2. Edge-TTS 与 OpenAI Audio Speech 兼容 TTS Provider 二选一；支持 endpoint、可选 model、voice/speaker 和 speed。
3. 可配置 RMS 结束静音、最短语音、起声下限、噪声倍数，以及 Sherpa Silero threshold / minSpeech / minSilence。
4. 设置保存在当前浏览器终端 localStorage；应用要求语音关闭、无录音/识别/播放/自主监听，并刷新页面重建音频实例。
5. endpoint 仅允许无凭据 HTTP(S) URL 或同源绝对路径；拒绝 URL 用户名/密码、query、fragment 和路径穿越。API Key 不进入浏览器配置。

## 明确不做

- 不声称 SenseVoice Small 或 Qwen TTS 的部署接口一定兼容 OpenAI 格式。必须核对真实服务 API；不兼容时新增薄 Provider Adapter。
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

以上是设计借鉴，不等于对这些项目完成了本轮全量安全、性能或许可证审计。

## 后续阶段

- 核对 SenseVoice Small 与 Qwen TTS 的实际容器、版本、API 路由、请求体、响应音频格式、CORS 和认证方式。
- 为不兼容服务实现专用 Adapter，并分别增加协议契约测试和隔离环境连通性测试。
- 再考虑 Provider 健康探测、试听、配置预设、设备级 Core 同步与 Android/ESP32 适配。
