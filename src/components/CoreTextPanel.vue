<script setup lang="ts">
import { onMounted, ref } from "vue";
import {
  CoreApiClient,
  CoreApiError,
  type CoreConversation,
  type CoreDevice,
  type CoreDialogueMessage,
  type CoreDialogueTurn,
  type CoreMessageResult,
  type CoreBackendCapabilities,
} from "../core/CoreApiClient";

const emit = defineEmits<{ paired: []; revoked: [] }>();

const api = new CoreApiClient(window.location.origin);
const phase = ref<"checking" | "unpaired" | "paired" | "error">("checking");
const device = ref<CoreDevice | null>(null);
const capabilities = ref<CoreBackendCapabilities | null>(null);
const pairingCode = ref("");
const deviceName = ref("Web Satellite");
const conversations = ref<CoreConversation[]>([]);
const activeConversationId = ref("");
const messages = ref<CoreDialogueMessage[]>([]);
const pendingTurns = ref<CoreDialogueTurn[]>([]);
const draft = ref("");
const busy = ref(false);
const statusText = ref("正在检查 Core 设备认证……");
const errorText = ref("");
const pendingRequest = ref<{ requestId: string; text: string } | null>(null);


function describeError(error: unknown): string {
  if (error instanceof CoreApiError) {
    if (error.status === 0) return "网络中断，后台是否已接收无法确认。请查询原请求状态，不要直接重新发送。";
    if (error.code === "IDENTITY_NOT_ACTIVE") return "Core 尚未激活人格，因此拒绝了本次对话请求。";
    if (error.code === "DEVICE_AUTH_REQUIRED") return "设备认证已失效，请重新配对。";
    if (error.code === "DEVICE_SCOPE_REQUIRED") return "当前设备没有所需的对话权限。";
    if (error.code === "DEVICE_TERMINAL_ALREADY_PAIRED") return "这个浏览器终端 ID 已绑定到另一条有效设备凭证。请先在 Core 管理端撤销旧设备，再使用当前配对码重试；本次冲突不会消耗配对码。";
    if (error.code === "ORIGIN_NOT_ALLOWED") return "当前网页 Origin 不在 Core 允许列表中。";
    if (error.code === "DIALOGUE_RESOURCE_NOT_FOUND") return "Core 当前没有找到这条记录；这不代表原请求一定没有执行。";
    return `${error.code}（HTTP ${error.status}）`;
  }
  return error instanceof Error ? error.message : "未知错误";
}

async function loadHistory(): Promise<void> {
  if (!activeConversationId.value) {
    messages.value = [];
    return;
  }
  const result = await api.getMessages(activeConversationId.value);
  messages.value = [...result.messages];
}

async function refreshPending(): Promise<void> {
  const result = await api.listPendingTurns();
  pendingTurns.value = [...result.turns];
}

async function loadConversations(): Promise<void> {
  const result = await api.listConversations();
  conversations.value = [...result.conversations];
  const active = conversations.value.find(item => item.status === "active");
  if (!conversations.value.some(item => item.id === activeConversationId.value)) {
    activeConversationId.value = active?.id ?? "";
  }
  if (!activeConversationId.value) {
    const created = await api.createConversation("桂芬儿 Core 对话");
    conversations.value = [created.conversation, ...conversations.value];
    activeConversationId.value = created.conversation.id;
  }
  await loadHistory();
}

async function refreshSession(): Promise<void> {
  phase.value = "checking";
  errorText.value = "";
  try {
    const [me, declared] = await Promise.all([api.getMe(), api.getCapabilities()]);
    device.value = me.device;
    capabilities.value = declared;
    phase.value = "paired";
    await loadConversations();
    await refreshPending();
    statusText.value = "Core 设备已认证，可以进行独立文字对话。";
  } catch (error) {
    if (error instanceof CoreApiError && error.status === 401) {
      device.value = null;
      capabilities.value = null;
      phase.value = "unpaired";
      statusText.value = "此浏览器尚未与 Core 配对。";
      return;
    }
    phase.value = "error";
    errorText.value = describeError(error);
    statusText.value = "Core 服务暂时不可用或版本尚未更新。";
  }
}

async function pairDevice(): Promise<void> {
  const code = pairingCode.value.trim();
  if (!code || busy.value) return;
  busy.value = true;
  errorText.value = "";
  try {
    await api.pair(code, deviceName.value.trim() || "Web Satellite");
    pairingCode.value = "";
    await refreshSession();
    if (phase.value === "paired") emit("paired");
  } catch (error) {
    errorText.value = describeError(error);
  } finally {
    busy.value = false;
  }
}

async function selectConversation(id: string): Promise<void> {
  if (!id || busy.value) return;
  activeConversationId.value = id;
  try {
    await loadHistory();
  } catch (error) {
    errorText.value = describeError(error);
  }
}

async function createConversation(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    const result = await api.createConversation("桂芬儿 Core 对话");
    conversations.value = [result.conversation, ...conversations.value];
    activeConversationId.value = result.conversation.id;
    messages.value = [];
    statusText.value = "已创建新的 Core 对话。";
  } catch (error) {
    errorText.value = describeError(error);
  } finally {
    busy.value = false;
  }
}

