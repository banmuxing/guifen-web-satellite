import { closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { ModelProviderError } from "./model.error.js";
import { DeepSeekAdapter, type FetchLike } from "./deepseek.adapter.js";
import { OpenAICompatibleAdapter } from "./openai-compatible.adapter.js";
import { DEFAULT_OLLAMA_BASE_URL, OllamaAdapter } from "./ollama.adapter.js";
import type { ModelProvider } from "./model.provider.js";
import type { ModelReasoningMode } from "./model.types.js";

const DEFAULT_BASE_URL = "https://api.deepseek.com";
const DEFAULT_MODEL_ID = "deepseek-flash";

export interface ModelRuntimeConfig {
  readonly deepseekApiKey?: string;
  readonly deepseekBaseUrl: string;
  readonly deepseekModelId: string;
  readonly ollamaBaseUrl?: string;
  readonly ollamaContextWindowTokens?: number;
  readonly ollamaContextSafetyMarginTokens?: number;
  readonly ollamaMaxInputTokens?: number;
  readonly defaultTimeoutMs: number;
  /** Longer deadline for complex reasoning and planning; independent of ordinary chat and research. */
  readonly reasoningTimeoutMs?: number;
  /** Longer per-generation deadline for evidence synthesis; independent of ordinary chat. */
  readonly researchTimeoutMs?: number;
  readonly defaultMaxOutputTokens: number;
  readonly defaultReasoning: ModelReasoningMode;
  readonly defaultTemperature?: number;
}

type Environment = Readonly<Record<string, string | undefined>>;

function optionalText(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function boundedInteger(
  value: string | undefined,
  fallback: number,
  name: string,
  minimum: number,
  maximum: number
): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new ModelProviderError("configuration_error", `${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return parsed;
}

function validateBaseUrl(value: string | undefined): string {
  const candidate = optionalText(value) ?? DEFAULT_BASE_URL;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new ModelProviderError("configuration_error", "DEEPSEEK_BASE_URL is invalid");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new ModelProviderError("configuration_error", "DEEPSEEK_BASE_URL must be HTTPS without credentials, query, or fragment");
  }
  return url.toString().replace(/\/$/, "");
}

function validateOllamaBaseUrl(value: string | undefined): string {
  const candidate = optionalText(value) ?? DEFAULT_OLLAMA_BASE_URL;
  let url: URL;
  try { url = new URL(candidate); }
  catch { throw new ModelProviderError("configuration_error", "OLLAMA_BASE_URL is invalid"); }
  if (url.protocol !== "http:" || url.hostname !== "192.168.0.232" || url.port !== "11434" ||
      url.pathname.replace(/\/$/, "") !== "/v1" || url.username || url.password || url.search || url.hash) {
    throw new ModelProviderError("configuration_error", "OLLAMA_BASE_URL must use the approved Ollama LAN endpoint");
  }
  return url.toString().replace(/\/$/, "");
}

export function loadModelRuntimeConfig(env: Environment = process.env): ModelRuntimeConfig {
  const inlineApiKey = optionalText(env.DEEPSEEK_API_KEY);
  const apiKeyFile = optionalText(env.DEEPSEEK_API_KEY_FILE);
  if (inlineApiKey && apiKeyFile) {
    throw new ModelProviderError("configuration_error", "Configure only one of DEEPSEEK_API_KEY or DEEPSEEK_API_KEY_FILE");
  }

  let apiKey = inlineApiKey;
  if (apiKeyFile) {
    if (!isAbsolute(apiKeyFile)) {
      throw new ModelProviderError("configuration_error", "DEEPSEEK_API_KEY_FILE must be an absolute path");
    }
    let descriptor: number | undefined;
    try {
      descriptor = openSync(apiKeyFile, "r");
      const stat = fstatSync(descriptor);
      if (!stat.isFile() || stat.size < 1 || stat.size > 4096) {
        throw new Error("invalid secret file");
      }
      apiKey = readFileSync(descriptor, "utf8").trim();
    } catch {
      throw new ModelProviderError("configuration_error", "DEEPSEEK_API_KEY_FILE could not be read safely");
    } finally {
      if (descriptor !== undefined) closeSync(descriptor);
    }
  }

  if (apiKey && apiKey.length > 4096) {
    throw new ModelProviderError("configuration_error", "DEEPSEEK_API_KEY is too long");
  }

  const ollamaContextWindowTokens = boundedInteger(env.OLLAMA_CONTEXT_WINDOW_TOKENS, 4_096, "OLLAMA_CONTEXT_WINDOW_TOKENS", 1_024, 262_144);
  const ollamaContextSafetyMarginTokens = boundedInteger(env.OLLAMA_CONTEXT_SAFETY_MARGIN_TOKENS, 384, "OLLAMA_CONTEXT_SAFETY_MARGIN_TOKENS", 128, 32_768);
  if (ollamaContextSafetyMarginTokens >= ollamaContextWindowTokens) {
    throw new ModelProviderError("configuration_error", "OLLAMA_CONTEXT_SAFETY_MARGIN_TOKENS must be smaller than OLLAMA_CONTEXT_WINDOW_TOKENS");
  }
  const ollamaMaxInputTokens = boundedInteger(env.OLLAMA_MAX_INPUT_TOKENS, 12_288, "OLLAMA_MAX_INPUT_TOKENS", 1_024, 131_072);

  const modelId = optionalText(env.DEEPSEEK_MODEL) ?? DEFAULT_MODEL_ID;
  if (modelId.length > 128) {
    throw new ModelProviderError("configuration_error", "DEEPSEEK_MODEL must be at most 128 characters");
  }

  const reasoningValue = optionalText(env.MODEL_DEFAULT_THINKING) ?? "disabled";
  if (reasoningValue !== "disabled" && reasoningValue !== "enabled") {
    throw new ModelProviderError("configuration_error", "MODEL_DEFAULT_THINKING must be disabled or enabled");
  }

  let temperature: number | undefined;
  const temperatureValue = optionalText(env.MODEL_DEFAULT_TEMPERATURE);
  if (temperatureValue !== undefined) {
    temperature = Number(temperatureValue);
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
      throw new ModelProviderError("configuration_error", "MODEL_DEFAULT_TEMPERATURE must be between 0 and 2");
    }
  }

  return {
    ...(apiKey === undefined ? {} : { deepseekApiKey: apiKey }),
    deepseekBaseUrl: validateBaseUrl(env.DEEPSEEK_BASE_URL),
    deepseekModelId: modelId,
    ollamaBaseUrl: validateOllamaBaseUrl(env.OLLAMA_BASE_URL),
    ollamaContextWindowTokens,
    ollamaContextSafetyMarginTokens,
    ollamaMaxInputTokens,
    defaultTimeoutMs: boundedInteger(env.MODEL_DEFAULT_TIMEOUT_MS, 30_000, "MODEL_DEFAULT_TIMEOUT_MS", 1, 600_000),
    reasoningTimeoutMs: boundedInteger(env.MODEL_REASONING_TIMEOUT_MS, 120_000, "MODEL_REASONING_TIMEOUT_MS", 10_000, 600_000),
    researchTimeoutMs: boundedInteger(env.MODEL_RESEARCH_TIMEOUT_MS, 180_000, "MODEL_RESEARCH_TIMEOUT_MS", 10_000, 600_000),
    defaultMaxOutputTokens: boundedInteger(env.MODEL_DEFAULT_MAX_OUTPUT_TOKENS, 1024, "MODEL_DEFAULT_MAX_OUTPUT_TOKENS", 1, 32_768),
    defaultReasoning: reasoningValue,
    ...(temperature === undefined ? {} : { defaultTemperature: temperature })
  };
}

export function createConfiguredModelProvider(
  config: ModelRuntimeConfig,
  fetchImpl?: FetchLike,
  providerId: "deepseek" | "openai" | "gemini" | "ollama" = "deepseek",
  modelId: string = config.deepseekModelId,
  apiKey: string | undefined = config.deepseekApiKey
): ModelProvider {
  if (providerId === "deepseek") {
    return new DeepSeekAdapter({ apiKey, baseUrl: config.deepseekBaseUrl, modelId }, fetchImpl);
  }
  if (providerId === "ollama") {
    return new OllamaAdapter({ baseUrl: config.ollamaBaseUrl, modelId }, fetchImpl);
  }
  const baseUrl = providerId === "openai"
    ? "https://api.openai.com/v1"
    : "https://generativelanguage.googleapis.com/v1beta/openai";
  return new OpenAICompatibleAdapter({ apiKey, baseUrl, modelId, providerId }, fetchImpl);
}
