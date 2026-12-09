
<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import {
  IDENTIFY,
  LocalStorageTokenStore,
  Manifest,
  Satellite,
} from "@nestor-home/satellite";

const DEVICE_ID = "guifen-web";
const ROOM = "study";

const messages = ref<{ role: "桂芬儿" | "我"; text: string }[]>([]);
const inputText = ref("");
const pairingCode = ref<string | null>(null);

const statusText = ref("正在初始化……");
const paired = ref(false);
const connected = ref(false);
const sending = ref(false);

let satellite: Satellite | null = null;
let abortController: AbortController | null = null;

function addMessage(role: "桂芬儿" | "我", text: string) {
  messages.value.push({ role, text });
}

function sendMessage() {
  const text = inputText.value.trim();

  if (!text || !satellite || !paired.value || !connected.value || sending.value) {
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

    // 使用 SDK 自己的存储接口检查配对凭据。
    // 不读取或显示 Token 的具体内容。
    const tokenStore = new LocalStorageTokenStore();
    const savedToken = tokenStore.load(core, DEVICE_ID);

    paired.value = savedToken !== null;

    if (paired.value) {
      statusText.value = "已恢复配对凭据，正在连接 Nestor……";
    } else {
      statusText.value = "正在等待配对……";
    }

    abortController = new AbortController();

    satellite = new Satellite({
      core,

      manifest: Manifest.of(
        {
          id: DEVICE_ID,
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
        // SDK 官方连接状态回调：
        // true = Nestor 已欢迎设备，连接建立
        // false = 当前连接已断开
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

    // SDK 自己负责配对、连接和断线重连。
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
    statusText.value = "初始化失败，请查看浏览器控制台";
  }
});

onUnmounted(() => {
  // 页面离开时主动结束旧连接，避免旧实例残留。
  abortController?.abort();
  abortController = null;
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

      <div v-if="pairingCode" class="pairing">
        <span>请在 Nestor 中输入配对码</span>
        <strong>{{ pairingCode }}</strong>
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