async function applyMessageResult(result: CoreMessageResult): Promise<void> {
  if (result.turn.status === "completed" && result.assistantMessage) {
    pendingRequest.value = null;
    statusText.value = "Core 已完成本轮回复。";
    await loadHistory();
    await refreshPending();
    return;
  }
  if (result.turn.status === "failed") {
    pendingRequest.value = null;
    statusText.value = `本轮请求失败：${result.turn.errorCode ?? "未知原因"}。没有自动重试。`;
    await loadHistory();
    await refreshPending();
    return;
  }
  statusText.value = `请求状态为 ${result.turn.status}；结果尚未确认，后续消息暂不自动发送。`;
  await refreshPending();
}

async function sendMessage(): Promise<void> {
  const content = draft.value.trim();
  if (!content || !activeConversationId.value || busy.value || pendingRequest.value) return;
  if (!globalThis.crypto?.randomUUID) {
    errorText.value = "当前浏览器无法安全生成 requestId，请使用受支持的 HTTPS 浏览器。";
    return;
  }
  const requestId = globalThis.crypto.randomUUID();
  pendingRequest.value = { requestId, text: content };
  draft.value = "";
  busy.value = true;
  errorText.value = "";
  statusText.value = "正在向 Core 提交消息……";
  try {
    const result = await api.sendMessage(activeConversationId.value, requestId, content);
    await applyMessageResult(result);
  } catch (error) {
    if (error instanceof CoreApiError && error.code === "IDENTITY_NOT_ACTIVE") {
      pendingRequest.value = null;
    }
    errorText.value = describeError(error);
    statusText.value = pendingRequest.value
      ? "请求结果不确定；保留原 requestId，查询状态前不会重新发送。"
      : "Core 未接受本次请求。";
    try { await refreshPending(); } catch { /* preserve the primary error */ }
  } finally {
    busy.value = false;
  }
}

async function recoverRequest(requestId: string): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  errorText.value = "";
  try {
    const result = await api.getRequest(requestId);
    await applyMessageResult(result);
  } catch (error) {
    errorText.value = describeError(error);
    statusText.value = "状态查询未能确认终态；继续保留不确定状态，不自动重发。";
  } finally {
    busy.value = false;
  }
}

async function refreshPendingRequest(turn: CoreDialogueTurn): Promise<void> {
  await recoverRequest(turn.requestId);
}

async function logoutDevice(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    await api.logout();
    device.value = null;
    capabilities.value = null;
    conversations.value = [];
    messages.value = [];
    pendingTurns.value = [];
    activeConversationId.value = "";
    pendingRequest.value = null;
    phase.value = "unpaired";
    statusText.value = "已退出并撤销此设备的 Core 凭证。";
    emit("revoked");
  } catch (error) {
    errorText.value = describeError(error);
  } finally {
    busy.value = false;
  }
}

onMounted(() => { void refreshSession(); });
</script>

