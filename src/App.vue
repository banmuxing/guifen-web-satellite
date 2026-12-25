<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, toRefs, watch } from "vue";
import { BackendSessionController, type BackendMode } from "./composition/BackendSessionController";
import type { MessageDeliverySnapshot } from "./interaction/SpeechTurnContracts";
import { getOrCreateDeviceId } from "./utils/deviceIdentity";
import { createNestorBackendAdapter } from "./adapters/nestor/createNestorBackendAdapter";
import type { SpeechInteractionState } from "./interaction/SpeechInteraction";
import type { ContinuousListeningState } from "./services/vad/ContinuousListeningService";
import {
  BrowserSatelliteAudioController,
  createBrowserSatelliteAudioState,
} from "./terminal/browser/BrowserSatelliteAudioController";
import { createBrowserSatelliteAudioDependencies } from "./terminal/browser/createBrowserSatelliteAudioDependencies";
import { browserSpeechTurnPolicy } from "./terminal/browser/browserSpeechTurnPolicy";
import { createBrowserTimerScheduler } from "./terminal/browser/createBrowserTimerScheduler";
import CoreTextPanel from "./components/CoreTextPanel.vue";
import type { CoreConversation } from "./core/CoreApiClient.ts";
import { createBrowserCoreDeliveryOutbox } from "./interaction/CoreDeliveryOutbox.ts";
import {
  DEFAULT_VOICE_CAPABILITY_SETTINGS,
  sanitizeVoiceCapabilitySettings,
  type VoiceCapabilitySettings,
} from "./core/VoiceCapabilitySettings.ts";
import {
  fetchQwenVoiceCatalog,
  QWEN_TTS_SPEECH_ENDPOINT,
  type TtsVoiceOption,
} from "./services/tts/QwenVoiceCatalog.ts";
import { OpenAICompatibleTTSProvider } from "./services/tts/OpenAICompatibleTTSProvider.ts";

const ROOM = "study";
const BACKEND_MODE_KEY = "guifen-satellite-backend-mode";
const VOICE_SETTINGS_KEY = "guifen-satellite-voice-capability-settings";

function loadVoiceSettings(): VoiceCapabilitySettings {
  try {
    const stored = window.localStorage.getItem(VOICE_SETTINGS_KEY);
    return sanitizeVoiceCapabilitySettings(stored ? JSON.parse(stored) : null);
  } catch {
    return sanitizeVoiceCapabilitySettings(DEFAULT_VOICE_CAPABILITY_SETTINGS);
  }
}

const voiceSettings = ref<VoiceCapabilitySettings>(loadVoiceSettings());
const voiceSettingsNotice = ref("语音配置保存在当前浏览器终端；保存后需在空闲状态应用。");
const qwenVoiceCatalog = ref<TtsVoiceOption[]>([]);
const qwenVoiceCatalogLoading = ref(false);
const qwenVoiceCatalogStatus = ref("选择 Qwen TTS 后自动读取可用音色。");
const ttsVoicePreviewBusy = ref(false);
const ttsVoicePreviewStatus = ref("");
const isQwenTtsSelected = computed(() =>
  voiceSettings.value.tts.provider === "openai-compatible"
  && voiceSettings.value.tts.endpoint === QWEN_TTS_SPEECH_ENDPOINT
);
const qwenVoiceOptions = computed(() => {
  const options = [...qwenVoiceCatalog.value];
  const selected = voiceSettings.value.tts.voice;
  if (selected && !options.some(option => option.id === selected)) {
    options.unshift({ id: selected, label: `${selected}（当前配置）` });
  }
  return options;
});
let ttsPreviewAudio: HTMLAudioElement | null = null;
let ttsPreviewObjectUrl: string | null = null;
let ttsPreviewAbortController: AbortController | null = null;

function loadBackendMode(): BackendMode {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(BACKEND_MODE_KEY) === "core"
      ? "core"
      : "nestor";
  } catch {
    return "nestor";
  }
}

const backendMode = ref<BackendMode>(loadBackendMode());
const backendModeLabel = computed(() => backendMode.value === "core" ? "Core" : "Nestor");
const messages = ref<{
  role: "桂芬儿" | "我";
  text: string;
  id?: string;
  conversationId?: string;
  turnId?: string;
  sequenceNo?: number;
}[]>([]);
const chatScrollElement = ref<HTMLElement | null>(null);
const currentView = ref<"terminal" | "chat" | "voice">("terminal");
const conversations = ref<CoreConversation[]>([]);
const activeConversationId = ref<string | null>(null);
const conversationsLoading = ref(false);
const conversationActionBusy = ref(false);
const conversationError = ref("");
const inputText = ref("");
const pairingCode = ref<string | null>(null);
const statusText = ref("正在初始化……");
const connectionState = reactive({ paired: false, connected: false, sending: false });
const { paired, connected, sending } = toRefs(connectionState);
const deviceId = ref("");
const deliverySnapshot = ref<MessageDeliverySnapshot>({
  connected: false,
  queuedCount: 0,
  activeMessageId: null,
  blockedByUncertainMessageId: null,
  blockedByFailedMessageId: null,
  messages: [],
});
const HIDDEN_UNCERTAIN_DELIVERIES_KEY = "guifen-satellite-hidden-uncertain-deliveries";
function activeConversationStorageKey(): string {
  return `guifen-satellite-active-conversation:${deviceId.value || "uninitialized"}`;
}
function persistActiveConversation(conversationId: string | null): void {
  try {
    if (conversationId) window.localStorage.setItem(activeConversationStorageKey(), conversationId);
    else window.localStorage.removeItem(activeConversationStorageKey());
  } catch { /* The current page session still works when storage is unavailable. */ }
}
async function restorePreferredConversation(): Promise<void> {
  if (backendMode.value !== "core" || !backendSessionInitialized || !connected.value) return;
  let saved: string | null = null;
  try { saved = window.localStorage.getItem(activeConversationStorageKey()); } catch { /* Ignore unavailable storage. */ }
  if (saved) {
    try {
      const history = await backendSession.selectConversation(saved);
      messages.value = history.map(message => ({
        role: message.role === "user" ? "我" : "桂芬儿",
        text: message.content, id: message.id, conversationId: message.conversationId,
        turnId: message.turnId, sequenceNo: message.sequenceNo,
      }));
      activeConversationId.value = saved;
      scrollChatToLatest(true);
      return;
    } catch {
      persistActiveConversation(null);
    }
  }
  const current = backendSession.getCurrentConversationId();
  if (current) {
    activeConversationId.value = current;
    persistActiveConversation(current);
  }
}

function loadHiddenDeliveryKeys(): string[] {
  try {
    if (typeof window === "undefined") return [];
    const stored = window.localStorage.getItem(HIDDEN_UNCERTAIN_DELIVERIES_KEY);
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((value): value is string =>
      typeof value === "string" && value.length > 0 && value.length <= 200,
    ))].slice(-32);
  } catch {
    return [];
  }
}

const hiddenDeliveryKeys = ref<string[]>(loadHiddenDeliveryKeys());
const showHiddenDeliveryHistory = ref(false);

function deliveryNoticeKey(message: { messageId: string; requestId?: string }): string {
  return message.requestId
    ? `request:${message.requestId}`
    : `message:${message.messageId}`;
}

const uncertainDelivery = computed(() => {
  const messageId = deliverySnapshot.value.blockedByUncertainMessageId;
  if (!messageId) return undefined;
  const message = deliverySnapshot.value.messages.find((item) => item.messageId === messageId);
  return message && !hiddenDeliveryKeys.value.includes(deliveryNoticeKey(message)) ? message : undefined;
});
const hiddenDeliveryRecords = computed(() => {
  const hiddenKeys = new Set(hiddenDeliveryKeys.value);
  return deliverySnapshot.value.messages.filter((message) => hiddenKeys.has(deliveryNoticeKey(message)));
});

