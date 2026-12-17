<script setup lang="ts">
import { onMounted, ref } from "vue";
import {
  CoreApiClient,
  CoreApiError,
  type CoreDevice,
  type CoreBackendCapabilities,
} from "../core/CoreApiClient";
import { getOrCreateDeviceId } from "../utils/deviceIdentity";
import { isCoreUnauthorized, loadCoreSession } from "../core/CoreSessionBootstrap";

const emit = defineEmits<{ authenticated: []; paired: []; revoked: [] }>();
const api = new CoreApiClient(window.location.origin);
const phase = ref<"checking" | "unpaired" | "paired" | "error">("checking");
const device = ref<CoreDevice | null>(null);
const capabilities = ref<CoreBackendCapabilities | null>(null);
const terminalId = ref("");
const pairingCode = ref("");
const busy = ref(false);
const statusText = ref("正在检查 Core 设备认证……");
const errorText = ref("");
const panelMounted = ref(false);
const bootstrapStarted = ref(false);
const bootstrapStage = ref("等待组件挂载");
const pageOrigin = window.location.origin;
const meUrl = `${pageOrigin}/core/v1/me`;
const connectivityUrl = `${pageOrigin}/core/v1/connectivity`;
const minimalProbeResult = ref("尚未执行");

async function runRequestOptionProbes(url: string): Promise<string> {
  const acceptHeaders = new Headers({ accept: "application/json" });
  const probes: Array<{ label: string; init: RequestInit }> = [
    { label: "仅 method: GET", init: { method: "GET" } },
    { label: "增加 accept 请求头", init: { method: "GET", headers: acceptHeaders } },
    { label: "增加 credentials: include", init: { method: "GET", credentials: "include" } },
    { label: "增加 cache: no-store", init: { method: "GET", cache: "no-store" } },
    { label: "增加 redirect: error", init: { method: "GET", redirect: "error" } },
    {
      label: "CoreApiClient 完整选项",
      init: {
        method: "GET",
        headers: acceptHeaders,
        credentials: "include",
        cache: "no-store",
        redirect: "error",
      },
    },
  ];
  const results: string[] = [];
  for (const probe of probes) {
    try {
      const response = await fetch(url, probe.init);
      results.push(`${probe.label}：HTTP ${response.status}`);
    } catch (error) {
      const reason = error instanceof TypeError ? "fetch rejected" : "请求未完成";
      results.push(`${probe.label}：${reason}`);
    }
  }
  return results.join("；");
}

function describeError(error: unknown): string {
  if (error instanceof CoreApiError) {
    if (error.status === 0) return "浏览器无法建立 Core API 连接，正在进行独立连通性检查……";
    if (error.code === "DEVICE_AUTH_REQUIRED") return "此浏览器尚未与 Core 配对，或设备凭证已经失效。";
    if (error.code === "DEVICE_SCOPE_REQUIRED") return "当前设备缺少对话权限，请由 Core 管理员重新授权。";
    if (error.code === "DEVICE_TERMINAL_ALREADY_PAIRED") {
      return "这个浏览器终端 ID 已绑定到另一条有效设备凭证。请先在 Core 管理端撤销旧设备，再使用当前配对码重试；本次冲突不会消耗配对码。";
    }
    if (error.code === "ORIGIN_NOT_ALLOWED") return "当前网页 Origin 不在 Core 允许列表中。";
    const endpoint = error.path ? `请求 ${error.path}：` : "";
    return `${endpoint}${error.code}（HTTP ${error.status}）`;
  }
  return error instanceof Error ? error.message : "未知错误";
}