<template>
  <section class="core-text-panel">
    <header class="core-panel-header">
      <div>
        <h2>Core 文字测试</h2>
        <p>独立验证 Core 人格、会话、请求状态与恢复；不改变现有 Nestor 语音主链路。</p>
      </div>
      <span class="core-phase" :class="phase">{{ phase === "paired" ? "Core 已连接" : phase === "unpaired" ? "等待配对" : phase === "checking" ? "检查中" : "待检查" }}</span>
    </header>

    <p class="core-status" aria-live="polite">{{ statusText }}</p>
    <p v-if="errorText" class="core-error" role="alert">{{ errorText }}</p>

    <div v-if="phase === 'checking'" class="core-muted">正在检查浏览器中的 HttpOnly 设备凭证……</div>

    <form v-else-if="phase === 'unpaired'" class="core-pair-form" @submit.prevent="pairDevice">
      <p>先在 Unraid 的 Core 管理终端生成一次性配对码，再在这里输入。配对码不要发送到聊天或写入日志。</p>
      <label>
        一次性配对码
        <input v-model="pairingCode" type="password" inputmode="text" autocomplete="off" maxlength="32" placeholder="输入 32 位配对码" required />
      </label>
      <label>
        设备名称
        <input v-model="deviceName" type="text" maxlength="80" autocomplete="off" />
      </label>
      <button type="submit" :disabled="busy || pairingCode.trim().length !== 32">{{ busy ? "正在配对……" : "配对此浏览器" }}</button>
    </form>

    <div v-else-if="phase === 'error'" class="core-error-state">
      <p>可能是 Core 镜像尚未包含最新能力接口，或当前网络/代理不可用。</p>
      <button type="button" :disabled="busy" @click="refreshSession">重新检查</button>
    </div>

    <div v-else-if="phase === 'paired'" class="core-session">
      <div class="core-device-row">
        <span>设备：{{ device?.deviceName }} · 权限：{{ device?.scopes.join(", ") }}</span>
        <div>
          <button type="button" :disabled="busy" @click="refreshSession">刷新</button>
          <button type="button" :disabled="busy" @click="logoutDevice">退出并撤销设备</button>
        </div>
      </div>

      <p v-if="capabilities" class="core-muted">
        协议声明：requestId 幂等 {{ capabilities.backendProtocol.idempotency ? "支持" : "不支持" }}；
        状态查询 {{ capabilities.backendProtocol.statusQuery ? "支持" : "不支持" }}；
        事件续传 {{ capabilities.backendProtocol.eventResume ? "支持" : "不支持" }}。
      </p>

      <div class="core-conversation-row">
        <label>
          Core 会话
          <select :value="activeConversationId" :disabled="busy" @change="selectConversation(($event.target as HTMLSelectElement).value)">
            <option v-for="conversation in conversations" :key="conversation.id" :value="conversation.id">
              {{ conversation.title || "未命名会话" }} · {{ conversation.status }}
            </option>
          </select>
        </label>
        <button type="button" :disabled="busy" @click="createConversation">新建会话</button>
      </div>

      <div class="core-message-list" aria-live="polite">
        <p v-if="messages.length === 0" class="core-muted">这里还没有消息。发送第一句话，Core 会使用当前已激活的人格版本。</p>
        <article v-for="message in messages" :key="message.id" class="core-message" :class="message.role">
          <strong>{{ message.role === "assistant" ? "桂芬儿" : "我" }}</strong>
          <p>{{ message.content }}</p>
        </article>
      </div>

      <div v-if="pendingRequest" class="core-pending">
        <span>待确认请求：{{ pendingRequest.text }}（{{ pendingRequest.requestId }}）</span>
        <button type="button" :disabled="busy" @click="recoverRequest(pendingRequest.requestId)">查询原请求状态</button>
      </div>

      <div v-if="pendingTurns.length" class="core-pending-list">
        <strong>未完成 / 不确定请求</strong>
        <div v-for="turn in pendingTurns" :key="turn.id" class="core-pending-item">
          <span>{{ turn.requestId }} · {{ turn.status }}</span>
          <button type="button" :disabled="busy" @click="refreshPendingRequest(turn)">查询状态</button>
        </div>
      </div>

      <form class="core-compose" @submit.prevent="sendMessage">
        <textarea v-model="draft" rows="3" maxlength="16000" placeholder="给 Core 中的桂芬儿发送一条文字消息……" :disabled="busy || !!pendingRequest" />
        <button type="submit" :disabled="busy || !!pendingRequest || !draft.trim() || !activeConversationId">
          {{ busy ? "处理中……" : pendingRequest ? "请先确认上一条请求" : "发送到 Core" }}
        </button>
      </form>
      <p class="core-muted">网络中断、404 或 indeterminate 不会被当成“肯定没执行”；面板只查询原 requestId，不会自动重发。Memory 权限与语音链路暂不在本阶段开放。</p>
    </div>
  </section>
</template>

<style scoped>
.core-text-panel { margin: 1rem 0; padding: 1rem; border: 1px solid #64748b55; border-radius: 12px; display: grid; gap: .85rem; }
.core-panel-header, .core-device-row, .core-conversation-row, .core-pending-item { display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap; }
.core-panel-header h2 { margin: 0 0 .25rem; font-size: 1.1rem; }
.core-panel-header p, .core-status, .core-muted { margin: 0; color: #64748b; font-size: .88rem; }
.core-phase { border-radius: 999px; padding: .25rem .65rem; font-size: .78rem; background: #64748b22; }
.core-phase.paired { background: #16a34a22; color: #15803d; }
.core-phase.error { background: #dc262622; color: #b91c1c; }
.core-error { margin: 0; color: #b91c1c; }
.core-pair-form, .core-compose { display: grid; gap: .65rem; }
.core-pair-form p { margin: 0; font-size: .9rem; }
.core-pair-form label, .core-conversation-row label { display: grid; gap: .3rem; font-size: .85rem; }
.core-text-panel input, .core-text-panel select, .core-text-panel textarea { width: 100%; box-sizing: border-box; border: 1px solid #94a3b866; border-radius: 8px; padding: .6rem; font: inherit; background: transparent; color: inherit; }
.core-text-panel button { border: 1px solid #64748b66; border-radius: 8px; padding: .55rem .8rem; font: inherit; cursor: pointer; }
.core-text-panel button:disabled { opacity: .55; cursor: not-allowed; }
.core-device-row > div { display: flex; gap: .5rem; flex-wrap: wrap; }
.core-message-list { max-height: 24rem; overflow: auto; display: grid; gap: .6rem; padding: .25rem; }
.core-message { padding: .7rem .85rem; border-radius: 10px; background: #64748b12; }
.core-message.assistant { border-left: 3px solid #0d9488; }
.core-message.user { border-left: 3px solid #64748b; }
.core-message p { margin: .3rem 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.core-pending { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: .5rem; padding: .7rem; border: 1px solid #d9770644; border-radius: 8px; }
.core-pending-list { display: grid; gap: .45rem; }
.core-compose textarea { resize: vertical; }
.core-error-state { display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap; }
</style>
