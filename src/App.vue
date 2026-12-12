<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import type { BackendAdapter } from "./core/BackendAdapter";
import { NestorAdapter } from "./adapters/nestor/NestorAdapter";
import { getOrCreateDeviceId } from "./utils/deviceIdentity";
import type { TerminalCapabilities } from "./core/TerminalCapabilities";
import { createBrowserTerminalCapabilities } from "./terminal/browser/createBrowserTerminalCapabilities";
import { createASRManager } from "./services/asr/createASRManager";
import { SpeechInteraction, type SpeechInteractionState } from "./interaction/SpeechInteraction";
import { ContinuousListeningService, type ContinuousListeningState } from "./services/vad/ContinuousListeningService";
import { trimMonoPcm16Wav } from "./services/vad/encodePcmWav";
import { BrowserMicrophoneSession } from "./services/audio/BrowserMicrophoneSession";
import { calculateRmsDbfs } from "./services/audio/AudioLevelDiagnostics";
import { WakeWordService, type WakeWordState } from "./services/wake-word/WakeWordService";
import { WakeWordCommandGate } from "./services/wake-word/WakeWordCommandGate";
import { WAKE_ACKNOWLEDGEMENT_DELAY_MS, shouldRequestWakeAcknowledgement } from "./services/wake-word/WakeAcknowledgement";

const ROOM = "study";
const asrManager = createASRManager();
const microphoneSession = new BrowserMicrophoneSession();
const speechInteraction = new SpeechInteraction(asrManager, {
  onStateChange: (state) => {
    speechState.value = state;
  },
  onProcessingChange: (value) => {
    asrProcessing.value = value;
  },
  onStatus: (message) => {
    microphoneStatus.value = message;
  },
});

const messages = ref<{ role: "桂芬儿" | "我"; text: string }[]>([]);
const inputText = ref("");
const pairingCode = ref<string | null>(null);

const statusText = ref("正在初始化……");
const paired = ref(false);
const connected = ref(false);
const sending = ref(false);
const deviceId = ref("");

const voiceEnabled = ref(false);
const voiceStatus = ref("语音尚未开启");
const speaking = ref(false);
const playbackActive = ref(false);
const microphoneRecording = ref(false);
const microphoneStatus = ref("麦克风尚未开启");
const asrProcessing = ref(false);
const speechState = ref<SpeechInteractionState>("idle");
const speechStateLabel = computed(() => {
  const labels: Record<SpeechInteractionState, string> = {
    idle: "待命", recording: "正在录音", transcribing: "正在识别",
    recognized: "识别完成，待发送", sending: "正在发送",
    "waiting-reply": "等待桂芬儿回复", error: "发生错误",
  };
  return labels[speechState.value];
});
const lastRecordingBytes = ref(0);
const lastRecordingDurationMs = ref(0);
const lastRecordingAudio = ref<Blob | null>(null);
const lastRecordingMimeType = ref("");
const lastRecordingSource = ref<"manual" | "playback-interruption" | null>(null);
const recordingPlaying = ref(false);
const continuousListeningEnabled = ref(false);
const continuousListeningState = ref<ContinuousListeningState>("stopped");
const continuousListeningStatus = ref("自主监听尚未开启");
const microphoneProcessingStatus = ref("麦克风音频处理状态尚未读取");
const microphoneInputLevelDbfs = ref<number | null>(null);
const prePlaybackLevelDbfs = ref<number | null>(null);
const playbackInputLevelDbfs = ref<number | null>(null);
const playbackSpeechCandidateCount = ref(0);
const playbackSpeechConfirmedCount = ref(0);
const playbackSpeechPresenceStatus = ref("播报期间尚无人声检测结果");
const aecDiagnosticEnabled = ref(true);
const aecDiagnosticBusy = ref(false);
const aecDiagnosticSampleRate = ref<number | null>(null);
const aecDiagnosticStatus = ref("AEC 对照：开启；降噪与自动增益保持开启");
let baselinePower = 0;
let playbackPowerSum = 0;
let playbackSampleCount = 0;
const continuousLastSegmentDurationMs = ref(0);
const wakeWordState = ref<WakeWordState>("disabled");
const wakeWordDetected = ref(false);
const wakeWordCommandGate = new WakeWordCommandGate(30000);
let conversationIdleTimer: number | null = null;
let pendingSpeechSegments = 0;
let pendingWakeAcknowledgementTimer: number | null = null;
let playbackInterruptionInProgress = false;

