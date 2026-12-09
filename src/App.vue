

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import {
  IDENTIFY,
  LocalStorageTokenStore,
  Manifest,
  Satellite,
} from "@nestor-home/satellite";

const messages = ref<{ role: "桂芬儿" | "我"; text: string }[]>([]);
const inputText = ref("");
const pairingCode = ref<string | null>(null);
const statusText = ref("正在初始化……");
const paired = ref(false);
const sending = ref(false);

let satellite: Satellite | null = null;

function addMessage(role: "桂芬儿" | "我", text: string) {
  messages.value.push({ role, text });
}

function sendMessage() {
  const text = inputText.value.trim();

  if (!text || !satellite || !paired.value || sending.value) {
    return;
  }

  addMessage("我", text);
  inputText.value = "";
  sending.value = true;
  statusText.value = "文字已提交，等待桂芬儿回复……";

  try {
    satellite.sendText(text);
  } catch (error) {
    console.error("发送失败：", error);
    statusText.value = "发送失败，请检查卫星连接";
    sending.value = false;
  }
}

onMounted(() => {
  try {
    satellite = new Satellite({
      core: window.location.origin,

      manifest: Manifest.of(
        {
          id: "guifen-web",
          model: "browser",
          room: "study",
        },
        IDENTIFY,
      ),

      tokens: new LocalStorageTokenStore(),

      text: {
        display: (text, final) => {
          addMessage("桂芬儿", text);

          if (final) {
            sending.value = false;
            statusText.value = "已收到桂芬儿的回复";
          }
        },
        input: true,
      },

      pairing: {
        display: (code, text) => {
          pairingCode.value = code;

          if (code === null) {
            paired.value = true;
            statusText.value = "已完成配对，等待文字通信";
          } else {
            paired.value = false;
            statusText.value = text;
          }
        },
      },

      body: {
        behavior: (behavior) => {
          console.log("桂芬儿状态：", behavior);
        },
        identify: () => {
          console.log("桂芬儿正在识别卫星");
        },
      },
    });

    satellite.run();
    statusText.value = "正在连接 Nestor……";
  } catch (error) {
    console.error("卫星初始化失败：", error);
    statusText.value = "初始化失败，请查看浏览器控制台";
  }
});

onUnmounted(() => {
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

      <span class="status" :class="{ online: paired }">
        {{ paired ? "已配对" : "未配对" }}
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
        <p>配对完成后，可以尝试发送第一条消息。</p>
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
        :disabled="!paired"
      />

      <button
        type="submit"
        :disabled="!paired || !inputText.trim() || sending"
      >
        {{ sending ? "发送中" : "发送" }}
      </button>
    </form>

    <footer>桂芬儿 · 我们的第一个卫星终端</footer>
  </main>
</template>
