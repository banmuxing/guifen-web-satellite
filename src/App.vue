
<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import {
  IDENTIFY,
  LocalStorageTokenStore,
  Manifest,
  Satellite,
} from "@nestor-home/satellite";

const ROOM = "study";

// 每个浏览器独立保存自己的设备身份
const DEVICE_STORAGE_KEY = "guifen-web-satellite-device-id";

const TTS_URL = "/edge-tts/v1/audio/speech";
const TTS_VOICE = "zh-CN-XiaoxiaoNeural";

const messages = ref<{ role: "桂芬儿" | "我"; text: string }[]>([]);
const inputText = ref("");
const pairingCode = ref<string | null>(null);

const statusText = ref("正在初始化……");
const paired = ref(false);
const connected = ref(false);
const sending = ref(false);

// 显示当前浏览器的设备 ID
const deviceId = ref("");

const voiceEnabled = ref(false);
const voiceStatus = ref("语音尚未开启");
const speaking = ref(false);

let satellite: Satellite | null = null;
let abortController: AbortController | null = null;

let audioContext: AudioContext | null = null;
let currentSource: AudioBufferSourceNode | null = null;

const speechQueue: string[] = [];
let processingSpeech = false;

// 生成 UUID v4
function generateUUID(): string {
  const bytes = window.crypto.getRandomValues(new Uint8Array(16));

  // 设置 UUID 版本和变体
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
}

// 获取或创建当前浏览器的设备 ID
function getOrCreateDeviceId(): string {
  const savedId = window.localStorage.getItem(DEVICE_STORAGE_KEY);

  if (
    savedId &&
    /^guifen-web-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(savedId)
  ) {
    return savedId;
  }

  const newId = `guifen-web-${generateUUID()}`;

  window.localStorage.setItem(DEVICE_STORAGE_KEY, newId);

  return newId;
}

function addMessage(role: "桂芬儿" | "我", text: string) {
  messages.value.push({ role, text });
}

// 初始化浏览器音频环境
async function enableVoice() {
  try {
    if (!audioContext) {
      audioContext = new AudioContext();
    }

    await audioContext.resume();

    if (audioContext.state !== "running") {
      throw new Error("浏览器音频环境尚未启动");
    }

    voiceEnabled.value = true;
    voiceStatus.value = "语音已开启，桂芬儿可以说话了";

    processSpeechQueue();
  } catch (error) {
    console.error("开启语音失败：", error);
    voiceStatus.value = "无法开启语音，请检查浏览器权限";
  }
}

// 关闭语音
function disableVoice() {
  voiceEnabled.value = false;
  speechQueue.length = 0;

  if (currentSource) {
    try {
      currentSource.stop();
    } catch {
      // 音频可能已经播放结束
    }

    currentSource = null;
  }

  speaking.value = false;
  voiceStatus.value = "语音已关闭";
}

// 切换语音状态
function toggleVoice() {
  if (voiceEnabled.value) {
    disableVoice();
  } else {
    void enableVoice();
  }
}

// 将文字加入语音队列
function speakText(text: string) {
  if (!voiceEnabled.value || !text.trim()) {
    return;
  }

  speechQueue.push(text.trim());
  processSpeechQueue();
}

// 顺序处理语音队列
async function processSpeechQueue() {
  if (processingSpeech || !voiceEnabled.value || !audioContext) {
    return;
  }

  processingSpeech = true;

  try {
    while (speechQueue.length > 0 && voiceEnabled.value) {
      const text = speechQueue.shift();

      if (!text) continue;

      speaking.value = true;
      voiceStatus.value = "桂芬儿正在说话……";

      try {
        const response = await fetch(TTS_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: "tts-1",
            input: text,
            voice: TTS_VOICE,
            response_format: "mp3",
            speed: 1.0,
          }),
        });

        if (!response.ok) {
          throw new Error(`语音接口返回 HTTP ${response.status}`);
        }

        const audioData = await response.arrayBuffer();

        if (!voiceEnabled.value || !audioContext) {
          break;
        }

        if (audioContext.state !== "running") {
          await audioContext.resume();
        }

        const audioBuffer = await audioContext.decodeAudioData(audioData);

        if (!voiceEnabled.value || !audioContext) {
          break;
        }

        await new Promise<void>((resolve, reject) => {
          if (!audioContext) {
            reject(new Error("音频环境不存在"));
            return;
          }

          const source = audioContext.createBufferSource();
          source.buffer = audioBuffer;
          source.connect(audioContext.destination);

          currentSource = source;

          source.onended = () => {
            if (currentSource === source) {
              currentSource = null;
            }

            resolve();
          };

          try {
            source.start(0);
          } catch (error) {
            reject(error);
          }
        });

      } catch (error) {
        console.error("语音播放失败：", error);
        voiceStatus.value = "语音合成或播放失败，请检查 Edge-TTS";
      }
    }
  } finally {
    processingSpeech = false;
    speaking.value = false;

    if (voiceEnabled.value && speechQueue.length === 0) {
      voiceStatus.value = "语音已开启，等待桂芬儿回复";
    }

    if (voiceEnabled.value && speechQueue.length > 0) {
      void processSpeechQueue();
    }
  }
}

