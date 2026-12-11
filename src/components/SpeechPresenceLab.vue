<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import {
  SherpaSpeechPresenceDetector,
  type SpeechPresenceResult,
} from "../services/vad/SherpaSpeechPresenceDetector";
import { StreamingPcmResampler } from "../services/wake-word/WakeWordService";

const props = defineProps<{ listening: boolean }>();

const detector = new SherpaSpeechPresenceDetector();
const resampler = new StreamingPcmResampler();
const loading = ref(false);
const ready = ref(false);
const error = ref("");
const lastDecision = ref("尚未开始检测");
const lastInferenceMs = ref(0);
const lastAudioMs = ref(0);
const maxInferenceMs = ref(0);
const processedFrames = ref(0);

async function loadModel() {
  if (ready.value || loading.value) return;
  loading.value = true;
  error.value = "";
  lastDecision.value = "正在加载本地人声模型……";

  try {
    await detector.load();
    ready.value = true;
    lastDecision.value = props.listening ? "模型已就绪，等待音频" : "模型已就绪，请开启自主监听";
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "本地人声模型加载失败";
    lastDecision.value = "模型加载失败";
  } finally {
    loading.value = false;
  }
}

/** Called by App.vue with the same PCM frames already used by VAD and KWS. */
function feedAudio(samples: Float32Array, sampleRate: number) {
  if (!ready.value || !props.listening || samples.length === 0) return;

  try {
    const pcm16k = resampler.process(samples, sampleRate, 16000);
    if (pcm16k.length === 0) return;

    const result: SpeechPresenceResult = detector.processAudio(pcm16k);
    lastInferenceMs.value = result.inferenceDurationMs;
    lastAudioMs.value = (pcm16k.length / 16000) * 1000;
    maxInferenceMs.value = Math.max(maxInferenceMs.value, result.inferenceDurationMs);
    processedFrames.value += result.processedFrames;
    lastDecision.value = result.speechDetected ? "Sherpa 判断：检测到人声" : "Sherpa 判断：暂未检测到人声";
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "本地人声检测发生错误";
    lastDecision.value = "检测发生错误";
  }
}

function resetMeasurements() {
  resampler.reset();
  detector.reset();
  lastDecision.value = ready.value ? "模型已就绪，等待音频" : "尚未开始检测";
  lastInferenceMs.value = 0;
  lastAudioMs.value = 0;
  maxInferenceMs.value = 0;
  processedFrames.value = 0;
}

watch(() => props.listening, (listening) => {
  if (!listening) resetMeasurements();
});

onBeforeUnmount(() => {
  detector.dispose();
  resampler.reset();
});

defineExpose({ feedAudio });
</script>

<template>
  <details class="speech-presence-lab">
    <summary>本地人声检测实验（独立观察，不影响当前监听）</summary>
    <div class="lab-content">
      <p class="lab-description">
        使用同一条麦克风音频流，在浏览器本地运行 Sherpa-ONNX Silero VAD。
        实验结果只用于对比，不会拦截当前唤醒词或改变现有 VAD 行为。
      </p>

      <button type="button" :disabled="loading || ready" @click="loadModel">
        {{ loading ? "正在加载模型……" : ready ? "本地模型已加载" : "加载本地人声模型" }}
      </button>

      <p class="lab-decision" :class="{ error }">{{ lastDecision }}</p>
      <p v-if="error" class="lab-error">{{ error }}</p>

      <div v-if="ready" class="lab-metrics">
        <span>单批推理：{{ lastInferenceMs.toFixed(2) }} ms</span>
        <span>对应音频：{{ lastAudioMs.toFixed(1) }} ms</span>
        <span>单批峰值：{{ maxInferenceMs.toFixed(2) }} ms</span>
        <span>累计处理帧：{{ processedFrames }}</span>
      </div>

      <small v-if="!listening">请先开启上方自主监听，实验才会收到麦克风音频。</small>
      <small v-else-if="!ready">模型加载后即可观察实时人声判断。</small>
      <small v-else>本地推理中；音频不会上传。关闭自主监听会重置实验计数。</small>
    </div>
  </details>
</template>

<style scoped>
.speech-presence-lab {
  margin: 12px 0;
  padding: 12px 14px;
  border: 1px solid var(--border-color, #d7dce2);
  border-radius: 12px;
  background: var(--panel-background, rgba(128, 128, 128, 0.04));
  color: inherit;
  font-size: 13px;
}
.speech-presence-lab summary {
  cursor: pointer;
  font-weight: 600;
}
.lab-content {
  display: grid;
  gap: 9px;
  padding-top: 12px;
}
.lab-description,
.lab-decision,
.lab-error {
  margin: 0;
}
.lab-description,
.lab-content small {
  color: var(--muted-color, #737b86);
  line-height: 1.5;
}
.lab-content button {
  justify-self: start;
  border: 0;
  border-radius: 8px;
  padding: 8px 12px;
  background: #315f9e;
  color: white;
  cursor: pointer;
}
.lab-content button:disabled {
  cursor: default;
  opacity: 0.65;
}
.lab-decision {
  font-weight: 600;
}
.lab-decision.error,
.lab-error {
  color: #c0392b;
}
.lab-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 12px;
  color: var(--muted-color, #737b86);
}
@media (max-width: 480px) {
  .lab-metrics {
    grid-template-columns: 1fr;
  }
}
</style>
