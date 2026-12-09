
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
const connected = ref(false);
const sending = ref(false);

let satellite: Satellite | null = null;

function addMessage(role: "桂芬儿" | "我", text: string) {
  messages.value.push({ role, text });
}

function sendMessage() {
  const text = inputText.value.trim();

  if (!text || !satellite || !connected.value || sending.value) {
    return;
  }

  addMessage("我", text);
  inputText.value = "";
  sending.value = true;

  try {
    satellite.sendText(text);
  } catch (error) {
    console.error("发送失败：", error);
    statusText.value = "发送失败，请检查连接";
    sending.value = false;
  }
}

onMounted(() => {
  try {
    satellite = new Satellite({
      core: "http://192.168.0.2:8471",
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
          if (final) {
            addMessage("桂芬儿", text);
            sending.value = false;
          }
        },
        input: true,
      },
      pairing: {
        display: (code, text) => {
          pairingCode.value = code;
          statusText.value = text;
          connected.value = code === null && text.toLowerCase().includes("connected");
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
      <span class="status" :class="{ online: connected }">
        {{ connected ? "已连接" : "未连接" }}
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
        <p>等我们连接成功，就可以开始聊天啦。</p>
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
      <button type="submit" :disabled="!connected || !inputText.trim()">
        发送
      </button>
    </form>

    <footer>桂芬儿 · 我们的第一个卫星终端</footer>
  </main>
</template>
