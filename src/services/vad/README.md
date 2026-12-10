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
- 本阶段尚未接入页面按钮、自动录音分段或唤醒词；现有 v0.4.0 手动录音流程保持不变。
- 当前浏览器采样使用 `AnalyserNode` 和动画帧循环，后台标签页可能受到浏览器节流。正式持续监听前，应评估改用 `AudioWorklet`。
- VAD 只判断声音活动，不理解“桂芬儿”等关键词；唤醒词检测属于后续独立能力。