async function describeFailure(error: unknown): Promise<string> {
  if (error instanceof CoreApiError && error.status === 0) {
    const failedPath = error.path || "未知接口";
    bootstrapStage.value = `浏览器 fetch 已调用 ${failedPath}，但未获得 HTTP 响应；正在独立探测连接`;
    try {
      await api.getConnectivity();
      bootstrapStage.value = "主请求未获得 HTTP 响应；独立 connectivity 探测已收到 HTTP 响应";
      return `主请求 ${failedPath} 失败（${error.code}）；独立探测 /core/v1/connectivity 成功。请比较两个请求的浏览器策略与网络路径；这不是未配对状态。`;
    } catch (probeError) {
      const probeCode = probeError instanceof CoreApiError ? probeError.code : "UNKNOWN_ERROR";
      const probePath = probeError instanceof CoreApiError && probeError.path
        ? probeError.path
        : "/core/v1/connectivity";
      bootstrapStage.value = `主请求 ${failedPath} 与独立探测 ${probePath} 均未获得 HTTP 响应；正在进行最小请求对照测试`;
      const healthResult = await fetch(`${pageOrigin}/health`).then(
        response => `HTTP ${response.status}`,
        () => "fetch rejected",
      );
      const optionResults = await runRequestOptionProbes(connectivityUrl);
      minimalProbeResult.value = `同源 /health：${healthResult}；connectivity 请求选项隔离：${optionResults}`;
      bootstrapStage.value = "已完成 Core 请求选项隔离测试";
      return `主请求 ${failedPath} 失败（${error.code}）；独立探测 ${probePath} 也失败（${probeCode}）。${minimalProbeResult.value}。测试仅使用只读 GET，不发送配对码或请求正文。`;
    }
  }
  if (error instanceof CoreApiError) {
    bootstrapStage.value = `${error.path || "Core API"} 已收到 HTTP ${error.status} 响应`;
  }
  return describeError(error);
}

async function refreshSession(): Promise<void> {
  bootstrapStarted.value = true;
  bootstrapStage.value = "正在请求 /core/v1/me";
  phase.value = "checking";
  errorText.value = "";
  try {
    const session = await loadCoreSession(api);
    bootstrapStage.value = "已完成 /me 与 /capabilities 两步检查";
    device.value = session.device;
    capabilities.value = session.capabilities;
    phase.value = "paired";
    statusText.value = "Core 设备已认证。正在初始化统一会话……";
    emit("authenticated");
  } catch (error) {
    if (isCoreUnauthorized(error)) {
      bootstrapStage.value = "收到 HTTP 401：此浏览器尚未配对，或设备凭证已失效";
      device.value = null;
      capabilities.value = null;
      phase.value = "unpaired";
      statusText.value = "此浏览器尚未与 Core 配对。";
      return;
    }
    phase.value = "error";
    errorText.value = await describeFailure(error);
    statusText.value = "Core 连接检查未完成；请查看下方自动诊断结果。";
  }
}

async function pairDevice(): Promise<void> {
  const code = pairingCode.value.trim();
  if (!code || busy.value) return;
  busy.value = true;
  errorText.value = "";
  try {
    terminalId.value = terminalId.value || getOrCreateDeviceId();
    await api.pair(code, terminalId.value);
    pairingCode.value = "";
    statusText.value = "配对请求已由 Core 确认成功，正在重新初始化主会话……";
    // The pair response has already set the HttpOnly credential. Reload now;
    // do not let a secondary status read prevent the host from replacing its
    // stale pre-pair 401 session.
    emit("paired");
  } catch (error) {
    errorText.value = await describeFailure(error);
  } finally {
    busy.value = false;
  }
}

async function logoutDevice(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    await api.logout();
    device.value = null;
    capabilities.value = null;
    phase.value = "unpaired";
    statusText.value = "已退出并撤销此设备的 Core 凭证。";
    emit("revoked");
  } catch (error) {
    errorText.value = await describeFailure(error);
  } finally {
    busy.value = false;
  }
}

onMounted(() => {
  panelMounted.value = true;
  bootstrapStage.value = "组件已挂载，准备执行 Core 检查";
  terminalId.value = getOrCreateDeviceId();
  void refreshSession();
});
</script>