function persistHiddenDeliveryKeys(): void {
  try {
    window.localStorage.setItem(
      HIDDEN_UNCERTAIN_DELIVERIES_KEY,
      JSON.stringify(hiddenDeliveryKeys.value.slice(-32)),
    );
  } catch {
    // Hiding remains effective for this page even when browser storage is unavailable.
  }
}

function hideUncertainDelivery(): void {
  const messageId = deliverySnapshot.value.blockedByUncertainMessageId;
  if (!messageId) return;
  const message = deliverySnapshot.value.messages.find((item) => item.messageId === messageId);
  if (!message) return;
  const key = deliveryNoticeKey(message);
  if (hiddenDeliveryKeys.value.includes(key)) return;
  hiddenDeliveryKeys.value = [...hiddenDeliveryKeys.value, key].slice(-32);
  persistHiddenDeliveryKeys();
}

function restoreUncertainDelivery(message: { messageId: string; requestId?: string }): void {
  const key = deliveryNoticeKey(message);
  hiddenDeliveryKeys.value = hiddenDeliveryKeys.value.filter((item) => item !== key);
  persistHiddenDeliveryKeys();
  showHiddenDeliveryHistory.value = false;
}

function deliveryStateLabel(state: string): string {
  const labels: Record<string, string> = {
    queued: "等待发送",
    sending: "正在发送",
    "waiting-reply": "等待回复",
    completed: "已完成",
    failed: "执行失败",
    uncertain: "结果待核实",
    abandoned: "已停止等待",
    skipped: "已跳过",
  };
  return labels[state] ?? "历史请求";
}
const failedDelivery = computed(() => deliverySnapshot.value.messages.find(
  (message) => message.messageId === deliverySnapshot.value.blockedByFailedMessageId,
));

let audioController!: BrowserSatelliteAudioController;
let backendSession!: BackendSessionController;
let backendSessionInitialized = false;
let unsubscribeDelivery = () => {};
let manualSpeechTurnSequence = 0;
const audioState = reactive(createBrowserSatelliteAudioState());
const {
  voiceEnabled,
  voiceStatus,
  speaking,
  playbackActive,
  microphoneStatus,
  asrProcessing,
  speechState,
  lastRecordingBytes,
  lastRecordingDurationMs,
  lastRecordingAudio,
  lastRecordingMimeType,
  lastRecordingSource,
  recordingPlaying,
  continuousListeningState,
  continuousListeningStatus,
  microphoneProcessingStatus,
  microphoneInputLevelDbfs,
  prePlaybackLevelDbfs,
  playbackInputLevelDbfs,
  playbackSpeechCandidateCount,
  playbackSpeechConfirmedCount,
  playbackSpeechPresenceStatus,
  aecDiagnosticEnabled,
  aecDiagnosticBusy,
  aecDiagnosticStatus,
  continuousLastSegmentDurationMs,
  wakeWordState,
  wakeSessionActive,
} = toRefs(audioState);

// These are display projections, not separately maintained state.
// SpeechInteraction owns manual recording state; ContinuousListeningService
// owns the autonomous-listening lifecycle state.
const microphoneRecording = computed(() => speechState.value === "recording");
const continuousListeningEnabled = computed(() => continuousListeningState.value !== "stopped");
const canApplyVoiceSettings = computed(() =>
  !voiceEnabled.value
  && !speaking.value
  && !playbackActive.value
  && !microphoneRecording.value
  && !continuousListeningEnabled.value
  && !asrProcessing.value
);

const speechStateLabel = computed(() => {
  const labels: Record<SpeechInteractionState, string> = {
    idle: "待命",
    recording: "正在录音",
    transcribing: "正在识别",
    recognized: "识别完成，待发送",
    sending: "正在发送",
    "waiting-reply": "等待桂芬儿回复",
    error: "发生错误",
  };
  return labels[speechState.value];
});

const wakeWordStateLabel = computed(() => ({
  disabled: "未运行",
  loading: "正在加载本地模型",
  ready: "本地唤醒已就绪",
  error: "唤醒模型加载失败",
})[wakeWordState.value]);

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

const interactionStatus = computed(() => {
  const snapshot = deliverySnapshot.value;

  if (snapshot.recoveryIncomplete
    || snapshot.blockedByFailedMessageId
    || speechState.value === "error") {
    return {
      key: "attention",
      label: "需要处理",
      detail: snapshot.recoveryIncomplete
        ? "待恢复请求尚未核实，新指令已暂停"
        : "当前交互遇到问题，请查看消息提示",
    };
  }

  if (backendMode.value === "core" && !paired.value) {
    return { key: "pairing", label: "等待配对", detail: "请先在 Core 管理中心授权此终端" };
  }

  if (!connected.value) {
    return {
      key: "connecting",
      label: "正在连接",
      detail: statusText.value || `正在连接 ${backendModeLabel.value}`,
    };
  }

  if (speaking.value || playbackActive.value) {
    return { key: "speaking", label: "正在说话", detail: "桂芬儿正在播报，可以随时打断" };
  }

  if (asrProcessing.value || speechState.value === "transcribing") {
    return { key: "recognizing", label: "正在识别", detail: "正在把语音转换为文字" };
  }

  if (snapshot.activeMessageId || sending.value || speechState.value === "waiting-reply") {
    return {
      key: "thinking",
      label: "正在思考",
      detail: snapshot.queuedCount > 0
        ? `正在等待回复，另有 ${snapshot.queuedCount} 条消息排队`
        : "消息已交付，正在等待桂芬儿回复",
    };
  }

  if (speechState.value === "recognized") {
    return { key: "recognized", label: "识别完成", detail: "识别文字已保留，确认后即可发送" };
  }

  if (microphoneRecording.value
    || continuousListeningState.value === "requesting-permission"
    || continuousListeningState.value === "calibrating"
    || continuousListeningState.value === "listening"
    || continuousListeningState.value === "speech"
    || wakeSessionActive.value) {
    return {
      key: "listening",
      label: "正在聆听",
      detail: continuousListeningState.value === "speech"
        ? "检测到人声，正在判断是否为有效指令"
        : "麦克风在本地监听，唤醒前不会上传环境音",
    };
  }

  return { key: "ready", label: "已就绪", detail: "可以输入文字，或开启语音与桂芬儿交流" };
});

const conversationSwitchBlocked = computed(() => {
  const snapshot = deliverySnapshot.value;
  return Boolean(snapshot.activeMessageId || snapshot.queuedCount > 0
    || snapshot.blockedByFailedMessageId || snapshot.recoveryIncomplete
    || speaking.value || microphoneRecording.value || asrProcessing.value);
});

const activeConversation = computed(() =>
  conversations.value.find((conversation) => conversation.id === activeConversationId.value) ?? null,
);

async function refreshConversations(): Promise<void> {
  if (backendMode.value !== "core" || !connected.value || !backendSessionInitialized) return;
  conversationsLoading.value = true;
  try {
    conversations.value = (await backendSession.listConversations())
      .filter((conversation) => conversation.status === "active");
    const currentId = backendSession.getCurrentConversationId();
    if (currentId) {
      activeConversationId.value = currentId;
      persistActiveConversation(currentId);
    }
  } catch (error) {
    conversationError.value = error instanceof Error ? error.message : "读取聊天列表失败";
  } finally {
    conversationsLoading.value = false;
  }
}