function cancelPendingWakeAcknowledgement(): void {
  if (pendingWakeAcknowledgementTimer !== null) {
    window.clearTimeout(pendingWakeAcknowledgementTimer);
    pendingWakeAcknowledgementTimer = null;
  }
}

function scheduleWakeAcknowledgement(): void {
  cancelPendingWakeAcknowledgement();
  pendingWakeAcknowledgementTimer = window.setTimeout(() => {
    pendingWakeAcknowledgementTimer = null;

    if (!wakeWordCommandGate.isActiveAt(Date.now())) return;
    if (!backend || !paired.value || !connected.value || sending.value) {
      continuousListeningStatus.value = "已唤醒，等待你的指令；中枢暂时不可用，未发送唤醒反馈请求";
      return;
    }

    const accepted = backend.notifyWakeWithoutCommand();
    if (!accepted) {
      continuousListeningStatus.value = "已唤醒，但唤醒反馈暂时未能发送；可以直接说出指令";
      return;
    }

    sending.value = true;
    speechInteraction.setState("waiting-reply");
    statusText.value = "桂芬儿正在回应你的唤醒……";
    continuousListeningStatus.value = "已唤醒，正在等待桂芬儿的简短回应";
  }, WAKE_ACKNOWLEDGEMENT_DELAY_MS);
}
const wakeWordStateLabel = computed(() => ({ disabled: "未运行", loading: "正在加载本地模型", ready: "本地唤醒已就绪", error: "唤醒模型加载失败" })[wakeWordState.value]);
function formatDbfs(value: number | null): string {
  return value === null ? "等待采集" : value.toFixed(1) + " dBFS";
}

function formatProcessingSetting(value: boolean | undefined): string {
  if (value === true) return "开启";
  if (value === false) return "关闭";
  return "浏览器未报告";
}

const continuousListeningStateLabel = computed(() => {
  const labels: Record<ContinuousListeningState, string> = {
    stopped: "已关闭",
    "requesting-permission": "正在请求麦克风权限",
    calibrating: "正在校准环境噪声",
    paused: "播报期间本地检测",
    listening: "正在监听",
    speech: "检测到语音",
  };
  return labels[continuousListeningState.value];
});

const wakeWord = new WakeWordService({
  onStateChange: (state) => {
    wakeWordState.value = state;
    if (state === "disabled") {
      cancelPendingWakeAcknowledgement();
      wakeWordDetected.value = false;
      wakeWordCommandGate.reset();
      continuousListening.setConversationSessionActive(false);
    }
  },
  onWake: () => {
    cancelPendingWakeAcknowledgement();
    wakeWordDetected.value = true;
    if (speaking.value) terminal.speech.interrupt();
    wakeWordCommandGate.markWake();
    continuousListening.setConversationSessionActive(true);
    continuousListeningStatus.value = "已唤醒桂芬儿，可以开始交流；1–2 秒思考停顿会保留在同一句话中";
  },
  onError: (error) => {
    console.error("本地唤醒词识别失败：", error);
    continuousListeningStatus.value = error instanceof Error ? error.message : "本地唤醒词识别失败";
  },
});

let backend: BackendAdapter | null = null;
let abortController: AbortController | null = null;

