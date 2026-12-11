<script setup lang="ts">
import { markRaw, onBeforeUnmount, reactive, ref, watch } from "vue";
import { SherpaSpeechPresenceDetector, type SpeechPresenceResult } from "../services/vad/SherpaSpeechPresenceDetector";
import { StreamingPcmResampler } from "../services/wake-word/WakeWordService";

const props = defineProps<{ listening: boolean }>();
type Lane = {
  id: "baseline" | "relaxed" | "sensitive";
  title: string;
  description: string;
  threshold: number;
  detector: SherpaSpeechPresenceDetector;
  decision: string;
  inferenceMs: number;
  peakMs: number;
  inputRms: number;
  frames: number;
};

const resampler = new StreamingPcmResampler();
// All three lanes receive identical, unmodified PCM. Only the model threshold differs.
const lanes = reactive<Lane[]>([
  {
    id: "baseline",
    title: "A · 标准灵敏度",
    description: "当前基准参数；用于和此前实验结果对照",
    threshold: 0.5,
    detector: markRaw(new SherpaSpeechPresenceDetector({ threshold: 0.5 })),
    decision: "等待检测", inferenceMs: 0, peakMs: 0, inputRms: 0, frames: 0,
  },
  {
    id: "relaxed",
    title: "B · 提高灵敏度",
    description: "降低语音概率阈值；观察轻声漏检是否改善",
    threshold: 0.4,
    detector: markRaw(new SherpaSpeechPresenceDetector({ threshold: 0.4 })),
    decision: "等待检测", inferenceMs: 0, peakMs: 0, inputRms: 0, frames: 0,
  },
  {
    id: "sensitive",
    title: "C · 高灵敏度",
    description: "进一步降低语音概率阈值；重点观察敲击等非人声误报",
    threshold: 0.3,
    detector: markRaw(new SherpaSpeechPresenceDetector({ threshold: 0.3 })),
    decision: "等待检测", inferenceMs: 0, peakMs: 0, inputRms: 0, frames: 0,
  },
]);

const loading = ref(false);
const ready = ref(false);
const error = ref("");

async function loadModel() {
  if (ready.value || loading.value) return;
  loading.value = true;
  error.value = "";
  try {
    for (const lane of lanes) await lane.detector.load();
    ready.value = true;
    for (const lane of lanes) lane.decision = props.listening ? "模型已就绪，等待音频" : "模型已就绪";
  } catch (cause) {
    for (const lane of lanes) lane.detector.dispose();
    error.value = cause instanceof Error ? cause.message : "本地人声模型加载失败";
  } finally {
    loading.value = false;
  }
}

function feedAudio(samples: Float32Array, sampleRate: number) {
  if (!ready.value || !props.listening || samples.length === 0) return;
  try {
    const pcm16k = resampler.process(samples, sampleRate, 16000);
    if (pcm16k.length === 0) return;

    let sum = 0;
    for (let i = 0; i < pcm16k.length; i += 1) sum += pcm16k[i] * pcm16k[i];
    const inputRms = Math.sqrt(sum / pcm16k.length);

    for (const lane of lanes) {
      const result: SpeechPresenceResult = lane.detector.processAudio(pcm16k);
      lane.inferenceMs = result.inferenceDurationMs;
      lane.peakMs = Math.max(lane.peakMs, result.inferenceDurationMs);
      lane.frames += result.processedFrames;
      lane.inputRms = inputRms;
      lane.decision = result.speechDetected ? "检测到人声" : "暂未检测到人声";
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "本地人声检测发生错误";
  }
}

function resetMeasurements() {
  resampler.reset();
  for (const lane of lanes) {
    lane.detector.reset();
    lane.decision = ready.value ? "模型已就绪，等待音频" : "等待检测";
    lane.inferenceMs = 0;
    lane.peakMs = 0;
    lane.inputRms = 0;
    lane.frames = 0;
  }
}

watch(() => props.listening, (listening) => {
  if (!listening) resetMeasurements();
});

onBeforeUnmount(() => {
  for (const lane of lanes) lane.detector.dispose();
  resampler.reset();
});

defineExpose({ feedAudio });
</script>

<template>
  <details class="speech-presence-lab">
    <summary>本地人声检测灵敏度实验（三路阈值对照）</summary>
    <div class="lab-content">
      <p class="lab-description">
        同一条麦克风音频流在浏览器本地比较三种 Sherpa Silero VAD 语音概率阈值。
        三路使用独立模型实例，接收完全相同、未经增强的 16 kHz 音频；只改变阈值，不做 AGC 或噪声门。
        实验不拦截 RMS VAD / Sherpaw 唤醒，也不改变 ASR/Nestor 流程。
      </p>
      <button type="button" :disabled="loading || ready" @click="loadModel">
        {{ loading ? "正在依次加载三组模型……" : ready ? "三组本地模型已加载" : "加载三组本地模型" }}
      </button>
      <p v-if="error" class="lab-error">{{ error }}</p>
      <section v-for="lane in lanes" :key="lane.id" class="lane">
        <div class="lane-heading">
          <strong>{{ lane.title }}</strong>
          <span class="lane-result" :class="{ detected: lane.decision === '检测到人声' }">{{ lane.decision }}</span>
        </div>
        <small>{{ lane.description }}</small>
        <div v-if="ready" class="lane-metrics">
          <span>阈值 {{ lane.threshold.toFixed(2) }}</span>
          <span>推理 {{ lane.inferenceMs.toFixed(2) }} ms</span>
          <span>峰值 {{ lane.peakMs.toFixed(2) }} ms</span>
          <span>输入 RMS {{ lane.inputRms.toFixed(4) }}</span>
          <span>累计帧 {{ lane.frames }}</span>
          <span>最短语音 0.15 秒</span>
        </div>
      </section>
      <small v-if="!listening">请先开启上方自主监听，实验才会收到麦克风音频。</small>
      <small v-else-if="!ready">加载三组模型后即可观察对照结果。</small>
      <small v-else>本地推理；音频不会上传。关闭自主监听会重置实验计数。</small>
      <small>阈值越低越灵敏，但也可能增加键盘、碰撞等非人声误报。三路会增加本地 CPU 与内存占用，仅用于实验。</small>
      <small>唤醒优先级：每个原始音频帧始终先送入 Sherpaw KWS；Sherpa VAD 的任何阴性结果都不能阻止唤醒词识别。</small>
    </div>
  </details>
</template>

<style scoped>
.speech-presence-lab { margin: 12px 0; padding: 12px 14px; border: 1px solid var(--border-color, #d7dce2); border-radius: 12px; background: var(--panel-background, rgba(128, 128, 128, 0.04)); color: inherit; font-size: 13px; }
.speech-presence-lab summary { cursor: pointer; font-weight: 600; }
.lab-content { display: grid; gap: 10px; padding-top: 12px; }
.lab-description, .lab-content small, .lane small { color: var(--muted-color, #737b86); line-height: 1.5; }
.lab-content button { justify-self: start; border: 0; border-radius: 8px; padding: 8px 12px; background: #315f9e; color: white; cursor: pointer; }
.lab-content button:disabled { cursor: default; opacity: 0.65; }
.lane { display: grid; gap: 6px; padding: 10px; border: 1px solid var(--border-color, #d7dce2); border-radius: 9px; }
.lane-heading { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.lane-result { font-weight: 600; }
.lane-result.detected { color: #16834a; }
.lane-metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px 10px; color: var(--muted-color, #737b86); }
.lab-error { color: #c0392b; }
@media (max-width: 480px) { .lane-metrics { grid-template-columns: 1fr; } }
</style>
