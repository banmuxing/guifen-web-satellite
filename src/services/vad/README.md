# 本地 VAD

v0.5.1 提供两层能力：

- `VoiceActivityDetector`：纯帧级检测核心，只接收 Float32 PCM 数据并计算 RMS。
- `BrowserVoiceActivityMonitor`：浏览器采样适配器，从调用方传入的 `MediaStream` 读取音频帧，再交给检测核心。

## 基本用法

```ts
import { BrowserVoiceActivityMonitor } from "./BrowserVoiceActivityMonitor";

const stream = await navigator.mediaDevices.getUserMedia({
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
});

const monitor = new BrowserVoiceActivityMonitor({
  onFrame(result) {
    // result.phase: calibrating | silence | speech
    // result.rms / result.noiseFloor / result.startThreshold 可用于调试
  },
  onSpeechStart() {
    // 检测到用户开始说话
  },
  onSpeechEnd(result) {
    // result.accepted 为 true 才达到最短语音时长
  },
});

await monitor.start(stream);

// 停止 VAD 时，monitor 只释放自己的 AudioContext。
// MediaStream 由调用方持有，因此麦克风音轨需要由调用方停止。
await monitor.stop();
stream.getTracks().forEach((track) => track.stop());
```

## 自主监听服务

`ContinuousListeningService` 在用户主动开启后申请一条麦克风音轨，并把同一条音轨交给 VAD：

- 使用短暂 PCM 预缓存，减少语音起始部分被切掉的概率。
- 检测到语音结束后，将整段单声道 PCM 编码为本地 16-bit WAV。
- 默认限制单段语音缓存为 20 秒，过长片段会被丢弃，避免持续噪声导致无限缓存。
- 通过 `onSegment(audio, durationMs)` 把本地 WAV 片段交给上层；服务本身不绑定 ASR Provider 或 Nestor。当前页面暂不把片段上传给 ASR，等待独立的本地唤醒词模块接入。
- `suspend()` / `resume()` 可在 TTS 播报期间暂停音频分析、保留麦克风音轨，并在播报结束后重新校准。

页面中的自主监听是用户主动开启的。自主监听开启时，手动录音按钮会暂时禁用，避免同时申请两条麦克风流。

当前版本为了防止桂芬儿把自己的 TTS 播报再次识别，会在播报期间暂停监听。这意味着播报期间暂时不能通过麦克风打断桂芬儿；真正的语音打断需要后续加入回声处理与独立唤醒检测。

## 浏览器采样方式

优先使用 `AudioWorklet`：

- 在音频渲染线程中按固定帧长（默认 2048 个样本）采集 PCM。
- 将单声道 PCM 帧传给主线程中的 VAD 检测核心。
- 不依赖 `requestAnimationFrame`，避免后台标签页节流导致采样停顿。
- Worklet 输出经过静音增益节点连接到音频目标，避免把麦克风监听回放到扬声器。
- `vad-audio-processor.js` 由 Vite 作为模块资源打包，不需要单独部署静态文件。

当浏览器不支持 `AudioWorklet` 时，会回退到 `AnalyserNode + requestAnimationFrame`。该回退方式可能受后台标签页节流影响，不作为持续监听的首选方案。

## 默认参数

| 参数 | 默认值 | 作用 |
| --- | ---: | --- |
| 环境噪声校准 | 700ms | 开始检测前估计环境底噪 |
| 开始阈值下限 | RMS 0.012 | 避免极低幅度噪声触发 |
| 噪声倍数 | 2.8 | 开始阈值相对底噪的倍数 |
| 结束阈值比例 | 0.65 | 形成开始/结束双阈值，减少边缘抖动 |
| 静音结束时间 | 650ms | 连续静音达到该时长后结束语音段 |
| 最短有效语音 | 250ms | 过滤过短的碰撞声、点击声 |
| 开始确认帧数 | 2 | 避免单帧尖峰触发 |

这些是首轮实验默认值，不是对所有麦克风和房间都适用的固定阈值。后续需要结合实际设备、扬声器回声和环境噪声调校。

## 当前阶段边界

- VAD 在浏览器本地运行，不调用 ASR，也不上传 PCM 音频。
- 监视器复用传入的音轨，不会自行申请第二路麦克风。
- 停止监视器只关闭它创建的 Web Audio 节点和 AudioContext，不会停止调用方的麦克风音轨。
- 本阶段尚未接入页面按钮、自动录音分段或唤醒词；现有手动录音流程保持不变。
- VAD 只判断声音活动，不理解“桂芬儿”等关键词；唤醒词检测属于后续独立能力。


## Docker 测试镜像

`feature/v0.5.1-vad` 分支由 Docker Publish 工作流单独发布为：

`ghcr.io/banmuxing/guifen-web-satellite:feature-v0.5.1-vad`

该标签仅用于隔离测试容器，不覆盖 `latest` 或 `architecture-refactor`。
