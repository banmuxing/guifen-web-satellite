import { randomUUID } from "node:crypto";
import { ModelService } from "./model.service.js";
import { createConfiguredModelProvider, type ModelRuntimeConfig } from "./runtime-config.js";
import type { FetchLike } from "./deepseek.adapter.js";
import type { ModelResponse } from "./model.types.js";

export interface ModelProbeResult {
  readonly response: ModelResponse;
}

export async function executeModelProbe(
  config: ModelRuntimeConfig,
  fetchImpl?: FetchLike
): Promise<ModelProbeResult> {
  if (!config.deepseekApiKey) {
    throw new Error("DeepSeek API Key 未配置；未发送任何网络请求。");
  }

  const probeConfig: ModelRuntimeConfig = {
    ...config,
    defaultTimeoutMs: 20_000,
    defaultMaxOutputTokens: 64,
    defaultReasoning: "disabled",
    defaultTemperature: 0
  };
  const provider = createConfiguredModelProvider(probeConfig, fetchImpl);
  const service = new ModelService(provider, probeConfig);
  const response = await service.generate({
    requestId: randomUUID(),
    messages: [
      {
        role: "user",
        content: "这是一条模型连接验收请求。请只回复：桂芬儿 Core 模型连接测试成功。"
      }
    ]
  });
  return { response };
}

export function formatModelProbeResult(result: ModelProbeResult): string {
  const { response } = result;
  return [
    "DeepSeek 模型连接测试成功。",
    `实际模型：${response.model}`,
    `供应商响应 ID：${response.providerResponseId ?? "未提供"}`,
    `响应耗时：${response.durationMs} ms`,
    `输入 Token：${response.usage.inputTokens ?? "不可用"}`,
    `输出 Token：${response.usage.outputTokens ?? "不可用"}`,
    `总 Token：${response.usage.totalTokens ?? "不可用"}`,
    `缓存命中 Token：${response.usage.cacheHitInputTokens ?? "不可用"}`,
    `缓存未命中 Token：${response.usage.cacheMissInputTokens ?? "不可用"}`,
    `推理 Token：${response.usage.reasoningTokens ?? "不可用"}`,
    "",
    "模型返回文本：",
    response.text
  ].join("\n");
}
