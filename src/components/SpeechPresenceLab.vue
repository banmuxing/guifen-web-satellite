<script setup lang="ts">
import { markRaw, onBeforeUnmount, reactive, ref, watch } from "vue";
import { SherpaSpeechPresenceDetector, type SpeechPresenceResult } from "../services/vad/SherpaSpeechPresenceDetector";
import { AdaptiveAudioEnhancer } from "../services/vad/AdaptiveAudioEnhancer";
import { StreamingPcmResampler } from "../services/wake-word/WakeWordService";

const props = defineProps<{ listening: boolean }>();
type Lane = {
  id: "raw" | "agc" | "gate";
  title: string;
  description: string;
  detector: SherpaSpeechPresenceDetector;
  enhancer?: AdaptiveAudioEnhancer;
  decision: string;
  inferenceMs: number;
  peakMs: number;
  inputRms: number;
  outputRms: number;
  gain: number;
  frames: number;
};

const resampler = new StreamingPcmResampler();
const lanes = reactive<Lane[]>([
  { id: "raw", title: "A · 原始音频", description: "不做增强，作为基准组", detector: markRaw(new SherpaSpeechPresenceDetector()), decision: "等待检测", inferenceMs: 0, peakMs: 0, inputRms: 0, outputRms: 0, gain: 1, frames: 0 },
  { id: "agc", title: "B · 自适应增益（AGC）", description: "提升较弱音频，限制最大增益", detector: markRaw(new SherpaSpeechPresenceDetector()), enhancer: markRaw(new AdaptiveAudioEnhancer({ targetRms: 0.06, maxGain: 6 })), decision: "等待检测", inferenceMs: 0, peakMs: 0, inputRms: 0, outputRms: 0, gain: 1, frames: 0 },
  { id: "gate", title: "C · 自适应噪声门 + AGC", description: "先衰减接近估计噪声底的音频块，再做增益；属于轻量实验，不是神经网络降噪", detector: markRaw(new SherpaSpeechPresenceDetector()), enhancer: markRaw(new AdaptiveAudioEnhancer({ targetRms: 0.06, maxGain: 6, noiseGate: true })), decision: "等待检测", inferenceMs: 0, peakMs: 0, inputRms: 0, outputRms: 0, gain: 1, frames: 0 },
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
    for (const lane of lanes) {
      const enhanced = lane.enhancer?.process(pcm16k);
      const input = enhanced?.samples ?? pcm16k;
      const result: SpeechPresenceResult = lane.detector.processAudio(input);
      lane.inferenceMs = result.inferenceDurationMs;
      lane.peakMs = Math.max(lane.peakMs, result.inferenceDurationMs);
      lane.frames += result.processedFrames;
      lane.decision = result.speechDetected ? "检测到人声" : "暂未检测到人声";
      if (enhanced) {
        lane.inputRms = enhanced.metrics.inputRms;
        lane.outputRms = enhanced.metrics.outputRms;
        lane.gain = enhanced.metrics.appliedGain;
      } else {
        let sum = 0;
        for (let i = 0; i < input.length; i += 1) sum += input[i] * input[i];
        lane.inputRms = input.length ? Math.sqrt(sum / input.length) : 0;
        lane.outputRms = lane.inputRms;
        lane.gain = 1;
      }
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "本地人声检测发生错误";
  }
}

function resetMeasurements() {
  resampler.reset();
  for (const lane of lanes) {
    lane.detector.reset();
    lane.enhancer?.reset();
    lane.decision = ready.value ? "模型已就绪，等待音频" : "等待检测";
    lane.inferenceMs = 0;
    lane.peakMs = 0;
    lane.inputRms = 0;
    lane.outputRms = 0;
    lane.gain = 1;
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
    <summary>本地人声检测与音频增强实验（三路对照）</summary>
    <div class="lab-content">
      <p class="lab-description">
        同一条麦克风音频流在浏览器本地比较原始音频、AGC、自适应噪声门 + AGC。
        三路使用独立 Sherpa VAD 实例；实验不拦截当前 RMS VAD / Sherpaw 唤醒，也不改变 ASR/Nestor 流程。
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
          <span>推理 {{ lane.inferenceMs.toFixed(2) }} ms</span>
          <span>峰值 {{ lane.peakMs.toFixed(2) }} ms</span>
          <span>输入 RMS {{ lane.inputRms.toFixed(4) }}</span>
          <span>输出 RMS {{ lane.outputRms.toFixed(4) }}</span>
          <span>增益 {{ lane.gain.toFixed(2) }}×</span>
          <span>累计帧 {{ lane.frames }}</span>
        </div>
      </section>
      <small v-if="!listening">请先开启上方自主监听，实验才会收到麦克风音频。</small>
      <small v-else-if="!ready">加载三组模型后即可观察对照结果。</small>
      <small v-else>本地推理；音频不会上传。关闭自主监听会重置实验计数。</small>
      <small>三路会增加本地 CPU 与内存占用，仅用于实验；增强音频只送入对应实验 VAD，原始音频仍供唤醒引擎使用。</small>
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
