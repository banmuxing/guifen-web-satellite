# Sherpa VAD 技术验证（实验分支）

本分支只验证本地人声检测技术，不替换当前 RMS VAD，也不改变自主监听、唤醒词、ASR、TTS 或 Nestor 流程。

## 验证目标

- 使用 `@sherpaw/vad` 提供的 Sherpa-ONNX WebAssembly VAD。
- 使用官方 Silero VAD v5 ONNX 模型。
- 固定 16 kHz 单声道 PCM 输入，每 512 个采样点（32 ms）处理一帧。
- CPU 单线程运行，不需要 GPU。
- 输入由调用方提供；本服务不申请麦克风、不上传音频、不连接 Nestor。
- 记录每批音频的模型处理耗时，供后续真实浏览器性能测试使用。

## 当前实现边界

`SherpaSpeechPresenceDetector` 是隔离原型。它要求调用方先把音频重采样到 16 kHz，再调用 `processAudio()`。它会缓存不足 512 个采样点的尾部，拼接到下一批音频，避免切帧丢样本。

实验面板已接入页面，但只旁路观察，不参与正式 RMS VAD 或唤醒判断。自动化测试只验证帧缓冲、运行时生命周期和接口行为，不代表键盘声/敲击声的分类准确率已通过验收。

## 模型与运行时

- npm 包：`@sherpaw/vad@0.3.0`（Apache-2.0）
- WASM 运行时：Sherpa-ONNX；当前 `@sherpaw/vad` 与现有 `@sherpaw/kws` 是两份独立 WASM，不能直接复用同一模块。
- 模型：Silero VAD v5（官方模型，约 2.22 MB，MIT）。
- CI 构建产物中的 VAD WASM 约 12.30 MB（gzip 约 3.35 MB）；现有 KWS WASM 约 12.48 MB（gzip 约 3.41 MB）。实际传输大小取决于静态服务器压缩配置。
- Docker 镜像构建时下载官方 Silero 模型到站点静态资源目录，浏览器从同源路径 `/models/silero_vad_v5.onnx` 获取，避免浏览器直接跨域请求 GitHub Release。
- 当前 Sherpaw VAD API 在调用线程同步执行；本实验尚未将其迁移到独立 Worker，也尚未测量真实设备的持续 CPU / 内存占用。
- 官方模型来源：`https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad_v5.onnx`
- 推理参数：16 kHz、512 samples/window、CPU、1 thread、threshold 0.5。

## 下一步验证

1. CI 构建通过，确认 Docker 镜像构建时能下载模型，并将模型包含在站点静态资源中。
2. 浏览器通过同源路径加载模型，验证真实音频推理和资源释放。
3. 使用敲桌面、敲键盘、正常说话、轻声说话、游戏/视频人声等样本，比较 RMS 与 Sherpa VAD 的误报和漏报。
4. 测量模型初始化时间、每批推理耗时、持续运行 CPU 和内存。
5. 只有验证结果达到预期，才考虑把它接入正式自主监听链路。

## 重要限制

VAD 判断的是语音活动，不是说话人身份。电视、游戏或视频里的人声仍可能通过 VAD；声纹识别和身份授权属于后续阶段。