async function createNewConversation(): Promise<void> {
  if (backendMode.value !== "core") {
    conversationError.value = "多会话管理目前需要选择 Core 后端。";
    return;
  }
  if (!connected.value || !backendSessionInitialized) {
    conversationError.value = "Core 尚未连接，暂时不能创建聊天。";
    return;
  }
  if (conversationSwitchBlocked.value || conversationActionBusy.value) {
    conversationError.value = "当前消息或语音交互尚未结束，请完成后再新建聊天。";
    return;
  }
  conversationActionBusy.value = true;
  conversationError.value = "";
  try {
    const conversation = await backendSession.createConversation("新聊天");
    conversations.value = [conversation, ...conversations.value.filter((item) => item.id !== conversation.id)];
    activeConversationId.value = conversation.id;
    persistActiveConversation(conversation.id);
    messages.value = [];
    inputText.value = "";
    currentView.value = "chat";
    statusText.value = "已创建新聊天，可以开始交流。";
  } catch (error) {
    conversationError.value = error instanceof Error ? error.message : "创建聊天失败";
  } finally {
    conversationActionBusy.value = false;
  }
}

async function openConversation(conversation: CoreConversation): Promise<void> {
  if (conversation.id === activeConversationId.value) {
    currentView.value = "chat";
    return;
  }
  if (conversationSwitchBlocked.value || conversationActionBusy.value) {
    conversationError.value = "当前消息或语音交互尚未结束，暂不能切换聊天。";
    return;
  }
  conversationActionBusy.value = true;
  conversationError.value = "";
  try {
    const history = await backendSession.selectConversation(conversation.id);
    messages.value = history.map((message) => ({
      role: message.role === "user" ? "我" : "桂芬儿",
      text: message.content,
      id: message.id,
      conversationId: message.conversationId,
      turnId: message.turnId,
      sequenceNo: message.sequenceNo,
    }));
    activeConversationId.value = conversation.id;
    persistActiveConversation(conversation.id);
    scrollChatToLatest(true);
    inputText.value = "";
    currentView.value = "chat";
  } catch (error) {
    conversationError.value = error instanceof Error ? error.message : "打开聊天失败";
  } finally {
    conversationActionBusy.value = false;
  }
}
async function renameConversation(conversation: CoreConversation): Promise<void> {
  if (backendMode.value !== "core" || !connected.value || conversationActionBusy.value) return;
  const next = window.prompt("重命名聊天", conversation.title || "新聊天");
  if (next === null) return;
  if (!next.trim()) { conversationError.value = "标题不能为空。"; return; }
  conversationActionBusy.value = true;
  try {
    const updated = await backendSession.renameConversation(conversation.id, next.trim());
    conversations.value = conversations.value.map(item => item.id === updated.id ? updated : item);
  } catch (error) {
    conversationError.value = error instanceof Error ? error.message : "重命名聊天失败";
  } finally { conversationActionBusy.value = false; }
}
function formatDbfs(value: number | null): string {
  return value === null ? "等待采集" : value.toFixed(1) + " dBFS";
}

function saveVoiceSettings(): boolean {
  const normalized = sanitizeVoiceCapabilitySettings(voiceSettings.value);
  voiceSettings.value = normalized;
  try {
    window.localStorage.setItem(VOICE_SETTINGS_KEY, JSON.stringify(normalized));
    voiceSettingsNotice.value = "已保存到当前浏览器终端；尚未应用到运行中的音频实例。";
    return true;
  } catch {
    voiceSettingsNotice.value = "保存失败：浏览器存储不可用，本次设置不会生效。";
    return false;
  }
}

function applyVoiceSettings(): void {
  if (!canApplyVoiceSettings.value) {
    voiceSettingsNotice.value = "请先关闭语音播报、自主监听和录音，等待识别任务结束后再应用。";
    return;
  }
  if (!window.confirm("应用语音设置需要刷新 Satellite 页面。Core 会话历史可重新读取；当前页面尚未提交的内容可能丢失。继续吗？")) return;
  if (saveVoiceSettings()) window.location.reload();
}

function resetVoiceSettings(): void {
  voiceSettings.value = sanitizeVoiceCapabilitySettings(DEFAULT_VOICE_CAPABILITY_SETTINGS);
  voiceSettingsNotice.value = "已恢复当前版本的安全默认值；请保存并应用后生效。";
}

async function refreshQwenVoiceCatalog(): Promise<void> {
  if (!isQwenTtsSelected.value) {
    qwenVoiceCatalogStatus.value = "当前 Provider 不是内置 Qwen TTS 代理，未请求音色目录。";
    return;
  }
  qwenVoiceCatalogLoading.value = true;
  qwenVoiceCatalogStatus.value = "正在读取 Qwen 可用音色……";
  try {
    const options = await fetchQwenVoiceCatalog();
    qwenVoiceCatalog.value = options;
    const currentVoice = voiceSettings.value.tts.voice;
    if (!currentVoice) {
      voiceSettings.value.tts.voice = options.find(option => option.id === "vivian")?.id ?? options[0].id;
      saveVoiceSettings();
    }
    qwenVoiceCatalogStatus.value = `已从 Qwen 服务读取 ${options.length} 个可用音色。`;
  } catch (error) {
    qwenVoiceCatalogStatus.value = error instanceof Error
      ? `音色目录暂不可用：${error.message}。当前音色已保留，可稍后重试。`
      : "音色目录暂不可用；当前音色已保留，可稍后重试。";
  } finally {
    qwenVoiceCatalogLoading.value = false;
  }
}

function handleTtsVoiceChange(value: string): void {
  stopTtsVoicePreview("音色已更改，试听已停止。");
  voiceSettings.value.tts.voice = value;
  saveVoiceSettings();
}

function stopTtsVoicePreview(status = "试听已停止。"): void {
  ttsPreviewAbortController?.abort();
  ttsPreviewAbortController = null;
  if (ttsPreviewAudio) {
    ttsPreviewAudio.onended = null;
    ttsPreviewAudio.onerror = null;
    ttsPreviewAudio.pause();
    ttsPreviewAudio.src = "";
    ttsPreviewAudio = null;
  }
  if (ttsPreviewObjectUrl) {
    URL.revokeObjectURL(ttsPreviewObjectUrl);
    ttsPreviewObjectUrl = null;
  }
  ttsVoicePreviewBusy.value = false;
  if (status) ttsVoicePreviewStatus.value = status;
}

async function previewTtsVoice(): Promise<void> {
  if (!isQwenTtsSelected.value || !voiceSettings.value.tts.voice || ttsVoicePreviewBusy.value) return;
  stopTtsVoicePreview("");
  const controller = new AbortController();
  ttsPreviewAbortController = controller;
  ttsVoicePreviewBusy.value = true;
  ttsVoicePreviewStatus.value = "正在生成音色试听……";
  const voice = voiceSettings.value.tts.voice;
  try {
    const provider = new OpenAICompatibleTTSProvider({
      id: "qwen-tts-voice-preview",
      name: "Qwen TTS 音色试听",
      endpoint: voiceSettings.value.tts.endpoint,
      model: voiceSettings.value.tts.model || "qwen3-tts-customvoice",
      voice,
      speed: voiceSettings.value.tts.speed,
      responseFormat: "wav",
    });
    const audioData = await provider.synthesize("你好，我是桂芬儿。很高兴认识你。", controller.signal);
    if (controller.signal.aborted) return;
    const objectUrl = URL.createObjectURL(new Blob([audioData], { type: "audio/wav" }));
    const audio = new Audio(objectUrl);
    ttsPreviewAudio = audio;
    ttsPreviewObjectUrl = objectUrl;
    audio.onended = () => {
      if (ttsPreviewAudio === audio) stopTtsVoicePreview("试听完成。");
    };
    audio.onerror = () => {
      if (ttsPreviewAudio === audio) stopTtsVoicePreview("音频播放失败，请检查浏览器音频输出。");
    };
    await audio.play();
    ttsVoicePreviewStatus.value = `正在试听：${voice}`;
  } catch (error) {
    if (!controller.signal.aborted) {
      stopTtsVoicePreview(error instanceof Error ? `试听失败：${error.message}` : "试听失败，请检查 TTS 服务。");
    }
  } finally {
    if (ttsPreviewAbortController === controller) ttsPreviewAbortController = null;
    if (!ttsPreviewAudio) ttsVoicePreviewBusy.value = false;
  }
}