const continuousListening = new ContinuousListeningService({
  onStateChange: (state) => {
    continuousListeningState.value = state;
    continuousListeningEnabled.value = state !== "stopped";
    if (state === "stopped") playbackInterruptionInProgress = false;
    if (state === "speech") cancelPendingWakeAcknowledgement();
  },
  onStatus: (message) => {
    continuousListeningStatus.value = message;
  },
  onPlaybackSpeechPresence: (observation) => {
    if (observation.candidateAccepted) playbackSpeechCandidateCount.value += 1;
    if (observation.speechDetected) playbackSpeechConfirmedCount.value += 1;
    playbackSpeechPresenceStatus.value = observation.speechDetected
      ? `Sherpa 检测到语音活动（${(observation.durationMs / 1000).toFixed(1)} 秒）；可能来自用户，也可能是扬声器回灌`
      : `检测到候选声音（${(observation.durationMs / 1000).toFixed(1)} 秒），未通过 Sherpa 人声确认`;
  },
  onPlaybackSpeechStart: () => {
    if (playbackInterruptionInProgress) return;
    playbackInterruptionInProgress = true;
    continuousListeningStatus.value = "检测到播报期间的人声，正在停止桂芬儿播报并保留插话音频";
    terminal.speech.interrupt();
  },
  onPlaybackSpeechSegment: (audio, durationMs) => {
    // Keep the interrupted utterance available in the page for the next phase
    // and for explicit local download. It is not uploaded by this callback.
    lastRecordingAudio.value = audio;
    lastRecordingDurationMs.value = durationMs;
    lastRecordingBytes.value = audio.size;
    lastRecordingMimeType.value = audio.type || "audio/wav";
    lastRecordingSource.value = "playback-interruption";
    microphoneStatus.value = "播报期间的插话音频已保留在本地；未通过唤醒授权不会上传 ASR";
  },
  onPlaybackSpeechCaptureFinished: (captured) => {
    playbackInterruptionInProgress = false;
    continuousListeningStatus.value = captured
      ? "已停止播报并保留你的插话音频；当前仍按唤醒授权规则决定是否进入 ASR"
      : "播报已停止，但本段未形成有效音频；已恢复自主监听";
  },
  onAudioFrame: (samples, sampleRate) => {
    wakeWord.feedAudio(samples, sampleRate);
    // Browser-processed microphone PCM is measured locally only; it never enters ASR.
    const frameDbfs = calculateRmsDbfs(samples);
    const framePower = Math.pow(10, frameDbfs / 10);
    microphoneInputLevelDbfs.value = frameDbfs;
    if (playbackActive.value) {
      playbackPowerSum += framePower * samples.length;
      playbackSampleCount += samples.length;
    } else {
      baselinePower = baselinePower === 0 ? framePower : baselinePower * 0.95 + framePower * 0.05;
    }
  },
  onSegment: async (audio, durationMs, segmentStartedAt, speechPresenceConfirmed, segmentAudioStartSample) => {
    pendingSpeechSegments += 1;
    try {
      continuousLastSegmentDurationMs.value = durationMs;

    // 该帧先进入 KWS 队列，再触发 VAD speechEnded；等待 KWS 处理完，
    // 避免同一句“桂芬儿，帮我……”因为异步调度而错过唤醒结果。
    await wakeWord.flush();

    const endedAt = Date.now();
    const wakeInThisUtterance = wakeWordCommandGate.wasWakeDetectedDuringUtterance(segmentStartedAt, endedAt);
    const speechStartedInActiveSession = wakeWordCommandGate.isActiveAt(segmentStartedAt);

    // A locally confirmed utterance that began before the idle deadline may
    // finish after it. Refresh before checking the end timestamp, but never
    // revive a session with speech that started after the deadline.
    if (speechPresenceConfirmed && speechStartedInActiveSession) {
      wakeWordCommandGate.markValidSpeech(endedAt);
    } else if (wakeInThisUtterance) {
      wakeWordCommandGate.markValidSpeech(endedAt);
    }

    const wakeAuthorized = wakeWordCommandGate.isActiveAt(endedAt);
    if (!wakeAuthorized && !wakeInThisUtterance) {
      continuousListeningStatus.value = speechPresenceConfirmed
        ? `本地检测到有效人声（${(durationMs / 1000).toFixed(1)} 秒）；尚未唤醒，音频留在本地`
        : `本地检测到环境声音（${(durationMs / 1000).toFixed(1)} 秒）；未通过人声门控，音频未上传`;
      return;
    }

    if (!speechPresenceConfirmed && !wakeInThisUtterance) {
      continuousListeningStatus.value = "唤醒后的候选声音未通过本地人声检测；音频留在本地，未上传 ASR";
      return;
    }

    try {
      // If the wake phrase and command share one utterance, crop the wake phrase
    // locally using Sherpaw token timestamps. A wake-only utterance then has no
    // command payload and never reaches the ASR provider.
    if (wakeInThisUtterance) {
      const wakeEndSample = wakeWord.lastDetectionEndSample;
      const samplesAfterWake = wakeEndSample - segmentAudioStartSample;
      if (!Number.isFinite(samplesAfterWake) || samplesAfterWake <= 0) {
        if (shouldRequestWakeAcknowledgement(wakeInThisUtterance, false)) scheduleWakeAcknowledgement();
        continuousListeningStatus.value = "已唤醒桂芬儿，等待下一句话；唤醒词本身不会上传 ASR";
        return;
      }
      const wakeOffsetMs = samplesAfterWake * 1000 / 16000 + 120;
      const commandAudio = await trimMonoPcm16Wav(audio, wakeOffsetMs, 300);
      if (!commandAudio) {
        if (shouldRequestWakeAcknowledgement(wakeInThisUtterance, false)) scheduleWakeAcknowledgement();
        continuousListeningStatus.value = "已唤醒桂芬儿，等待你的指令；唤醒词本身不会上传 ASR";
        return;
      }
      audio = commandAudio;
      durationMs = Math.max(0, durationMs - wakeOffsetMs);
    }

      continuousListeningStatus.value = "本地人声已通过门控，正在识别……";
      const result = await speechInteraction.recognize(audio, durationMs);
      if (!result) return;

      const command = wakeWordCommandGate.resolveTranscript(result.text, Date.now());
      if (!command) {
        continuousListeningStatus.value = "已唤醒，等待你的下一句话；30 秒无有效人声将自动待机";
        return;
      }

      await sendRecognizedText(command);
      continuousListeningStatus.value = connected.value
        ? "这一轮已发送，桂芬儿继续聆听；30 秒无有效人声将自动待机"
        : "指令已识别；后台未连接，文字已放入输入框";
    } catch (error) {
      continuousListeningStatus.value = error instanceof Error
        ? `唤醒后的语音识别失败：${error.message}`
        : "唤醒后的语音识别失败，请再说一次";
      console.error("唤醒后的 ASR 处理失败：", error);
    }
    } finally {
      pendingSpeechSegments = Math.max(0, pendingSpeechSegments - 1);
    }
  },
  onError: (error) => {
    continuousListeningStatus.value = error instanceof Error
      ? error.message
      : "自主监听发生错误";
    console.error("自主监听失败：", error);
  },
}, { microphoneSession });

