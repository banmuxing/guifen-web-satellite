<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import {
  CoreApiClient,
  CoreApiError,
  type CoreDevice,
  type CoreMessage,
  type CoreMemory,
  type CoreMemoryType,
  type CoreMemorySensitivity,
  type CoreTurn
} from "../core/CoreApiClient";
import { CoreBackendAdapter } from "../adapters/core/CoreBackendAdapter";
import { CorrelatedConversationCoordinator } from "../interaction/CorrelatedConversationCoordinator";
import type { MessageDeliverySnapshot } from "../interaction/SpeechTurnContracts";
import { createBrowserTimerScheduler } from "../terminal/browser/createBrowserTimerScheduler";
import { getOrCreateDeviceId } from "../utils/deviceIdentity";

interface DisplayMessage {
  readonly id: string;
  readonly role: "我" | "桂芬儿" | "系统";
  readonly text: string;
  readonly persisted?: boolean;
}

const api = new CoreApiClient();
const pairingCode = ref("");
const draft = ref("");
const device = ref<CoreDevice | null>(null);
const conversationId = ref<string | null>(null);
const messages = ref<DisplayMessage[]>([]);
const pendingTurns = ref<CoreTurn[]>([]);
const statusText = ref("正在检查 Core 连接……");
const loading = ref(false);
const pairing = ref(false);
const connected = ref(false);
const sending = ref(false);
const deliverySnapshot = ref<MessageDeliverySnapshot | null>(null);
const activeTab = ref<"chat" | "memories">("chat");
const memories = ref<CoreMemory[]>([]);
const memorySearchResults = ref<CoreMemory[] | null>(null);
const memorySearchText = ref("");
const memoryLoading = ref(false);
const memoryError = ref("");
const rememberTarget = ref<DisplayMessage | null>(null);
const rememberContent = ref("");
const rememberType = ref<CoreMemoryType>("preference");
const rememberSensitivity = ref<CoreMemorySensitivity>("ordinary");
const editingMemoryId = ref<string | null>(null);
const editingMemoryContent = ref("");
const editingSourceMessageId = ref("");
const deleteConfirmMemoryId = ref<string | null>(null);
const canReadMemories = computed(() => device.value?.scopes.includes("memory:read") ?? false);
const canWriteMemories = computed(() => device.value?.scopes.includes("memory:write") ?? false);
const displayedMemories = computed(() => memorySearchResults.value ?? memories.value);
const userSourceMessages = computed(() => messages.value.filter(message =>
  message.role === "我" && message.persisted === true && isUuid(message.id)
));
const uncertain = computed(() => deliverySnapshot.value?.blockedByUncertainMessageId !== null
  && deliverySnapshot.value?.blockedByUncertainMessageId !== undefined);

let adapter: CoreBackendAdapter | null = null;
let coordinator: CorrelatedConversationCoordinator | null = null;
let unsubscribe = () => {};
const terminalRequests = new Set<string>();
let localMessageSequence = 0;

function addAssistantMessage(message: CoreMessage): void {
  if (messages.value.some(item => item.id === message.id)) return;
  messages.value.push({ id: message.id, role: "桂芬儿", text: message.content });
}