function handleTtsProviderChange(value: string): void {
  stopTtsVoicePreview("TTS Provider 已切换。");
  const current = voiceSettings.value.tts;
  const edgeEndpoint = "/core/voice/edge-tts/v1/audio/speech";
  const qwenEndpoint = QWEN_TTS_SPEECH_ENDPOINT;
  if (value === "openai-compatible") {
    if (current.endpoint === edgeEndpoint) current.endpoint = qwenEndpoint;
    if (current.model === "tts-1") current.model = "qwen3-tts-customvoice";
    if (current.voice === "zh-CN-XiaoxiaoNeural") current.voice = "vivian";
    current.responseFormat = "wav";
  } else if (value === "edge-tts") {
    if (current.endpoint === qwenEndpoint) current.endpoint = edgeEndpoint;
    if (current.model === "qwen3-tts-customvoice") current.model = "tts-1";
    if (current.voice === "vivian") current.voice = "zh-CN-XiaoxiaoNeural";
    current.responseFormat = "mp3";
  }
  current.provider = value === "openai-compatible" ? "openai-compatible" : "edge-tts";
  if (isQwenTtsSelected.value) void refreshQwenVoiceCatalog();
}

function handleAsrProviderChange(value: string): void {
  const current = voiceSettings.value.asr;
  const previous = current.provider;
  const defaultEndpoints: Record<VoiceCapabilitySettings["asr"]["provider"], string> = {
    "faster-whisper": "/core/voice/asr/v1/audio/transcriptions",
    sensevoice: "/core/voice/sensevoice/v1/audio/transcriptions",
    "openai-compatible": "/v1/audio/transcriptions",
  };
  const next = value === "sensevoice" || value === "openai-compatible" ? value : "faster-whisper";
  if (current.endpoint === defaultEndpoints[previous]) current.endpoint = defaultEndpoints[next];
  current.provider = next;
  if (next === "sensevoice") {
    current.model = "";
    current.language = "auto";
    voiceSettingsNotice.value = "已选择 SenseVoice Small；请求将通过 Core 设备认证代理访问 Windows 9001。";
  } else {
    if (current.model === "funasr-gguf") current.model = "";
    if (current.language === "auto") current.language = "zh";
  }
}

audioController = new BrowserSatelliteAudioController(audioState, {
  isBackendConnected: () => connected.value,
  isMessageSending: () => sending.value
    || deliverySnapshot.value.queuedCount > 0
    || deliverySnapshot.value.blockedByFailedMessageId !== null
    || deliverySnapshot.value.recoveryIncomplete === true,
  onRecognizedText: sendRecognizedText,
  onWakeAcknowledgementDue: () => {
    // Nestor 0.7.0 has no notificationId-correlated unsolicited response.
    // Do not send a wake acknowledgement that could be mistaken for a user reply.
    if (deliverySnapshot.value.activeMessageId
      || deliverySnapshot.value.queuedCount > 0
      || deliverySnapshot.value.blockedByFailedMessageId
      || deliverySnapshot.value.recoveryIncomplete) {
      continuousListeningStatus.value = "已唤醒；上一条消息仍在处理，新指令将按顺序排队";
      return;
    }
    continuousListeningStatus.value = "已唤醒，请直接说出你的指令";
    statusText.value = "桂芬儿已唤醒，正在等待你的指令";
  },
}, createBrowserSatelliteAudioDependencies(browserSpeechTurnPolicy, voiceSettings.value));

function initializeBackendSession(currentDeviceId: string): void {
  if (backendSessionInitialized) return;
  backendSession = new BackendSessionController({
    mode: backendMode.value,
    state: connectionState,
    deviceId: currentDeviceId,
    coreOrigin: window.location.origin,
    ...(backendMode.value === "core" ? {
      coreOutbox: createBrowserCoreDeliveryOutbox(currentDeviceId),
    } : {}),
    nestorRoom: ROOM,
    createNestorAdapter: (options) => createNestorBackendAdapter({
      core: window.location.origin,
      room: ROOM,
      ...options,
    }),
    scheduler: createBrowserTimerScheduler(),
    callbacks: {
      onHistory: (history) => {
        messages.value = history.map((message) => ({
          role: message.role === "user" ? "我" : "桂芬儿",
          text: message.content,
          id: message.id,
          conversationId: message.conversationId,
          turnId: message.turnId,
          sequenceNo: message.sequenceNo,
        }));
        scrollChatToLatest(true);
      },
      onConversationChange: (conversationId) => {
        activeConversationId.value = conversationId;
        persistActiveConversation(conversationId);
      },
      onMessage: (text, responseConversationId, responseTurnId) => {
        if (responseConversationId && responseConversationId !== activeConversationId.value) {
          // Core already persisted this reply under another conversation.
          // Never render or speak it in the currently open chat.
          void refreshConversations();
          return;
        }
        if (responseTurnId && messages.value.some(message =>
          message.role === "桂芬儿" && message.turnId === responseTurnId)) {
          // The restored response was already present in the history snapshot.
          return;
        }
        addMessage("桂芬儿", text);
        void refreshConversations();
        audioController.markAssistantActivity();
        audioController.setSpeechState("idle");
        statusText.value = connected.value
          ? `已收到 ${backendModeLabel.value} 的回复`
          : "回复已收到，连接正在恢复";
        audioController.speak(text);
      },
      onPairingCode: (code, message) => {
        pairingCode.value = code;
        statusText.value = message;
      },
      onPaired: (value) => {
        connectionState.paired = value;
      },
      onConnectionChange: (value) => {
        if (value) {
          void refreshConversations();
          void restorePreferredConversation();
          statusText.value = `已连接 ${backendModeLabel.value}，可以开始交流`;
        } else if (paired.value) {
          audioController.setSpeechState("idle");
          statusText.value = `${backendModeLabel.value} 连接中断，正在等待恢复……`;
        }
      },
      onError: (error) => {
        console.error("后台适配器运行异常：", error);
        statusText.value = error instanceof Error
          ? `${backendModeLabel.value} 连接异常：${error.message}`
          : "卫星运行异常，请查看浏览器控制台";
      },
      onRequestFailed: (failure) => {
        statusText.value = failure.message || failure.code;
      },
      onRequestAbandoned: (message) => {
        statusText.value = message;
        audioController.setSpeechState("idle");
      },
    },
  });

  backendSessionInitialized = true;
  deliverySnapshot.value = backendSession.getSnapshot();
  unsubscribeDelivery = backendSession.subscribe((snapshot) => {
    deliverySnapshot.value = snapshot;
    sending.value = snapshot.activeMessageId !== null;

    // Historical uncertainty is rendered in its dedicated warning panel.
    // It must never overwrite the live status of a newer request or its reply.
    if (snapshot.blockedByFailedMessageId) {
      const message = snapshot.messages.find((item) => item.messageId === snapshot.blockedByFailedMessageId);
      const failure = message?.failure;
      statusText.value = failure
        ? `本条消息未执行（${failure.code}）：${failure.message}`
        : message && "text" in message
          ? `“${message.text}”未被后台接受；为保持指令顺序，后续消息已暂停`
          : "消息未被后台接受；后续消息已暂停";
      audioController.setSpeechState("error");
    } else if (snapshot.activeMessageId) {
      audioController.setSpeechState("waiting-reply");
      if (snapshot.queuedCount > 0) {
        statusText.value = `正在等待当前回复，另有 ${snapshot.queuedCount} 条消息按顺序排队`;
      }
    }
  });

  backendSession.connect();
}