const terminal: TerminalCapabilities = createBrowserTerminalCapabilities({
  speechCallbacks: {
    onStatus: (message) => {
      voiceStatus.value = message;
    },
    onEnabled: (value) => {
      voiceEnabled.value = value;
    },
    onSpeaking: (value) => {
      // Covers both network synthesis and playback so assistant work never
      // consumes the user's idle window. Microphone VAD is gated separately.
      speaking.value = value;
      if (!value) wakeWordCommandGate.markAssistantActivity();
    },
    onPlayback: (value) => {
      if (value && !playbackActive.value) {
        playbackSpeechCandidateCount.value = 0;
        playbackSpeechConfirmedCount.value = 0;
        playbackSpeechPresenceStatus.value = "正在本地观察播报期间的人声活动";
        prePlaybackLevelDbfs.value = baselinePower > 0 ? 10 * Math.log10(Math.max(baselinePower, 1e-10)) : null;
        // Never leave the previous playback result visible during a new playback.
        playbackInputLevelDbfs.value = null;
        playbackPowerSum = 0;
        playbackSampleCount = 0;
      } else if (!value && playbackActive.value && playbackSampleCount > 0) {
        playbackInputLevelDbfs.value = 10 * Math.log10(Math.max(playbackPowerSum / playbackSampleCount, 1e-10));
      }
      playbackActive.value = value;
      if (value) {
        void continuousListening.suspend().catch((error) => {
          console.error("播报期间暂停监听失败：", error);
        });
      } else if (!playbackInterruptionInProgress) {
        void continuousListening.resume().catch((error) => {
          console.error("播报结束后恢复监听失败：", error);
        });
      }
    },
  },
  microphoneSession,
  listeningCallbacks: {
    onStatus: (message) => {
      microphoneStatus.value = message;
    },
    onRecording: (value) => {
      microphoneRecording.value = value;
      speechInteraction.setState(value ? "recording" : "idle");
    },
    onPlayback: (value) => {
      recordingPlaying.value = value;
    },
    onAudioCaptured: (audio, durationMs) => {
      lastRecordingAudio.value = audio;
      lastRecordingDurationMs.value = durationMs;
      lastRecordingBytes.value = audio.size;
      lastRecordingMimeType.value = audio.type || "未知";
      lastRecordingSource.value = "manual";
    },
    onError: (error) => {
      speechInteraction.setState("error");
      console.error("麦克风采集失败：", error);
    },
  },
});

function addMessage(role: "桂芬儿" | "我", text: string) {
  messages.value.push({ role, text });
}

function toggleVoice() {
  terminal.speech.toggle();
}

async function toggleMicrophone() {
  try {
    if (microphoneRecording.value) {
      const audio = await terminal.listening.stopRecording();
      if (audio) {
        await transcribeAudio(audio, lastRecordingDurationMs.value);
      }
    } else {
      lastRecordingBytes.value = 0;
      lastRecordingDurationMs.value = 0;
      lastRecordingAudio.value = null;
      lastRecordingMimeType.value = "";
      lastRecordingSource.value = "manual";
      await terminal.listening.startRecording();
    }
  } catch (error) {
    microphoneStatus.value = error instanceof Error ? error.message : "麦克风启动失败";
  }
}