<template>
  <section class="core-text-panel">
    <header class="core-panel-header">
      <div>
        <h2>Core 配对与设备管理</h2>
        <p>此处只负责设备身份和授权状态；主页面是唯一文字与语音对话入口。</p>
      </div>
      <span class="core-phase" :class="phase">{{ phase === "paired" ? "Core 已认证" : phase === "unpaired" ? "等待配对" : phase === "checking" ? "检查中" : "待检查" }}</span>
    </header>

    <p class="core-status" aria-live="polite">{{ statusText }}</p>
    <p v-if="errorText" class="core-error" role="alert">{{ errorText }}</p>

    <details class="core-diagnostics" :open="phase === 'error'">
      <summary>浏览器连接诊断</summary>
      <dl>
        <dt>页面 Origin</dt><dd>{{ pageOrigin }}</dd>
        <dt>Core 主请求目标</dt><dd>{{ meUrl }}</dd>
        <dt>独立探测目标</dt><dd>{{ connectivityUrl }}</dd>
        <dt>组件挂载</dt><dd>{{ panelMounted ? "已挂载" : "尚未挂载" }}</dd>
        <dt>检查启动</dt><dd>{{ bootstrapStarted ? "已启动" : "尚未启动" }}</dd>
        <dt>当前阶段</dt><dd>{{ bootstrapStage }}</dd>
        <dt>请求选项隔离</dt><dd>{{ minimalProbeResult }}</dd>
      </dl>
    </details>

    <div v-if="phase === 'checking'" class="core-muted">正在检查浏览器中的 HttpOnly 设备凭证……</div>

    <form v-else-if="phase === 'unpaired'" class="core-pair-form" @submit.prevent="pairDevice">
      <p>先在局域网中的 Core 管理中心创建设备并生成一次性配对码，再在这里输入。设备名称和权限由 Core 管理员预先指定；浏览器只提交稳定终端 ID，不会提交认证秘密。</p>
      <label>
        一次性配对码
        <input v-model="pairingCode" type="password" inputmode="text" autocomplete="off" maxlength="32" placeholder="输入 32 位配对码" required />
      </label>
      <button type="submit" :disabled="busy || pairingCode.trim().length !== 32">{{ busy ? "正在配对……" : "配对此浏览器" }}</button>
    </form>

    <div v-else-if="phase === 'error'" class="core-error-state">
      <button type="button" :disabled="busy" @click="refreshSession">重新检查</button>
    </div>

    <div v-else-if="phase === 'paired'" class="core-session">
      <div class="core-device-row">
        <div>
          <strong>{{ device?.deviceName }}</strong>
          <p class="core-muted">Core 设备 ID：{{ device?.id }}</p>
          <p class="core-muted">终端 ID：{{ terminalId }}</p>
          <p class="core-muted">权限：{{ device?.scopes.join(", ") }}</p>
        </div>
        <div class="core-actions">
          <button type="button" :disabled="busy" @click="refreshSession">刷新状态</button>
          <button type="button" :disabled="busy" @click="logoutDevice">退出并撤销此设备</button>
        </div>
      </div>

      <p v-if="capabilities" class="core-muted">
        协议：requestId 幂等 {{ capabilities.backendProtocol.idempotency ? "支持" : "不支持" }}；
        状态查询 {{ capabilities.backendProtocol.statusQuery ? "支持" : "不支持" }}；
        事件续传 {{ capabilities.backendProtocol.eventResume ? "支持" : "不支持" }}。
      </p>
      <p class="core-muted">终端 ID 只是稳定标识，不是认证凭据。实际认证由 Core 管理的 HttpOnly Cookie 完成。配对声明的 dialogue 能力不会自行授予 Memory 或其他权限。</p>
    </div>
  </section>
</template>

<style scoped>
.core-text-panel { margin: 1rem 0; padding: 1rem; border: 1px solid #64748b55; border-radius: 12px; display: grid; gap: .85rem; }
.core-diagnostics { border-top: 1px solid #64748b33; padding-top: .65rem; font-size: .85rem; }
.core-diagnostics summary { cursor: pointer; color: #64748b; }
.core-diagnostics dl { display: grid; grid-template-columns: minmax(7rem, auto) 1fr; gap: .35rem .75rem; margin: .65rem 0 0; }
.core-diagnostics dt { color: #64748b; }
.core-diagnostics dd { margin: 0; overflow-wrap: anywhere; }
.core-panel-header, .core-device-row { display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap; }
.core-panel-header h2 { margin: 0 0 .25rem; font-size: 1.1rem; }
.core-panel-header p, .core-status, .core-muted { margin: 0; color: #64748b; font-size: .88rem; overflow-wrap: anywhere; }
.core-phase { border-radius: 999px; padding: .25rem .65rem; font-size: .78rem; background: #64748b22; }
.core-phase.paired { background: #16a34a22; color: #15803d; }
.core-phase.error { background: #dc262622; color: #b91c1c; }
.core-error { margin: 0; color: #b91c1c; }
.core-pair-form { display: grid; gap: .65rem; }
.core-pair-form p { margin: 0; font-size: .9rem; }
.core-pair-form label { display: grid; gap: .3rem; font-size: .85rem; }
.core-text-panel input { width: 100%; box-sizing: border-box; border: 1px solid #94a3b866; border-radius: 8px; padding: .6rem; font: inherit; background: transparent; color: inherit; }
.core-text-panel button { border: 1px solid #64748b66; border-radius: 8px; padding: .55rem .8rem; font: inherit; cursor: pointer; }
.core-text-panel button:disabled { opacity: .55; cursor: not-allowed; }
.core-actions { display: flex; gap: .5rem; flex-wrap: wrap; }
.core-error-state { display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap; }
</style>