function scrollChatToLatest(force = false): void {
  void nextTick(() => {
    const element = chatScrollElement.value;
    if (!element) return;

    const distanceFromBottom = element.scrollHeight - element.scrollTop - element.clientHeight;
    // New incoming content follows the conversation only when the reader is
    // already near the bottom. Explicit user sends and history restoration force it.
    if (!force && distanceFromBottom > 120) return;
    element.scrollTo({
      top: element.scrollHeight,
      behavior: force ? "smooth" : "auto",
    });
  });
}

watch(
  () => currentView.value,
  (view) => {
    if (view === "chat") scrollChatToLatest(true);
  },
  { flush: "post" },
);

watch(
  () => messages.value.length,
  () => scrollChatToLatest(false),
  { flush: "post" },
);

function addMessage(role: "桂芬儿" | "我", text: string) {
  messages.value.push({ role, text });
}

function toggleVoice() {
  audioController.toggleVoice();
}

async function toggleMicrophone() {
  if (deliverySnapshot.value.recoveryIncomplete && !microphoneRecording.value) {
    microphoneStatus.value = "恢复不完整，语音输入已暂停；请先核实 Core 待恢复请求";
    return;
  }
  await audioController.toggleMicrophone();
}

async function sendRecognizedText(recognizedText: string, turnId?: string): Promise<void> {
  audioController.cancelPendingWakeAcknowledgement();
  if (conversationActionBusy.value) {
    inputText.value = recognizedText;
    audioController.setSpeechState("recognized");
    microphoneStatus.value = "聊天正在切换或创建；识别文字已保留，尚未提交。";
    return;
  }
  if (deliverySnapshot.value.recoveryIncomplete) {
    audioController.setSpeechState("error");
    microphoneStatus.value = "恢复不完整，语音指令未派发；请先核实 Core 待恢复请求";
    return;
  }
  if (!paired.value || !connected.value) {
    inputText.value = recognizedText;
    audioController.setSpeechState("recognized");
    microphoneStatus.value = "语音识别完成，但后台尚未连接；识别文字已放入输入框";
    return;
  }

  const accepted = backendSession.enqueueUserSpeech({
    turnId: turnId ?? `manual-speech-${++manualSpeechTurnSequence}`,
    text: recognizedText,
    state: "finalized",
  });
  if (!accepted) {
    audioController.setSpeechState("error");
    inputText.value = recognizedText;
    microphoneStatus.value = "消息队列已满或当前无法接收；识别文字已保留在输入框";
    return;
  }

  addMessage("我", recognizedText);
  scrollChatToLatest(true);
  if (deliverySnapshot.value.blockedByFailedMessageId) {
    audioController.setSpeechState("error");
    microphoneStatus.value = "语音指令已排队；前一条明确失败的消息需要处置";
    return;
  }
  audioController.setSpeechState("waiting-reply");
  statusText.value = deliverySnapshot.value.queuedCount > 0
    ? `语音指令已进入队列，当前有 ${deliverySnapshot.value.queuedCount} 条消息等待处理`
    : "语音指令已交付，等待桂芬儿回复……";
  microphoneStatus.value = "语音识别完成，已进入有序消息队列";
}

async function toggleContinuousListening() {
  if (deliverySnapshot.value.recoveryIncomplete && !continuousListeningEnabled.value) {
    continuousListeningStatus.value = "恢复不完整，自主监听已暂停；请先核实 Core 待恢复请求";
    return;
  }
  await audioController.toggleContinuousListening();
}

async function toggleAecDiagnostic() {
  await audioController.toggleAecDiagnostic();
}

async function toggleRecordingPlayback() {
  await audioController.toggleRecordingPlayback();
}