async function transcribeAudio(audio: Blob, durationMs?: number) {
  let result;

  try {
    result = await speechInteraction.recognize(audio, durationMs);
  } catch (error) {
    console.error("语音识别失败：", error);
    return;
  }

  if (!result) return;
  await sendRecognizedText(result.text);
}

async function sendRecognizedText(recognizedText: string) {
  cancelPendingWakeAcknowledgement();
  if (!backend || !paired.value || !connected.value) {
    inputText.value = recognizedText;
    speechInteraction.setState("recognized");
    microphoneStatus.value = "语音识别完成，但后台尚未连接；识别文字已放入输入框";
    return;
  }

  if (sending.value) {
    inputText.value = recognizedText;
    speechInteraction.setState("recognized");
    microphoneStatus.value = "语音识别完成；上一条消息仍在等待回复，识别文字已放入输入框";
    return;
  }

  try {
    speechInteraction.setState("sending");
    const accepted = backend.sendText(recognizedText);

    if (!accepted) {
      connected.value = false;
      sending.value = false;
      speechInteraction.setState("error");
      inputText.value = recognizedText;
      statusText.value = "连接暂时中断，正在自动重连……";
      microphoneStatus.value = "识别完成，但消息未能发送；文字已放入输入框";
      return;
    }

    addMessage("我", recognizedText);
    sending.value = true;
    speechInteraction.setState("waiting-reply");
    statusText.value = "语音消息已发送，等待桂芬儿回复……";
    microphoneStatus.value = "语音识别完成，已发送给桂芬儿";
  } catch (error) {
    console.error("语音消息发送失败：", error);
    speechInteraction.setState("error");
    inputText.value = recognizedText;
    microphoneStatus.value = "识别完成，但发送失败；文字已放入输入框";
  }
}

async function toggleContinuousListening() {
  try {
    if (continuousListening.isActive) {
      cancelPendingWakeAcknowledgement();
      await continuousListening.stop();
      microphoneProcessingStatus.value = "麦克风音频处理状态未读取（监听已关闭）";
      wakeWord.stop();
      wakeWordCommandGate.reset();
    } else {
      if (microphoneRecording.value) {
        continuousListeningStatus.value = "请先停止手动录音，再开启自主监听";
        return;
      }
      await wakeWord.start();
      await continuousListening.start();
      const audioSettings = microphoneSession.getAudioTrackDiagnostics();
      microphoneProcessingStatus.value = audioSettings
        ? `浏览器实际音频设置：AEC ${formatProcessingSetting(audioSettings.echoCancellation)}；降噪 ${formatProcessingSetting(audioSettings.noiseSuppression)}；自动增益 ${formatProcessingSetting(audioSettings.autoGainControl)}`
        : "浏览器未提供麦克风音频处理状态";
      aecDiagnosticEnabled.value = audioSettings?.echoCancellation ?? true;
      aecDiagnosticSampleRate.value = audioSettings?.sampleRate ?? null;
      aecDiagnosticStatus.value = audioSettings?.echoCancellation === undefined
        ? "AEC 对照：浏览器未报告实际状态"
        : audioSettings.sampleRate === undefined
          ? "AEC 对照：浏览器未报告采样率，无法确保时间线一致"
          : `AEC 对照：${audioSettings.echoCancellation ? "开启" : "关闭"}；采样率 ${audioSettings.sampleRate} Hz`;
      if (speaking.value) await continuousListening.suspend();
    }
  } catch (error) {
    if (!continuousListening.isActive && wakeWord.currentState !== "error") wakeWord.stop();
    continuousListeningStatus.value = error instanceof Error
      ? error.message
      : "无法切换自主监听";
  }
}