function addSystemMessage(text: string): void {
  messages.value.push({
    id: "system-" + (++localMessageSequence),
    role: "系统",
    text
  });
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function refreshHistory(): Promise<void> {
  const currentConversationId = conversationId.value;
  if (!currentConversationId) return;
  try {
    const history = await api.getMessages(currentConversationId, 200);
    if (conversationId.value !== currentConversationId) return;
    const systemMessages = messages.value.filter(message => message.role === "系统");
    messages.value = [
      ...history.map(message => ({
        id: message.id,
        role: message.role === "user" ? "我" as const : "桂芬儿" as const,
        text: message.content,
        persisted: true
      })),
      ...systemMessages
    ];
  } catch {
    // The persisted request status remains authoritative; a history refresh is best-effort.
  }
}

async function refreshMemories(): Promise<void> {
  if (!canReadMemories.value) {
    memories.value = [];
    memorySearchResults.value = null;
    return;
  }
  memoryLoading.value = true;
  memoryError.value = "";
  try {
    memories.value = [...await api.listMemories(100)];
    memorySearchResults.value = null;
  } catch (error) {
    memoryError.value = error instanceof Error ? error.message : "读取记忆失败。";
  } finally {
    memoryLoading.value = false;
  }
}

async function showMemoryTab(): Promise<void> {
  activeTab.value = "memories";
  await refreshMemories();
}

async function searchMemoryList(): Promise<void> {
  if (!memorySearchText.value.trim()) {
    memorySearchResults.value = null;
    return;
  }
  memoryLoading.value = true;
  memoryError.value = "";
  try {
    const results = await api.searchMemories(memorySearchText.value.trim(), 50);
    memorySearchResults.value = results.map(result => result.memory);
  } catch (error) {
    memoryError.value = error instanceof Error ? error.message : "搜索记忆失败。";
  } finally {
    memoryLoading.value = false;
  }
}

function clearMemorySearch(): void {
  memorySearchText.value = "";
  memorySearchResults.value = null;
}

function beginRemember(message: DisplayMessage): void {
  if (!canWriteMemories.value || message.persisted !== true || !isUuid(message.id)) return;
  rememberTarget.value = message;
  rememberContent.value = message.text;
  rememberType.value = "preference";
  rememberSensitivity.value = "ordinary";
}

function cancelRemember(): void {
  rememberTarget.value = null;
  rememberContent.value = "";
}

async function saveRemember(): Promise<void> {
  const target = rememberTarget.value;
  if (!target || !canWriteMemories.value || !rememberContent.value.trim()) return;
  memoryLoading.value = true;
  memoryError.value = "";
  try {
    await api.rememberMemory({
      memoryType: rememberType.value,
      sensitivity: rememberSensitivity.value,
      content: rememberContent.value.trim(),
      sourceMessageId: target.id
    });
    cancelRemember();
    await refreshMemories();
    statusText.value = "这条经历已经作为明确记忆保存。";
    addSystemMessage("已保存一条记忆；你可以在“记忆”页查看和管理。");
  } catch (error) {
    memoryError.value = error instanceof Error ? error.message : "保存记忆失败。";
    statusText.value = memoryError.value;
  } finally {
    memoryLoading.value = false;
  }
}

function beginCorrection(memory: CoreMemory): void {
  if (!canWriteMemories.value || !memory.currentVersion) return;
  if (userSourceMessages.value.length === 0) {
    memoryError.value = "请先在对话中发送一条说明正确内容的消息，再回来选择它作为纠正依据。";
    return;
  }
  editingMemoryId.value = memory.item.id;
  editingMemoryContent.value = memory.currentVersion.content;
  editingSourceMessageId.value = userSourceMessages.value[userSourceMessages.value.length - 1]?.id ?? "";
  memoryError.value = "";
}

function cancelCorrection(): void {
  editingMemoryId.value = null;
  editingMemoryContent.value = "";
  editingSourceMessageId.value = "";
}

async function saveCorrection(): Promise<void> {
  if (!editingMemoryId.value || !editingSourceMessageId.value || !editingMemoryContent.value.trim()) return;
  memoryLoading.value = true;
  memoryError.value = "";
  try {
    await api.correctMemory(editingMemoryId.value, {
      content: editingMemoryContent.value.trim(),
      sourceMessageId: editingSourceMessageId.value
    });
    cancelCorrection();
    await refreshMemories();
    statusText.value = "记忆已按你提供的来源纠正，并保留了版本记录。";
  } catch (error) {
    memoryError.value = error instanceof Error ? error.message : "纠正记忆失败。";
  } finally {
    memoryLoading.value = false;
  }
}

async function confirmMemory(memory: CoreMemory): Promise<void> {
  if (!canWriteMemories.value) return;
  memoryLoading.value = true;
  memoryError.value = "";
  try {
    await api.confirmMemory(memory.item.id);
    await refreshMemories();
  } catch (error) {
    memoryError.value = error instanceof Error ? error.message : "确认记忆失败。";
  } finally {
    memoryLoading.value = false;
  }
}

async function retractMemory(memory: CoreMemory): Promise<void> {
  if (!canWriteMemories.value) return;
  memoryLoading.value = true;
  memoryError.value = "";
  try {
    await api.retractMemory(memory.item.id);
    await refreshMemories();
  } catch (error) {
    memoryError.value = error instanceof Error ? error.message : "撤回记忆失败。";
  } finally {
    memoryLoading.value = false;
  }
}

async function deleteMemory(memory: CoreMemory): Promise<void> {
  if (!canWriteMemories.value) return;
  if (deleteConfirmMemoryId.value !== memory.item.id) {
    deleteConfirmMemoryId.value = memory.item.id;
    return;
  }
  memoryLoading.value = true;
  memoryError.value = "";
  try {
    await api.deleteMemory(memory.item.id);
    deleteConfirmMemoryId.value = null;
    await refreshMemories();
  } catch (error) {
    memoryError.value = error instanceof Error ? error.message : "删除记忆失败。";
  } finally {
    memoryLoading.value = false;
  }
}

function memoryTypeLabel(value: CoreMemoryType): string {
  return ({
    personal_fact: "个人事实",
    preference: "偏好",
    relationship: "关系",
    commitment: "约定",
    project: "项目"
  })[value];
}

function memoryStatusLabel(value: string): string {
  return ({
    proposed: "待确认",
    active: "已生效",
    superseded: "已被新版本取代",
    retracted: "已撤回"
  } as Record<string, string>)[value] ?? value;
}

function sourceMessageLabel(message: DisplayMessage): string {
  const compact = message.text.replace(/\\s+/g, " ").trim();
  return compact.length > 64 ? compact.slice(0, 64) + "…" : compact;
}

function disposeCoordinator(): void {
  unsubscribe();
  unsubscribe = () => {};
  coordinator?.dispose();
  coordinator = null;
  adapter = null;
  deliverySnapshot.value = null;
  connected.value = false;
  sending.value = false;
}

function createCoordinator(currentConversationId: string): void {
  disposeCoordinator();
  adapter = new CoreBackendAdapter(api, currentConversationId);
  coordinator = new CorrelatedConversationCoordinator({
    adapter,
    maxPendingMessages: 8,
    maxHistoryMessages: 100,
    maxTrackedRequests: 128,
    maxSeenEventIds: 512,
    replyTimeoutMs: 45_000,
    now: () => Date.now(),
    scheduler: createBrowserTimerScheduler(),
    createRequestId: () => globalThis.crypto.randomUUID(),
    onConnectionChange: (value) => {
      connected.value = value;
      statusText.value = value ? "Core 已连接，可以开始交流" : "Core 连接暂时不可用";
    },
    onError: (error) => {
      statusText.value = error instanceof Error ? error.message : "Core 请求发生异常";
    },
    onFault: (fault) => {
      statusText.value = fault.message;
    },
    onRequestUpdate: (request) => {
      if (request.status === "completed" && !terminalRequests.has(request.requestId)) {
        terminalRequests.add(request.requestId);
        const text = request.outputs
          .slice()
          .sort((left, right) => left.sequence - right.sequence)
          .map(output => output.text)
          .join("");
        pendingTurns.value = pendingTurns.value.filter(turn => turn.requestId !== request.requestId);
        if (text && !messages.value.some(item => item.id === "assistant-" + request.requestId)) {
          messages.value.push({ id: "assistant-" + request.requestId, role: "桂芬儿", text });
        }
        void refreshHistory();
      } else if (request.status === "failed" && !terminalRequests.has(request.requestId)) {
        terminalRequests.add(request.requestId);
        pendingTurns.value = pendingTurns.value.filter(turn => turn.requestId !== request.requestId);
        addSystemMessage("这条消息没有执行：" + (request.failure?.code ?? "CORE_REQUEST_FAILED"));
      }
    }
  });
  unsubscribe = coordinator.subscribe((snapshot) => {
    deliverySnapshot.value = snapshot;
    sending.value = snapshot.activeMessageId !== null;
    if (snapshot.blockedByUncertainMessageId) {
      statusText.value = "上一条请求的处理结果暂时无法确认，已暂停后续发送。请查询 Core 状态。";
    }
  });
  coordinator.connect();
}

async function reconcilePendingTurns(): Promise<void> {
  const unresolved: CoreTurn[] = [];
  let turns: readonly CoreTurn[];
  try {
    turns = await api.listPendingTurns(100);
  } catch (error) {
    pendingTurns.value = [];
    statusText.value = error instanceof Error
      ? "已连接 Core，但暂时无法检查上次未完成的请求：" + error.message
      : "已连接 Core，但暂时无法检查上次未完成的请求。";
    return;
  }
  for (const turn of turns) {
    try {
      const result = await api.getRequestStatus(turn.requestId);
      if (result.turn.status === "completed" && result.assistantMessage) {
        addAssistantMessage(result.assistantMessage);
      } else if (result.turn.status === "failed") {
        addSystemMessage("此前一条请求未能执行：" + (result.turn.errorCode ?? "CORE_REQUEST_FAILED"));
      } else {
        unresolved.push(result.turn);
      }
    } catch {
      unresolved.push(turn);
    }
  }
  pendingTurns.value = unresolved;
}

async function queryPendingTurn(requestId: string): Promise<void> {
  try {
    const result = await api.getRequestStatus(requestId);
    if (result.turn.status === "completed" && result.assistantMessage) {
      addAssistantMessage(result.assistantMessage);
      pendingTurns.value = pendingTurns.value.filter(turn => turn.requestId !== requestId);
      statusText.value = "已恢复这条请求的最终回复。";
    } else if (result.turn.status === "failed") {
      pendingTurns.value = pendingTurns.value.filter(turn => turn.requestId !== requestId);
      addSystemMessage("此前一条请求未能执行：" + (result.turn.errorCode ?? "CORE_REQUEST_FAILED"));
    } else {
      pendingTurns.value = pendingTurns.value.map(turn => turn.requestId === requestId ? result.turn : turn);
      statusText.value = result.turn.status === "indeterminate"
        ? "Core 仍无法确认该请求是否完成；不会自动重发。"
        : "Core 仍在处理该请求；稍后可以再次查询。";
    }
  } catch (error) {
    statusText.value = error instanceof Error ? error.message : "查询请求状态失败。";
  }
}

async function restoreSession(): Promise<void> {
  if (loading.value) return;
  loading.value = true;
  statusText.value = "正在检查 Core 设备凭据……";
  try {
    const currentDevice = await api.me();
    device.value = currentDevice;
    const conversations = await api.listConversations(50);
    const conversation = conversations[0] ?? await api.createConversation("桂芬儿 Core");
    conversationId.value = conversation.id;
    const history = await api.getMessages(conversation.id, 200);
    messages.value = history.map(message => ({
      id: message.id,
      role: message.role === "user" ? "我" : "桂芬儿",
      text: message.content,
      persisted: true
    }));
    await refreshMemories();
    await reconcilePendingTurns();
    terminalRequests.clear();
    createCoordinator(conversation.id);
  } catch (error) {
    disposeCoordinator();
    if (error instanceof CoreApiError && error.status === 401) {
      device.value = null;
      statusText.value = "此终端尚未配对，请输入一次性配对码。";
    } else {
      statusText.value = error instanceof Error
        ? "Core 暂时不可用：" + error.message
        : "Core 暂时不可用，请稍后重试。";
    }
  } finally {
    loading.value = false;
  }
}

async function pairDevice(): Promise<void> {
  const code = pairingCode.value.trim();
  if (!/^[A-Za-z0-9_-]{32}$/.test(code) || pairing.value) return;
  pairing.value = true;
  statusText.value = "正在安全配对……";
  try {
    device.value = await api.pair(code, getOrCreateDeviceId());
    pairingCode.value = "";
    await restoreSession();
  } catch (error) {
    statusText.value = error instanceof Error ? error.message : "配对失败，请检查配对码。";
  } finally {
    pairing.value = false;
  }
}

function sendMessage(): void {
  const text = draft.value.trim();
  if (!text || !connected.value || !coordinator) return;
  const messageId = coordinator.enqueueUserText(text);
  if (!messageId) {
    statusText.value = "消息队列已满或当前无法接收，本条消息没有发送。";
    return;
  }
  messages.value.push({ id: messageId, role: "我", text, persisted: false });
  draft.value = "";
}

async function reconnectAndRecover(): Promise<void> {
  if (!adapter || !coordinator) {
    await restoreSession();
    return;
  }
  await recoverRequest();
}

async function recoverRequest(): Promise<void> {
  if (!adapter || !coordinator) return;
  const online = await adapter.refreshConnection();
  if (!online) {
    statusText.value = "Core 尚未恢复连接；请求仍保持不确定，不会自动重发。";
    return;
  }
  await coordinator.recoverUncertain();
}

async function logout(): Promise<void> {
  if (loading.value) return;
  loading.value = true;
  try {
    await api.logout();
    disposeCoordinator();
    device.value = null;
    conversationId.value = null;
    messages.value = [];
    pendingTurns.value = [];
    memories.value = [];
    memorySearchResults.value = null;
    activeTab.value = "chat";
    cancelRemember();
    cancelCorrection();
    statusText.value = "已退出 Core 设备配对。";
  } catch (error) {
    statusText.value = error instanceof Error ? error.message : "退出失败，请检查连接。";
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void restoreSession();
});

onUnmounted(() => {
  disposeCoordinator();
});
</script>

<template>
  <section class="core-panel">
    <header class="core-header">
      <div>
        <h2>桂芬儿 Core 1.0</h2>
        <p>独立中枢 · 安全 HTTP 测试通道</p>
      </div>
      <span class="core-state" :class="{ online: connected }">
        {{ connected ? "已连接" : device ? "已配对" : "未配对" }}
      </span>
    </header>

    <p class="core-status" role="status">{{ statusText }}</p>

    <div v-if="!device" class="core-pairing">
      <label for="core-pairing-code">一次性配对码</label>
      <div class="core-pairing-row">
        <input
          id="core-pairing-code"
          v-model="pairingCode"
          type="text"
          inputmode="text"
          autocomplete="one-time-code"
          maxlength="32"
          placeholder="输入 Unraid 终端生成的配对码"
          :disabled="loading || pairing"
        />
        <button
          type="button"
          :disabled="loading || pairing || !/^[A-Za-z0-9_-]{32}$/.test(pairingCode.trim())"
          @click="pairDevice"
        >
          {{ pairing ? "正在配对" : "配对 Core" }}
        </button>
      </div>
      <small>配对成功后，长期设备凭据只保存在 HttpOnly Cookie 中，网页脚本无法读取。记忆管理需要管理员使用带 <code>--memory</code> 权限的配对码。</small>
    </div>

    <template v-else>
      <div class="core-device">
        <div>
          <strong>{{ device.deviceName }}</strong>
          <small>{{ canReadMemories ? "已授权记忆读写能力" : "仅有对话权限" }}</small>
        </div>
        <button type="button" class="core-quiet-button" :disabled="loading" @click="logout">退出配对</button>
      </div>

      <nav class="core-tabs" aria-label="Core 功能">
        <button type="button" :class="{ selected: activeTab === 'chat' }" @click="activeTab = 'chat'">对话</button>
        <button
          v-if="canReadMemories"
          type="button"
          :class="{ selected: activeTab === 'memories' }"
          @click="showMemoryTab"
        >记忆管理</button>
        <span v-else>记忆权限未授权</span>
      </nav>

      <div v-if="activeTab === 'chat'" class="core-chat-view">
        <div v-if="rememberTarget" class="core-memory-editor">
          <strong>把这条经历记下来</strong>
          <p>这会把你选中的原始消息作为记忆来源。保存前可以修改内容和类别。</p>
          <label>记忆内容</label>
          <textarea v-model="rememberContent" rows="3" maxlength="8000" />
          <div class="core-memory-fields">
            <label>类别
              <select v-model="rememberType">
                <option value="personal_fact">个人事实</option>
                <option value="preference">偏好</option>
                <option value="relationship">关系</option>
                <option value="commitment">约定</option>
                <option value="project">项目</option>
              </select>
            </label>
            <label>隐私级别
              <select v-model="rememberSensitivity">
                <option value="ordinary">普通</option>
                <option value="personal">个人</option>
              </select>
            </label>
          </div>
          <div class="core-memory-actions">
            <button type="button" :disabled="memoryLoading || !rememberContent.trim()" @click="saveRemember">确认保存</button>
            <button type="button" class="core-quiet-button" :disabled="memoryLoading" @click="cancelRemember">取消</button>
          </div>
        </div>

      <div class="core-messages" aria-live="polite">
        <p v-if="messages.length === 0" class="core-empty">你好，我是桂芬儿。Core 已准备好，等你说话。</p>
        <article
          v-for="message in messages"
          :key="message.id"
          class="core-message"
          :class="message.role === '我' ? 'mine' : message.role === '系统' ? 'system' : 'assistant'"
        >
          <strong>{{ message.role }}</strong>
          <p>{{ message.text }}</p>
          <button
            v-if="canWriteMemories && message.role === '我' && message.persisted === true && isUuid(message.id)"
            type="button"
            class="core-message-action"
            @click="beginRemember(message)"
          >记住这条</button>
        </article>
      </div>

      <div v-if="pendingTurns.length > 0" class="core-warning core-pending">
        <strong>发现上次会话中尚未结束的请求</strong>
        <p>刷新页面不会丢失 Core 已持久化的请求。这里会查询原 requestId，不会重新发送消息。</p>
        <div v-for="turn in pendingTurns" :key="turn.id" class="core-pending-row">
          <span>{{ turn.status === "indeterminate" ? "结果不确定" : "仍在处理中" }} · {{ turn.requestId.slice(0, 12) }}</span>
          <button type="button" @click="queryPendingTurn(turn.requestId)">查询状态</button>
        </div>
      </div>

      <div v-if="uncertain" class="core-warning">
        <strong>请求结果待确认</strong>
        <p>不会自动重发这条消息，避免模型重复执行。连接恢复后可以查询原 requestId 的状态。</p>
        <button type="button" :disabled="loading" @click="recoverRequest">查询原请求状态</button>
      </div>

      <form class="core-composer" @submit.prevent="sendMessage">
        <textarea
          v-model="draft"
          rows="2"
          maxlength="16000"
          placeholder="在这里和桂芬儿 Core 交流……"
          :disabled="!connected"
        />
        <button type="submit" :disabled="!connected || !draft.trim()">
          {{ sending ? "发送并排队" : "发送" }}
        </button>
      </form>

      <button type="button" class="core-quiet-button core-reconnect" :disabled="loading" @click="reconnectAndRecover">
        重新连接 / 恢复请求状态
      </button>
      </div>

      <section v-else class="core-memory-view">
        <header class="core-memory-header">
          <div>
            <strong>桂芬儿的长期记忆</strong>
            <p>只有明确记住或确认的内容才会进入长期记忆。</p>
          </div>
          <button type="button" class="core-quiet-button" :disabled="memoryLoading" @click="refreshMemories">刷新</button>
        </header>

        <form class="core-memory-search" @submit.prevent="searchMemoryList">
          <input v-model="memorySearchText" type="search" placeholder="搜索记忆内容……" maxlength="200" />
          <button type="submit" :disabled="memoryLoading || !memorySearchText.trim()">搜索</button>
          <button type="button" class="core-quiet-button" :disabled="memoryLoading" @click="clearMemorySearch">清除</button>
        </form>

        <p v-if="memoryError" class="core-memory-error" role="alert">{{ memoryError }}</p>
        <p v-else-if="memoryLoading" class="core-empty">正在读取记忆……</p>
        <p v-else-if="displayedMemories.length === 0" class="core-empty">
          {{ memorySearchResults ? "没有找到匹配的记忆。" : "这里还没有长期记忆。你可以在对话中点击“记住这条”。" }}
        </p>

        <article v-for="memory in displayedMemories" :key="memory.item.id" class="core-memory-card">
          <div class="core-memory-meta">
            <span>{{ memoryTypeLabel(memory.item.memoryType) }}</span>
            <span>{{ memoryStatusLabel(memory.item.status) }}</span>
            <span>{{ memory.item.sensitivity === "personal" ? "个人" : "普通" }}</span>
          </div>
          <p class="core-memory-content">{{ memory.currentVersion?.content ?? "当前没有可展示的版本内容。" }}</p>
          <small v-if="memory.currentVersion">
            版本 {{ memory.currentVersion.versionNo }} · {{ memory.currentVersion.confirmationState === "explicit_remember_request" ? "用户明确记住" : memory.currentVersion.confirmationState === "user_confirmed" ? "用户已确认" : "来源已验证" }}
          </small>
          <small v-if="memory.sources.length > 0">
            来源：{{ memory.sources.length }} 条 · {{ memory.sources.every(source => source.validationStatus === "verified") ? "均已核验" : "包含未核验来源" }}
          </small>

          <div v-if="editingMemoryId === memory.item.id" class="core-memory-editor">
            <label>修正后的内容</label>
            <textarea v-model="editingMemoryContent" rows="3" maxlength="8000" />
            <label>选择这次纠正所依据的对话消息</label>
            <select v-model="editingSourceMessageId">
              <option value="" disabled>选择一条本人消息</option>
              <option v-for="message in userSourceMessages" :key="message.id" :value="message.id">
                {{ sourceMessageLabel(message) }}
              </option>
            </select>
            <div class="core-memory-actions">
              <button type="button" :disabled="memoryLoading || !editingMemoryContent.trim() || !editingSourceMessageId" @click="saveCorrection">保存纠正</button>
              <button type="button" class="core-quiet-button" :disabled="memoryLoading" @click="cancelCorrection">取消</button>
            </div>
          </div>

          <div v-if="canWriteMemories" class="core-memory-actions">
            <button v-if="memory.item.status === 'proposed'" type="button" :disabled="memoryLoading" @click="confirmMemory(memory)">确认记忆</button>
            <button
              v-if="memory.item.status === 'active' && memory.currentVersion"
              type="button"
              class="core-quiet-button"
              :disabled="memoryLoading"
              @click="beginCorrection(memory)"
            >纠正</button>
            <button
              v-if="memory.item.status === 'active'"
              type="button"
              class="core-quiet-button"
              :disabled="memoryLoading"
              @click="retractMemory(memory)"
            >撤回</button>
            <button
              v-if="memory.item.status !== 'retracted'"
              type="button"
              class="core-quiet-button"
              :disabled="memoryLoading"
              @click="deleteMemory(memory)"
            >{{ deleteConfirmMemoryId === memory.item.id ? "确认永久删除" : "删除" }}</button>
            <button
              v-if="deleteConfirmMemoryId === memory.item.id"
              type="button"
              class="core-quiet-button"
              :disabled="memoryLoading"
              @click="deleteConfirmMemoryId = null"
            >取消删除</button>
          </div>
        </article>
      </section>
    </template>
  </section>
</template>

<style scoped>
.core-panel {
  margin: 24px 0;
  padding: 20px;
  border: 1px solid #d7dce5;
  border-radius: 16px;
  background: #fff;
  color: #202633;
}
.core-header, .core-device, .core-pairing-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.core-header h2 { margin: 0; font-size: 1.15rem; }
.core-header p, .core-status, .core-pairing small { color: #687386; }
.core-header p { margin: 5px 0 0; font-size: .88rem; }
.core-state {
  flex: 0 0 auto;
  padding: 5px 10px;
  border-radius: 999px;
  background: #eef1f5;
  color: #5a6473;
  font-size: .8rem;
}
.core-state.online { background: #e5f5eb; color: #176b38; }
.core-status { min-height: 1.4em; margin: 14px 0; font-size: .9rem; }
.core-pairing label { display: block; margin-bottom: 8px; font-weight: 600; }
.core-pairing-row input, .core-composer textarea {
  min-width: 0;
  width: 100%;
  padding: 11px 12px;
  border: 1px solid #cbd2dc;
  border-radius: 9px;
  font: inherit;
}
.core-pairing-row button, .core-composer button, .core-warning button {
  flex: 0 0 auto;
  border: 0;
  border-radius: 9px;
  padding: 11px 15px;
  background: #263449;
  color: white;
  cursor: pointer;
}
.core-pairing-row button:disabled, .core-composer button:disabled, .core-warning button:disabled {
  opacity: .45;
  cursor: not-allowed;
}
.core-pairing small { display: block; margin-top: 8px; line-height: 1.5; }
.core-device { padding: 10px 0; border-top: 1px solid #edf0f4; }
.core-quiet-button {
  border: 1px solid #cbd2dc;
  border-radius: 8px;
  padding: 7px 10px;
  background: #fff;
  color: #435066;
  cursor: pointer;
}
.core-messages {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 360px;
  overflow: auto;
  padding: 12px 0;
}
.core-empty { color: #7b8492; text-align: center; }
.core-message {
  max-width: 88%;
  padding: 10px 13px;
  border-radius: 12px;
  background: #f1f4f8;
  overflow-wrap: anywhere;
}
.core-message.mine { align-self: flex-end; background: #eaf1fb; }
.core-message.system { align-self: center; max-width: 100%; background: #fff4e5; color: #80511a; }
.core-message strong { font-size: .78rem; color: #687386; }
.core-message p { margin: 5px 0 0; white-space: pre-wrap; line-height: 1.55; }
.core-warning { margin: 8px 0; padding: 12px; border: 1px solid #e5c58c; border-radius: 10px; background: #fff9ef; }
.core-warning p { margin: 6px 0 10px; font-size: .88rem; }
.core-pending-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-top: 7px; font-size: .86rem; }
.core-pending-row button { border: 1px solid #cbd2dc; border-radius: 8px; padding: 6px 9px; background: white; color: #435066; cursor: pointer; }
.core-composer { display: flex; align-items: flex-end; gap: 10px; }
.core-composer textarea { resize: vertical; }
.core-reconnect { margin-top: 10px; }
.core-device small { display: block; margin-top: 3px; color: #7b8492; font-size: .78rem; }
.core-tabs { display: flex; align-items: center; gap: 8px; padding: 10px 0; border-top: 1px solid #edf0f4; }
.core-tabs button { border: 1px solid #cbd2dc; border-radius: 8px; padding: 7px 12px; background: #fff; color: #435066; cursor: pointer; }
.core-tabs button.selected { background: #263449; border-color: #263449; color: #fff; }
.core-tabs span { color: #7b8492; font-size: .82rem; }
.core-chat-view, .core-memory-view { min-width: 0; }
.core-message-action { margin-top: 8px; border: 1px solid #cbd2dc; border-radius: 7px; padding: 5px 8px; background: #fff; color: #435066; font-size: .78rem; cursor: pointer; }
.core-memory-editor { margin: 10px 0; padding: 12px; border: 1px solid #cbd2dc; border-radius: 10px; background: #f8fafc; }
.core-memory-editor > strong { display: block; }
.core-memory-editor p { margin: 5px 0 10px; color: #687386; font-size: .86rem; }
.core-memory-editor label { display: block; margin: 8px 0 5px; font-size: .86rem; font-weight: 600; }
.core-memory-editor textarea, .core-memory-editor select, .core-memory-search input {
  box-sizing: border-box; width: 100%; min-width: 0; padding: 9px 10px;
  border: 1px solid #cbd2dc; border-radius: 8px; background: #fff; color: #202633; font: inherit;
}
.core-memory-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.core-memory-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; }
.core-memory-actions button, .core-memory-search button {
  border: 0; border-radius: 8px; padding: 8px 11px; background: #263449; color: white; cursor: pointer;
}
.core-memory-actions button:disabled, .core-memory-search button:disabled { opacity: .45; cursor: not-allowed; }
.core-memory-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.core-memory-header strong { font-size: 1rem; }
.core-memory-header p { margin: 4px 0 0; color: #687386; font-size: .84rem; }
.core-memory-search { display: flex; gap: 8px; margin: 12px 0; }
.core-memory-search input { flex: 1; }
.core-memory-search .core-quiet-button, .core-memory-actions .core-quiet-button {
  border: 1px solid #cbd2dc; background: #fff; color: #435066;
}
.core-memory-error { padding: 9px 11px; border-radius: 8px; background: #fff4e5; color: #80511a; }
.core-memory-card { margin: 10px 0; padding: 12px; border: 1px solid #e1e5eb; border-radius: 10px; }
.core-memory-meta { display: flex; flex-wrap: wrap; gap: 7px; }
.core-memory-meta span { padding: 3px 7px; border-radius: 6px; background: #eef1f5; color: #5a6473; font-size: .75rem; }
.core-memory-content { margin: 9px 0; white-space: pre-wrap; line-height: 1.55; overflow-wrap: anywhere; }
.core-memory-card > small { display: block; margin-top: 4px; color: #7b8492; font-size: .78rem; }
@media (max-width: 600px) {
  .core-panel { padding: 14px; }
  .core-pairing-row, .core-composer { align-items: stretch; flex-direction: column; }
  .core-pairing-row button, .core-composer button { width: 100%; }
  .core-message { max-width: 96%; }
  .core-memory-fields { grid-template-columns: 1fr; }
  .core-memory-search { flex-wrap: wrap; }
  .core-memory-search input { flex-basis: 100%; }
}
</style>