function downloadLastRecording() {
  const audio = audioState.lastRecordingAudio;
  if (!audio) return;

  const extension = audioState.lastRecordingMimeType.includes("wav")
    ? "wav"
    : audioState.lastRecordingMimeType.includes("mp4")
      ? "m4a"
      : "webm";
  const url = URL.createObjectURL(new Blob([audio.bytes], { type: audio.mimeType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `guifen-recording-${new Date().toISOString().replace(/[:.]/g, "-")}.${extension}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  audioController.markRecordingDownloaded();
}

function sendMessage() {
  if (conversationActionBusy.value) {
    conversationError.value = "聊天正在切换或创建，请稍候再发送。";
    return;
  }
  const text = inputText.value.trim();
  if (!text || !paired.value || !connected.value) return;

  const accepted = backendSession.enqueueUserText(text);
  if (!accepted) {
    statusText.value = "消息队列已满或当前无法接收；请稍后重试";
    return;
  }

  addMessage("我", text);
  scrollChatToLatest(true);
  inputText.value = "";
  if (deliverySnapshot.value.blockedByFailedMessageId) {
    audioController.setSpeechState("error");
    return;
  }
  audioController.setSpeechState("waiting-reply");
  statusText.value = deliverySnapshot.value.queuedCount > 0
    ? `消息已进入队列，当前有 ${deliverySnapshot.value.queuedCount} 条消息等待处理`
    : "消息已发送，等待桂芬儿回复……";
}

function recoverCoreUncertain(): void {
  void backendSession.recoverUncertain();
}

function resolveUncertainAsCompleted() {
  const messageId = deliverySnapshot.value.blockedByUncertainMessageId;
  if (!messageId) return;
  backendSession.resolveUncertain(messageId, "confirmed-completed");
}

function resolveUncertainAsNotSent() {
  const messageId = deliverySnapshot.value.blockedByUncertainMessageId;
  if (!messageId) return;
  const confirmed = window.confirm(
    "只有在你能确认后台完全没有执行这条消息时才继续。若后台实际已执行，重新发送可能造成重复操作。确定要重新排队吗？",
  );
  if (confirmed) backendSession.resolveUncertain(messageId, "confirmed-not-sent");
}
function retryFailedDelivery() {
  const messageId = deliverySnapshot.value.blockedByFailedMessageId;
  if (messageId) backendSession.retryFailed(messageId);
}

function handleBackendModeChange(value: string): void {
  const nextMode: BackendMode = value === "core" ? "core" : "nestor";
  if (nextMode === backendMode.value) return;
  const snapshot = deliverySnapshot.value;
  if (snapshot.activeMessageId || snapshot.queuedCount > 0
    || snapshot.blockedByFailedMessageId
    || snapshot.recoveryIncomplete
    || speaking.value || microphoneRecording.value || asrProcessing.value
    || continuousListeningEnabled.value) {
    statusText.value = "切换后台前，请先完成当前消息、停止播报/录音并关闭自主监听。";
    return;
  }
  try {
    window.localStorage.setItem(BACKEND_MODE_KEY, nextMode);
    window.location.reload();
  } catch {
    statusText.value = "无法保存后台选择，请检查浏览器本地存储权限。";
  }
}

function handleCoreAuthenticated(): void {
  if (!deviceId.value || backendSessionInitialized) return;
  connectionState.paired = true;
  initializeBackendSession(deviceId.value);
}

function handleCorePairingChanged(): void {
  // Recreate the selected session only after Core has confirmed the new cookie.
  // A full reload disposes the stale 401 session before the authenticated one starts.
  window.location.reload();
}

function skipFailedDelivery() {
  const messageId = deliverySnapshot.value.blockedByFailedMessageId;
  if (!messageId) return;
  const confirmed = window.confirm("跳过这条未发送的消息后，后续指令将继续执行。确定跳过吗？");
  if (confirmed) backendSession.skipFailed(messageId);
}

onMounted(() => {
  audioController.start();
  if (isQwenTtsSelected.value) void refreshQwenVoiceCatalog();

  try {
    const currentDeviceId = getOrCreateDeviceId();
    deviceId.value = currentDeviceId;
    console.log("桂芬儿终端 ID：", currentDeviceId);

    if (backendMode.value === "nestor") {
      initializeBackendSession(currentDeviceId);
    } else {
      connectionState.paired = false;
      connectionState.connected = false;
      statusText.value = "正在检查 Core 设备配对状态；配对成功后才启动正式会话。";
    }
  } catch (error) {
    console.error("卫星初始化失败：", error);
    statusText.value = error instanceof Error
      ? `初始化失败：${error.message}`
      : "初始化失败，请查看浏览器控制台";
  }
});

onUnmounted(() => {
  stopTtsVoicePreview("");
  unsubscribeDelivery();
  backendSession?.dispose();
  void audioController.dispose();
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

    <nav class="workspace-nav" aria-label="卫星工作空间">
      <button type="button" :class="{ active: currentView === 'terminal' }" @click="currentView = 'terminal'">
        <span aria-hidden="true">⌘</span> 终端
      </button>
      <button type="button" :class="{ active: currentView === 'chat' }" @click="currentView = 'chat'">
        <span aria-hidden="true">✦</span> 聊天
      </button>
      <button type="button" :class="{ active: currentView === 'voice' }" @click="currentView = 'voice'">
        <span aria-hidden="true">♫</span> 语音中心
      </button>
    </nav>

    <section v-if="currentView === 'terminal'" class="terminal-workspace">
    <details v-if="backendMode === 'core'" class="core-test-drawer" :open="!paired">
      <summary>Core 配对与独立管理面板</summary>
      <CoreTextPanel
        @authenticated="handleCoreAuthenticated"
        @paired="handleCorePairingChanged"
        @revoked="handleCorePairingChanged"
      />
    </details>

    <section class="connection">
      <div class="connection-title">卫星连接状态 · 当前后端：{{ backendModeLabel }}</div>
      <label class="backend-selector">
        选择后台
        <select :value="backendMode" @change="handleBackendModeChange(($event.target as HTMLSelectElement).value)">
          <option value="nestor">Nestor（默认兼容）</option>
          <option value="core">桂芬儿 Core（统一中枢）</option>
        </select>
      </label>
      <p>{{ statusText }}</p>
      <div v-if="backendMode === 'core' && deliverySnapshot.blockedByFailedMessageId" class="delivery-actions">
        <button type="button" @click="skipFailedDelivery">跳过这条已确认未执行的消息，继续交流</button>
        <small>原失败记录仍保留在本地有限历史中；跳过不会重新提交该消息。</small>
      </div>
      <small v-if="backendMode === 'nestor'" class="legacy-delivery-note">Nestor 兼容模式采用单飞 FIFO；Nestor 0.7.0 不提供 requestId，尚不能严格验证每条回复的请求归属。</small>
      <small v-else class="legacy-delivery-note">Core 模式使用 requestId 关联、幂等提交和原请求状态查询；未知结果不会自动重发。</small>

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
        <small v-if="wakeSessionActive">唤醒会话已激活（仅通过本地人声门控的指令才进入 ASR）</small>
        <small v-if="continuousLastSegmentDurationMs > 0">最近检测到语音：{{ (continuousLastSegmentDurationMs / 1000).toFixed(1) }} 秒</small>
        <small>自主监听与手动录音共用同一条麦克风音频流</small>
        <small>{{ microphoneProcessingStatus }}</small>
        <small v-if="continuousListeningEnabled">本地回声诊断（浏览器处理后的麦克风输入）：实时 {{ formatDbfs(microphoneInputLevelDbfs) }}；本轮播报前基线 {{ formatDbfs(prePlaybackLevelDbfs) }}；本轮播报期间平均 {{ playbackActive ? "正在采集，播报结束后显示" : formatDbfs(playbackInputLevelDbfs) }}</small>
        <small v-if="continuousListeningEnabled">诊断数据仅在浏览器本地计算，不录音、不上传 ASR；dBFS 受自动增益影响，不能单独视为 AEC 消除量</small>
        <small v-if="continuousListeningState === 'paused' || (continuousListeningEnabled && (playbackSpeechCandidateCount > 0 || playbackActive))">
          播报期间本地检测：候选片段 {{ playbackSpeechCandidateCount }} 次；Sherpa 确认 {{ playbackSpeechConfirmedCount }} 次
        </small>
        <small v-if="continuousListeningState === 'paused' || playbackSpeechCandidateCount > 0">{{ playbackSpeechPresenceStatus }}</small>
        <small v-if="continuousListeningState === 'paused'">播报期间先做本地检测；候选音频仅在内存暂存，经过唤醒授权后才进入 ASR；Sherpa VAD 不识别说话者身份</small>
      </div>
      <button
        type="button"
        class="continuous-toggle"
        :class="{ active: continuousListeningEnabled }"
        :disabled="deliverySnapshot.recoveryIncomplete && !continuousListeningEnabled"
        @click="toggleContinuousListening"
      >
        {{ continuousListeningEnabled ? "关闭自主监听" : deliverySnapshot.recoveryIncomplete ? "恢复期间已暂停监听" : "开启自主监听" }}
      </button>
      <small v-if="deliverySnapshot.recoveryIncomplete">恢复不完整期间禁止开启自主监听；若监听此前已开启，仍可关闭。</small>
      <small v-if="continuousListeningEnabled">{{ aecDiagnosticStatus }}</small>
      <button
        v-if="continuousListeningEnabled"
        type="button"
        class="continuous-toggle"
        :disabled="aecDiagnosticBusy || aecDiagnosticEnabled === null || speaking || continuousListeningState === 'paused'"
        @click="toggleAecDiagnostic"
      >
        {{ aecDiagnosticBusy ? "正在切换音轨" : aecDiagnosticEnabled === null ? "AEC 状态未知" : aecDiagnosticEnabled ? "切换为 AEC 关闭" : "切换为 AEC 开启" }}
      </button>
    </section>

    <section class="microphone-panel">
      <div class="microphone-info">
        <strong>桂芬儿听觉</strong>
        <span>{{ microphoneStatus }}</span>
        <small v-if="deliverySnapshot.recoveryIncomplete" class="recovery-input-note">恢复期间已暂停手动录音；待恢复请求核实完成后才能重新开启。</small>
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
          :disabled="asrProcessing || (deliverySnapshot.recoveryIncomplete && !microphoneRecording)"
          @click="toggleMicrophone"
        >
          {{ asrProcessing ? "正在识别" : microphoneRecording ? "停止录音" : "开始录音" }}
        </button>
      </div>
    </section>

    </section>

    <section v-else-if="currentView === 'voice'" class="voice-center-workspace">
      <header class="voice-center-header">
        <div>
          <span class="voice-center-eyebrow">SATELLITE · AUDIO CAPABILITIES</span>
          <h2>语音能力中心</h2>
          <p>管理当前终端的识别、合成与本地语音活动检测配置。</p>
        </div>
        <span class="voice-center-runtime">{{ voiceEnabled ? "语音已开启" : "语音未开启" }}</span>
      </header>

      <div class="voice-center-notice" role="status">{{ voiceSettingsNotice }}</div>
      <div class="voice-center-grid">
        <article class="voice-settings-card">
          <div class="voice-settings-card-heading"><span>01 / INPUT</span><h3>语音识别 · ASR</h3></div>
          <label>识别 Provider
            <select :value="voiceSettings.asr.provider" @change="handleAsrProviderChange(($event.target as HTMLSelectElement).value)">
              <option value="faster-whisper">本地 Faster-Whisper（现有默认 / 回退）</option>
              <option value="sensevoice">SenseVoice Small（FunASR GGUF）</option>
              <option value="openai-compatible">自定义 OpenAI 兼容 ASR</option>
            </select>
          </label>
          <label>服务接口地址
            <input v-model="voiceSettings.asr.endpoint" type="text" maxlength="2048" placeholder="/v1/audio/transcriptions 或 https://..." />
          </label>
          <label>模型 ID（服务端要求时填写）
            <input v-model="voiceSettings.asr.model" type="text" maxlength="128" placeholder="留空表示由服务端选择" />
          </label>
          <label>识别语言
            <select v-model="voiceSettings.asr.language">
              <option value="zh">中文</option><option value="en">English</option><option value="ja">日本語</option><option value="auto">自动 / 服务端默认</option>
            </select>
          </label>
          <p class="voice-settings-help">SenseVoice 使用经 Core 设备认证的同源代理 /core/voice/sensevoice/ 转发到 Windows 语音主机 9001；浏览器录音先在本地转换为 WAV。先运行 tools/windows/start-sensevoice-http.ps1；Faster-Whisper 9000 保留为回退。ASR 只在手动录音或本地唤醒授权后收到音频。</p>
        </article>

        <article class="voice-settings-card">
          <div class="voice-settings-card-heading"><span>02 / OUTPUT</span><h3>语音合成 · TTS</h3></div>
          <label>合成 Provider
            <select :value="voiceSettings.tts.provider" @change="handleTtsProviderChange(($event.target as HTMLSelectElement).value)">
              <option value="edge-tts">Microsoft Edge-TTS（现有默认）</option>
              <option value="openai-compatible">OpenAI 兼容 TTS（Qwen 等）</option>
            </select>
          </label>
          <label>服务接口地址
            <input v-model="voiceSettings.tts.endpoint" type="text" maxlength="2048" placeholder="/core/voice/qwen-tts/v1/audio/speech 或 https://..." />
          </label>
          <label>模型 ID
            <input v-model="voiceSettings.tts.model" type="text" maxlength="128" placeholder="留空表示由服务端选择" />
          </label>
          <label v-if="isQwenTtsSelected">音色选择
            <select :value="voiceSettings.tts.voice" :disabled="qwenVoiceCatalogLoading || qwenVoiceOptions.length === 0" @change="handleTtsVoiceChange(($event.target as HTMLSelectElement).value)">
              <option v-for="voice in qwenVoiceOptions" :key="voice.id" :value="voice.id">{{ voice.label }} · {{ voice.id }}</option>
            </select>
          </label>
          <label v-else>音色 / Speaker ID
            <input v-model="voiceSettings.tts.voice" type="text" maxlength="128" placeholder="按 TTS 服务实际要求填写" />
          </label>
          <div v-if="isQwenTtsSelected" class="voice-catalog-actions">
            <button type="button" class="voice-secondary-action" :disabled="qwenVoiceCatalogLoading" @click="refreshQwenVoiceCatalog">
              {{ qwenVoiceCatalogLoading ? "正在获取音色…" : "刷新音色列表" }}
            </button>
            <button type="button" class="voice-secondary-action" :disabled="!voiceSettings.tts.voice || ttsVoicePreviewBusy" @click="previewTtsVoice">
              {{ ttsVoicePreviewBusy ? "正在试听…" : "试听当前音色" }}
            </button>
            <button v-if="ttsVoicePreviewBusy" type="button" class="voice-secondary-action" @click="stopTtsVoicePreview()">停止试听</button>
          </div>
          <p v-if="isQwenTtsSelected" class="voice-settings-help" role="status" aria-live="polite">
            {{ qwenVoiceCatalogStatus }} {{ ttsVoicePreviewStatus }}
          </p>
          <label>输出音频格式
            <select v-model="voiceSettings.tts.responseFormat">
              <option value="mp3">MP3</option>
              <option value="wav">WAV</option>
            </select>
          </label>
          <label>语速 <output>{{ voiceSettings.tts.speed.toFixed(2) }}×</output>
            <input v-model.number="voiceSettings.tts.speed" type="range" min="0.5" max="2" step="0.05" />
          </label>
          <p class="voice-settings-help">兼容 Provider 使用 OpenAI Audio Speech 请求格式；MP3/WAV 按服务端能力选择。若 Qwen 服务只接受 WAV，请在这里切换为 WAV；接口不兼容时仍需专用 Adapter。</p>
        </article>

        <article class="voice-settings-card voice-settings-card-wide">
          <div class="voice-settings-card-heading"><span>03 / LOCAL DETECTION</span><h3>语音活动检测 · VAD</h3></div>
          <div class="voice-vad-grid">
            <label>RMS 结束静音（毫秒）
              <input v-model.number="voiceSettings.vad.rms.silenceDurationMs" type="number" min="100" max="5000" step="50" />
            </label>
            <label>最短有效语音（毫秒）
              <input v-model.number="voiceSettings.vad.rms.minimumSpeechDurationMs" type="number" min="100" max="2000" step="25" />
            </label>
            <label>RMS 起声下限
              <input v-model.number="voiceSettings.vad.rms.minimumSpeechRms" type="number" min="0.001" max="0.1" step="0.001" />
            </label>
            <label>噪声底倍数
              <input v-model.number="voiceSettings.vad.rms.noiseMultiplier" type="number" min="1.1" max="10" step="0.1" />
            </label>
            <label>Sherpa Silero 灵敏度阈值
              <input v-model.number="voiceSettings.vad.silero.threshold" type="number" min="0.1" max="0.9" step="0.05" />
            </label>
            <label>Silero 最短静音（秒）
              <input v-model.number="voiceSettings.vad.silero.minSilenceDuration" type="number" min="0.1" max="3" step="0.05" />
            </label>
            <label>Silero 最短语音（秒）
              <input v-model.number="voiceSettings.vad.silero.minSpeechDuration" type="number" min="0.05" max="2" step="0.05" />
            </label>
          </div>
          <p class="voice-settings-help">RMS 负责候选片段边界，Sherpa Silero 负责本地人声确认；Sherpaw 唤醒词检测保持独立，不受这些参数替换。</p>
        </article>
      </div>

      <div class="voice-center-actions">
        <button type="button" class="voice-secondary-action" @click="resetVoiceSettings">恢复默认</button>
        <button type="button" class="voice-secondary-action" @click="saveVoiceSettings">保存设置</button>
        <button type="button" class="voice-primary-action" :disabled="!canApplyVoiceSettings" @click="applyVoiceSettings">保存并应用</button>
      </div>
      <p class="voice-center-footnote">配置按当前浏览器终端单独保存，不包含 API Key。界面显示“已选择”不等于服务在线；ASR/TTS 是否可用以实际请求结果为准。应用配置需要刷新页面，且仅在音频交互空闲时允许执行。</p>
    </section>

    <section v-else class="chat-workspace">
      <aside class="conversation-sidebar" aria-label="聊天列表">
        <button type="button" class="new-chat-button"
          :disabled="backendMode !== 'core' || !connected || conversationActionBusy || conversationSwitchBlocked"
          @click="createNewConversation">
          <span aria-hidden="true">＋</span> 新建聊天
        </button>
        <p v-if="backendMode !== 'core'" class="conversation-hint">切换到 Core 后端即可使用多会话。</p>
        <p v-else-if="!connected" class="conversation-hint">连接 Core 后显示聊天历史。</p>
        <div class="conversation-list-heading"><span>最近聊天</span>
          <button type="button" :disabled="conversationsLoading || !connected" @click="refreshConversations">刷新</button>
        </div>
        <p v-if="conversationsLoading" class="conversation-hint">正在读取聊天……</p>
        <p v-else-if="conversations.length === 0 && backendMode === 'core'" class="conversation-hint">还没有聊天，点击上方创建第一段对话。</p>
        <div v-for="conversation in conversations" :key="conversation.id"
          class="conversation-item" :class="{ active: conversation.id === activeConversationId }"
          role="button" tabindex="0"
          :aria-disabled="conversationActionBusy || (conversation.id !== activeConversationId && conversationSwitchBlocked)"
          @click="openConversation(conversation)"
          @keydown.enter.prevent="openConversation(conversation)"
          @keydown.space.prevent="openConversation(conversation)">
          <span class="conversation-item-title">{{ conversation.title || '新聊天' }}</span>
          <small>{{ new Date(conversation.updatedAt).toLocaleDateString() }}</small>
          <span class="conversation-item-actions">
            <button type="button" @click.stop="renameConversation(conversation)">重命名</button>
          </span>
        </div>
        <p v-if="conversationError" class="conversation-error" role="alert">{{ conversationError }}</p>
      </aside>

      <section class="chat-panel">
      <header class="chat-panel-header">
        <div class="chat-panel-heading">
          <strong>{{ activeConversation?.title || "与桂芬儿聊天" }}</strong>
          <span>文字与语音消息</span>
        </div>
        <div class="interaction-status" :class="interactionStatus.key" role="status" aria-live="polite">
          <span class="interaction-status-dot" aria-hidden="true"></span>
          <span class="interaction-status-copy">
            <strong>{{ interactionStatus.label }}</strong>
            <small>{{ interactionStatus.detail }}</small>
          </span>
        </div>
      </header>
      <div ref="chatScrollElement" class="chat-scroll">
    <section class="chat">
      <div v-if="messages.length === 0" class="welcome">
        <div class="welcome-icon">✦</div>
        <h2>你好，我是桂芬儿</h2>
        <p>我已经准备好了，随时可以和你交流。</p>
      </div>

      <div
        v-for="(message, index) in messages"
        :key="message.id ?? index"
        class="message"
        :class="message.role === '我' ? 'mine' : 'theirs'"
      >
        <span class="role">{{ message.role }}</span>
        <p>{{ message.text }}</p>
      </div>
    </section>

    <section v-if="uncertainDelivery" class="delivery-warning">
      <div class="delivery-warning-heading">
        <strong>历史请求结果待核实</strong>
        <button
          class="delivery-warning-close"
          type="button"
          aria-label="关闭此提示"
          title="仅隐藏提示，原请求与审计记录保留"
          @click="hideUncertainDelivery"
        >×</button>
      </div>
      <p>这条请求可能已执行，但终端没有收到可确认的回复。Core 会保留原 requestId 和审计状态；它不会阻止新消息提交，也不会被自动重发。</p>
      <p v-if="uncertainDelivery && 'text' in uncertainDelivery">待确认内容：{{ uncertainDelivery.text }}</p>
      <div v-if="backendMode === 'nestor'" class="delivery-actions">
        <button type="button" @click="resolveUncertainAsCompleted">我已收到回复，继续队列</button>
        <button type="button" @click="resolveUncertainAsNotSent">确认后台未执行，重新发送</button>
      </div>
      <div v-else class="delivery-actions">
        <button type="button" @click="recoverCoreUncertain">查询 Core 原请求状态</button>
        <p>无需放弃等待即可继续聊天。可以查询原请求状态，查询不会重新提交它。</p>
      </div>
    </section>
    <section v-else-if="deliverySnapshot.blockedByFailedMessageId" class="delivery-warning">
      <strong>消息未被后台接受，队列已暂停</strong>
      <p>这条消息没有被后台接受。为保证指令顺序，后续消息不会越过它自动发送。</p>
      <p v-if="failedDelivery && 'text' in failedDelivery">未发送内容：{{ failedDelivery.text }}</p>
      <p v-if="failedDelivery?.failure">
        错误代码：<code>{{ failedDelivery.failure.code }}</code>；{{ failedDelivery.failure.message }}
      </p>
      <div class="delivery-actions">
        <button v-if="backendMode === 'nestor'" type="button" @click="retryFailedDelivery">重新发送此条</button>
        <p v-else>Core 已明确标记本条未执行。当前不提供同一 requestId 的安全重试；可跳过后继续，或保留现场等待后续处理。</p>
        <button type="button" @click="skipFailedDelivery">跳过此条，继续队列</button>
      </div>
    </section>
    <section v-else-if="deliverySnapshot.recoveryIncomplete" class="delivery-warning">
      <strong>待恢复请求未能完整装载，所有新指令已暂停</strong>
      <p>Core 返回的待恢复请求超过本地安全容量、恢复数据未通过完整性校验，或浏览器 Outbox 无法安全读取/写入。系统没有部分恢复请求，也不会自动重发或丢弃请求。</p>
      <p>请暂时不要切换后台或重复提交这些指令。需要先检查 Core 待恢复队列并确认每条原请求的状态，再决定如何继续。</p>
    </section>
    <p v-else-if="deliverySnapshot.queuedCount > 0" class="delivery-queue-status">
      {{ deliverySnapshot.queuedCount }} 条消息正在按顺序排队等待处理
    </p>
    <section v-if="hiddenDeliveryRecords.length > 0" class="hidden-delivery-history">
      <button
        class="hidden-delivery-history-toggle"
        type="button"
        :aria-expanded="showHiddenDeliveryHistory"
        @click="showHiddenDeliveryHistory = !showHiddenDeliveryHistory"
      >
        已隐藏 {{ hiddenDeliveryRecords.length }} 条请求提示 · {{ showHiddenDeliveryHistory ? "收起" : "重新查看" }}
      </button>
      <div v-if="showHiddenDeliveryHistory" class="hidden-delivery-history-list">
        <article v-for="record in hiddenDeliveryRecords" :key="record.messageId" class="hidden-delivery-history-item">
          <div>
            <strong>{{ deliveryStateLabel(record.state) }}</strong>
            <p>{{ "text" in record ? record.text : "唤醒通知" }}</p>
            <small v-if="record.requestId">原 requestId：{{ record.requestId }}</small>
            <small>关闭只隐藏提示；请求状态与审计记录仍保留。</small>
          </div>
          <button
            v-if="record.state === 'uncertain' && record.messageId === deliverySnapshot.blockedByUncertainMessageId"
            type="button"
            @click="restoreUncertainDelivery(record)"
          >重新显示提示</button>
        </article>
      </div>
    </section>


      </div>
    <form class="input-area" @submit.prevent="sendMessage">
      <input
        v-model="inputText"
        type="text"
        placeholder="和桂芬儿说点什么……"
        :disabled="!connected || conversationActionBusy"
      />

      <button
        type="submit"
        :disabled="!connected || conversationActionBusy || !inputText.trim()"
      >
        {{ sending ? "发送并排队" : "发送" }}
      </button>
    </form>
      </section>
    </section>

    <footer>桂芬儿 · 我们的第一个卫星终端</footer>
  </main>
</template>