async function toggleAecDiagnostic() {
  if (!continuousListening.isActive || aecDiagnosticBusy.value) return;
  if (speaking.value || playbackActive.value) {
    aecDiagnosticStatus.value = "请等桂芬儿播报结束后再切换 AEC";
    return;
  }

  const requestedEchoCancellation = !aecDiagnosticEnabled.value;
  aecDiagnosticBusy.value = true;
  aecDiagnosticStatus.value = "正在重新申请麦克风音轨……";
  try {
    await wakeWord.flush();
    await continuousListening.reconfigureAudioProcessing({
      echoCancellation: requestedEchoCancellation,
      noiseSuppression: true,
      autoGainControl: true,
      sampleRate: aecDiagnosticSampleRate.value ?? undefined,
    });
    await wakeWord.flush();
    const actual = microphoneSession.getAudioTrackDiagnostics();
    if (!actual) throw new Error("新麦克风音轨未能读取实际设置");

    microphoneProcessingStatus.value = `浏览器实际音频设置：AEC ${formatProcessingSetting(actual.echoCancellation)}；降噪 ${formatProcessingSetting(actual.noiseSuppression)}；自动增益 ${formatProcessingSetting(actual.autoGainControl)}`;
    if (actual.echoCancellation !== undefined) aecDiagnosticEnabled.value = actual.echoCancellation;
    const processingStable = actual.noiseSuppression === true
      && actual.autoGainControl === true
      && aecDiagnosticSampleRate.value !== null
      && actual.sampleRate === aecDiagnosticSampleRate.value;
    if (actual.echoCancellation === undefined) {
      aecDiagnosticStatus.value = "AEC 对照：浏览器未报告实际状态，本轮结果不能用于比较";
    } else if (actual.echoCancellation !== requestedEchoCancellation || !processingStable) {
      aecDiagnosticStatus.value = "本次音轨设置与对照条件不一致（AEC 未按请求切换、降噪/自动增益变化或采样率变化）；本轮不能作为有效对照";
    } else {
      aecDiagnosticStatus.value = `AEC 已确认${actual.echoCancellation ? "开启" : "关闭"}；降噪与自动增益均确认开启`;
    }
    baselinePower = 0;
    prePlaybackLevelDbfs.value = null;
    playbackInputLevelDbfs.value = null;
  } catch (error) {
    aecDiagnosticStatus.value = error instanceof Error ? `AEC 切换失败：${error.message}` : "AEC 切换失败";
  } finally {
    aecDiagnosticBusy.value = false;
  }
}

async function toggleRecordingPlayback() {
  if (!lastRecordingAudio.value) return;

  try {
    if (recordingPlaying.value) {
      terminal.listening.stopPlayback();
      microphoneStatus.value = "已停止录音回放";
    } else {
      await terminal.listening.playRecording(lastRecordingAudio.value);
    }
  } catch (error) {
    microphoneStatus.value = error instanceof Error ? error.message : "录音回放失败";
  }
}

