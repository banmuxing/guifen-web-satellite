export const QWEN_TTS_SPEECH_ENDPOINT = "/core/voice/qwen-tts/v1/audio/speech";
export const QWEN_TTS_VOICES_ENDPOINT = "/core/voice/qwen-tts/v1/audio/voices";

export interface TtsVoiceOption {
  readonly id: string;
  readonly label: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() && value.trim().length <= 128) {
      return value.trim();
    }
  }
  return undefined;
}

/** Accept the common string-array and object-array shapes used by OpenAI-like voice catalogs. */
export function normalizeTtsVoiceOptions(payload: unknown): TtsVoiceOption[] {
  let entries: unknown[] = [];
  if (Array.isArray(payload)) {
    entries = payload;
  } else if (isRecord(payload)) {
    if (Array.isArray(payload.voices)) entries = payload.voices;
    else if (Array.isArray(payload.data)) entries = payload.data;
    else if (isRecord(payload.data) && Array.isArray(payload.data.voices)) entries = payload.data.voices;
  }

  const options: TtsVoiceOption[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const id = typeof entry === "string"
      ? (entry.trim().length <= 128 ? entry.trim() : "")
      : isRecord(entry)
        ? firstString(entry, ["id", "voice", "speaker", "speaker_id", "speakerId", "name"]) ?? ""
        : "";
    if (!id) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const label = isRecord(entry)
      ? firstString(entry, ["label", "display_name", "displayName", "name"]) ?? id
      : id;
    options.push({ id, label });
    if (options.length >= 64) break;
  }
  return options;
}

/** Fetches the Qwen catalog through Satellite's same-origin, Core-authenticated proxy. */
export async function fetchQwenVoiceCatalog(fetcher: typeof fetch = fetch): Promise<TtsVoiceOption[]> {
  const response = await fetcher(QWEN_TTS_VOICES_ENDPOINT, {
    method: "GET",
    headers: { Accept: "application/json" },
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`音色列表读取失败（HTTP ${response.status}）`);
  const options = normalizeTtsVoiceOptions(await response.json());
  if (options.length === 0) throw new Error("音色服务没有返回可用的音色列表");
  return options;
}