// 发送文字
function sendMessage() {
  const text = inputText.value.trim();

  if (
    !text ||
    !satellite ||
    !paired.value ||
    !connected.value ||
    sending.value
  ) {
    return;
  }

  try {
    const accepted = satellite.sendText(text);

    if (!accepted) {
      connected.value = false;
      sending.value = false;
      statusText.value = "连接暂时中断，正在自动重连……";
      return;
    }

    addMessage("我", text);
    inputText.value = "";
    sending.value = true;
    statusText.value = "消息已发送，等待桂芬儿回复……";
  } catch (error) {
    console.error("发送失败：", error);
    sending.value = false;
    statusText.value = "发送失败，请检查连接";
  }
}

onMounted(() => {
  try {
    const core = window.location.origin;

    // 获取当前浏览器独立的设备身份
    const currentDeviceId = getOrCreateDeviceId();
    deviceId.value = currentDeviceId;

    console.log("桂芬儿终端 ID：", currentDeviceId);

    const tokenStore = new LocalStorageTokenStore();

    // 使用当前设备自己的配对凭据
    const savedToken = tokenStore.load(core, currentDeviceId);

    paired.value = savedToken !== null;

    statusText.value = paired.value
      ? "已恢复配对凭据，正在连接 Nestor……"
      : "正在等待配对……";

    abortController = new AbortController();

    satellite = new Satellite({
      core,

      manifest: Manifest.of(
        {
          id: currentDeviceId,
          model: "browser",
          room: ROOM,
        },
        IDENTIFY,
      ),

      tokens: tokenStore,

      text: {
        display: (text, final) => {
          if (final) {
            addMessage("桂芬儿", text);
            sending.value = false;

            statusText.value = connected.value
              ? "已收到桂芬儿的回复"
              : "回复已收到，连接正在恢复";

            // 收到最终回复后，自动交给 Edge-TTS
            speakText(text);
          }
        },

        input: true,
      },

      pairing: {
        display: (code, text) => {
          pairingCode.value = code;

          if (code === null) {
            paired.value = true;
            statusText.value = "配对完成，正在连接 Nestor……";
          } else {
            paired.value = false;
            connected.value = false;
            statusText.value = text;
          }
        },
      },

      body: {
        connected: (up) => {
          connected.value = up;

          if (up) {
            paired.value = true;
            statusText.value = "已连接 Nestor，可以开始交流";
          } else if (paired.value) {
            sending.value = false;
            statusText.value = "连接中断，Nestor 正在自动重连……";
          }
        },

        behavior: (behavior) => {
          console.log("桂芬儿状态：", behavior);
        },

        identify: () => {
          console.log("桂芬儿正在识别卫星");
        },
      },
    });

    void satellite.run(abortController.signal).catch((error: unknown) => {
      if (abortController?.signal.aborted) {
        return;
      }

      console.error("卫星运行异常：", error);

      connected.value = false;
      sending.value = false;

      statusText.value =
        error instanceof Error
          ? `卫星运行异常：${error.message}`
          : "卫星运行异常，请查看控制台";
    });

  } catch (error) {
    console.error("卫星初始化失败：", error);

    statusText.value =
      error instanceof Error
        ? `初始化失败：${error.message}`
        : "初始化失败，请查看浏览器控制台";
  }
});

onUnmounted(() => {
  abortController?.abort();
  abortController = null;

  disableVoice();

  if (audioContext) {
    void audioContext.close();
    audioContext = null;
  }

  satellite = null;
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

      <span
        class="status"
        :class="{ online: connected }"
      >
        {{
          connected
            ? "已连接"
            : paired
              ? "已配对"
              : "未配对"
        }}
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

      <button
        type="button"
        class="voice-toggle"
        @click="toggleVoice"
      >
        {{
          voiceEnabled
            ? "关闭语音"
            : "开启语音"
        }}
      </button>

      <span v-if="speaking" class="speaking-indicator">
        正在播报
      </span>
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