function downloadLastRecording() {
  const audio = lastRecordingAudio.value;
  if (!audio) return;

  const extension = lastRecordingMimeType.value.includes("wav")
    ? "wav"
    : lastRecordingMimeType.value.includes("mp4")
      ? "m4a"
      : "webm";
  const url = URL.createObjectURL(audio);
  const link = document.createElement("a");
  link.href = url;
  link.download = `guifen-recording-${new Date().toISOString().replace(/[:.]/g, "-")}.${extension}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  microphoneStatus.value = "最近一次录音已开始下载";
}

function sendMessage() {
  const text = inputText.value.trim();

  if (!text || !backend || !paired.value || !connected.value || sending.value) {
    return;
  }

  try {
    speechInteraction.setState("sending");
    const accepted = backend.sendText(text);

    if (!accepted) {
      connected.value = false;
      sending.value = false;
      speechInteraction.setState("error");
      statusText.value = "连接暂时中断，正在自动重连……";
      return;
    }

    addMessage("我", text);
    inputText.value = "";
    sending.value = true;
    speechInteraction.setState("waiting-reply");
    statusText.value = "消息已发送，等待桂芬儿回复……";
  } catch (error) {
    console.error("发送失败：", error);
    sending.value = false;
    speechInteraction.setState("error");
    statusText.value = "发送失败，请检查连接";
  }
}

onMounted(() => {
  conversationIdleTimer = window.setInterval(() => {
    // Assistant processing/playback and ASR work are not user-idle time.
    if (sending.value || speaking.value || asrProcessing.value || playbackInterruptionInProgress || pendingSpeechSegments > 0 || continuousListeningState.value === "speech") return;

    if (wakeWordCommandGate.hasSession && !wakeWordCommandGate.isActiveAt(Date.now())) {
      wakeWordCommandGate.reset();
      continuousListening.setConversationSessionActive(false);
      cancelPendingWakeAcknowledgement();
      wakeWordDetected.value = false;
      continuousListeningStatus.value = "30 秒没有有效人声交流，已回到待机；再次说“桂芬儿”即可唤醒";
    }
  }, 500);

  try {
    const core = window.location.origin;
    const currentDeviceId = getOrCreateDeviceId();
    deviceId.value = currentDeviceId;

    console.log("桂芬儿终端 ID：", currentDeviceId);

    abortController = new AbortController();

    backend = new NestorAdapter({
      core,
      room: ROOM,
      deviceId: currentDeviceId,
      callbacks: {
        onMessage: (text) => {
          addMessage("桂芬儿", text);
          sending.value = false;
          wakeWordCommandGate.markAssistantActivity();
          speechInteraction.setState("idle");
          statusText.value = connected.value
            ? "已收到桂芬儿的回复"
            : "回复已收到，连接正在恢复";
          terminal.speech.speak(text);
        },
        onPairingCode: (code, message) => {
          pairingCode.value = code;
          statusText.value = message;
        },
        onPaired: (value) => {
          paired.value = value;
        },
        onConnectionChange: (value) => {
          connected.value = value;

          if (value) {
            paired.value = true;
            statusText.value = "已连接 Nestor，可以开始交流";
          } else if (paired.value) {
            sending.value = false;
            speechInteraction.setState("idle");
            statusText.value = "连接中断，Nestor 正在自动重连……";
          }
        },
        onError: (error) => {
          console.error("后台适配器运行异常：", error);
          connected.value = false;
          sending.value = false;
          statusText.value = error instanceof Error
            ? `卫星运行异常：${error.message}`
            : "卫星运行异常，请查看浏览器控制台";
        },
        onBehavior: (behavior) => {
          console.log("桂芬儿状态：", behavior);
        },
        onIdentify: () => {
          console.log("桂芬儿正在识别卫星");
        },
      },
    });

    backend.connect(abortController.signal);
  } catch (error) {
    console.error("卫星初始化失败：", error);
    statusText.value = error instanceof Error
      ? `初始化失败：${error.message}`
      : "初始化失败，请查看浏览器控制台";
  }
});

onUnmounted(() => {
  if (conversationIdleTimer !== null) window.clearInterval(conversationIdleTimer);
  conversationIdleTimer = null;
  cancelPendingWakeAcknowledgement();
  abortController?.abort();
  abortController = null;
  backend = null;
  void continuousListening.dispose();
  void wakeWord.dispose();
  void terminal.dispose();
});
</script>

<template>
  <main class="app">
    <header class="header">
      <div class="avatar">桂</div>

      <div>
        <h1>桂芬儿</h1>
        <p>Web Satellite · 网页卫星</p>
      </div>

      <span class="status" :class="{ online: connected }">
        {{ connected ? "已连接" : paired ? "已配对" : "未配对" }}
      </span>
    </header>

    <section class="connection">
      <div class="connection-title">卫星连接状态</div>
      <p>{{ statusText }}</p>

      <div v-if="deviceId" class="device-id">
        <span>当前终端 ID：</span>
        <code>{{ deviceId }}</code>
      </div>

      <div v-if="pairingCode" class="pairing">
        <span>请在 Nestor 中输入配对码</span>
        <strong>{{ pairingCode }}</strong>
      </div>
    </section>

    <section class="voice-panel">
      <div class="voice-info">
        <strong>桂芬儿语音</strong>
        <span>{{ voiceStatus }}</span>
      </div>

      <button type="button" class="voice-toggle" @click="toggleVoice">
        {{ voiceEnabled ? "关闭语音" : "开启语音" }}
      </button>

      <span v-if="speaking" class="speaking-indicator">{{ playbackActive ? "正在播报" : "正在准备语音" }}</span>
    </section>

    <section class="continuous-panel">
      <div class="continuous-info">
        <strong>桂芬儿自主监听</strong>
        <span>{{ continuousListeningStatus }}</span>
        <small>监听状态：{{ continuousListeningStateLabel }}</small>
        <small>唤醒引擎：{{ wakeWordStateLabel }}</small>
        <small>唤醒词“桂芬儿”由本地 Sherpaw 模型识别；未唤醒前不上传环境音</small>
        <small v-if="wakeWordDetected">已检测到唤醒词（仅通过本地人声门控的指令才进入 ASR）</small>
        <small v-if="continuousLastSegmentDurationMs > 0">最近检测到语音：{{ (continuousLastSegmentDurationMs / 1000).toFixed(1) }} 秒</small>
        <small>自主监听与手动录音共用同一条麦克风音频流</small>
        <small>{{ microphoneProcessingStatus }}</small>
        <small v-if="continuousListeningEnabled">本地回声诊断（浏览器处理后的麦克风输入）：实时 {{ formatDbfs(microphoneInputLevelDbfs) }}；本轮播报前基线 {{ formatDbfs(prePlaybackLevelDbfs) }}；本轮播报期间平均 {{ playbackActive ? "正在采集，播报结束后显示" : formatDbfs(playbackInputLevelDbfs) }}</small>
        <small v-if="continuousListeningEnabled">诊断数据仅在浏览器本地计算，不录音、不上传 ASR；dBFS 受自动增益影响，不能单独视为 AEC 消除量</small>
        <small v-if="continuousListeningState === 'paused' || (continuousListeningEnabled && (playbackSpeechCandidateCount > 0 || playbackActive))">
          播报期间本地检测：候选片段 {{ playbackSpeechCandidateCount }} 次；Sherpa 确认 {{ playbackSpeechConfirmedCount }} 次
        </small>
        <small v-if="continuousListeningState === 'paused' || playbackSpeechCandidateCount > 0">{{ playbackSpeechPresenceStatus }}</small>
        <small v-if="continuousListeningState === 'paused'">播报期间只做本地检测，不缓存录音、不调用 ASR、不上传音频；Sherpa VAD 不识别说话者身份</small>
      </div>
      <button
        type="button"
        class="continuous-toggle"
        :class="{ active: continuousListeningEnabled }"
        :disabled="false"
        @click="toggleContinuousListening"
      >
        {{ continuousListeningEnabled ? "关闭自主监听" : "开启自主监听" }}
      </button>
      <small v-if="continuousListeningEnabled">{{ aecDiagnosticStatus }}</small>
      <button
        v-if="continuousListeningEnabled"
        type="button"
        class="continuous-toggle"
        :disabled="aecDiagnosticBusy || speaking || continuousListeningState === 'paused'"
        @click="toggleAecDiagnostic"
      >
        {{ aecDiagnosticBusy ? "正在切换音轨" : aecDiagnosticEnabled ? "切换为 AEC 关闭" : "切换为 AEC 开启" }}
      </button>
    </section>

    <section class="microphone-panel">
      <div class="microphone-info">
        <strong>桂芬儿听觉</strong>
        <span>{{ microphoneStatus }}</span>
        <small>交互状态：{{ speechStateLabel }}</small>
        <small v-if="lastRecordingBytes > 0">最近一次录音：{{ (lastRecordingBytes / 1024).toFixed(1) }} KB</small>
        <small v-if="lastRecordingMimeType">音频格式：{{ lastRecordingMimeType }}</small>
        <small v-if="lastRecordingDurationMs > 0">录音时长：{{ (lastRecordingDurationMs / 1000).toFixed(2) }} 秒</small>
        <small v-if="lastRecordingBytes > 0">{{ lastRecordingSource === "playback-interruption" ? "播报期间插话音频已保留在本地；未通过唤醒授权不会上传 ASR" : "手动录音已完成采集" }}</small>
      </div>
      <div class="microphone-actions">
        <button
          v-if="lastRecordingAudio"
          type="button"
          class="recording-playback"
          @click="downloadLastRecording"
        >
          下载最近录音
        </button>
        <button
          v-if="lastRecordingAudio"
          type="button"
          class="recording-playback"
          @click="toggleRecordingPlayback"
        >
          {{ recordingPlaying ? "停止回放" : "播放刚才的录音" }}
        </button>
        <button
          type="button"
          class="microphone-toggle"
          :class="{ recording: microphoneRecording }"
           :disabled="asrProcessing"
          @click="toggleMicrophone"
        >
          {{ asrProcessing ? "正在识别" : microphoneRecording ? "停止录音" : "开始录音" }}
        </button>
      </div>
    </section>

    <section class="chat">
      <div v-if="messages.length === 0" class="welcome">
        <div class="welcome-icon">✦</div>
        <h2>你好，我是桂芬儿</h2>
        <p>我已经准备好了，随时可以和你交流。</p>
      </div>

      <div
        v-for="(message, index) in messages"
        :key="index"
        class="message"
        :class="message.role === '我' ? 'mine' : 'theirs'"
      >
        <span class="role">{{ message.role }}</span>
        <p>{{ message.text }}</p>
      </div>
    </section>

    <form class="input-area" @submit.prevent="sendMessage">
      <input
        v-model="inputText"
        type="text"
        placeholder="和桂芬儿说点什么……"
        :disabled="!connected"
      />

      <button
        type="submit"
        :disabled="!connected || !inputText.trim() || sending"
      >
        {{ sending ? "发送中" : "发送" }}
      </button>
    </form>

    <footer>桂芬儿 · 我们的第一个卫星终端</footer>
  </main>
</template>
