import type { ExternalToolDefinition } from "./external-tool.types.js";

type FetchLike = typeof fetch;

interface GeocodingPlace {
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
  admin1?: string;
  timezone?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLocationInput(value: unknown): value is { location: string } {
  return isRecord(value) && Object.keys(value).length === 1 &&
    typeof value.location === "string" &&
    value.location.trim().length >= 2 && value.location.trim().length <= 100;
}

async function readJsonBounded(response: Response, maxBytes: number): Promise<unknown> {
  if (!response.ok) throw new Error("WEATHER_PROVIDER_UNAVAILABLE");
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json")) throw new Error("WEATHER_RESPONSE_TYPE_INVALID");
  const declaredLength = response.headers.get("content-length");
  if (declaredLength !== null && Number(declaredLength) > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("WEATHER_RESPONSE_TOO_LARGE");
  }
  if (!response.body) throw new Error("WEATHER_RESPONSE_EMPTY");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error("WEATHER_RESPONSE_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("WEATHER_RESPONSE_INVALID_JSON");
  }
}

function weatherLabel(code: number): string {
  if (code === 0) return "晴朗";
  if (code <= 3) return "多云";
  if (code === 45 || code === 48) return "有雾";
  if (code <= 57) return "毛毛雨或冻毛毛雨";
  if (code <= 67) return "雨";
  if (code <= 77) return "降雪";
  if (code <= 82) return "阵雨";
  if (code <= 86) return "阵雪";
  if (code <= 99) return "雷暴";
  return "天气状况未知";
}

export function createWeatherTool(fetchImpl: FetchLike = fetch): ExternalToolDefinition<
  { location: string },
  Record<string, unknown>
> {
  return {
    id: "weather_lookup",
    description: "查询用户明确指定城市或地点的实时天气和未来两天预报。没有明确地点时先询问，不得猜测用户位置。",
    permission: "public_read",
    trust: "untrusted_public_data",
    parameters: {
      type: "object",
      properties: {
        location: { type: "string", minLength: 2, maxLength: 100, description: "城市或地点名称，例如上海或 Los Angeles" }
      },
      required: ["location"],
      additionalProperties: false
    },
    inputSchema: isLocationInput,
    timeoutMs: 8_000,
    maxOutputCharacters: 8_000,
    execute: async (input, context) => {
      const location = input.location.trim();
      const geocodingUrl = new URL("https://geocoding-api.open-meteo.com/v1/search");
      geocodingUrl.search = new URLSearchParams({
        name: location,
        count: "5",
        language: "zh",
        format: "json"
      }).toString();
      const geocoding = await readJsonBounded(
        await fetchImpl(geocodingUrl, { method: "GET", redirect: "error", signal: context.signal, headers: { accept: "application/json" } }),
        128 * 1024
      );
      if (!isRecord(geocoding) || !Array.isArray(geocoding.results) || geocoding.results.length === 0) {
        throw new Error("WEATHER_LOCATION_NOT_FOUND");
      }
      const places = geocoding.results.filter((item): item is GeocodingPlace =>
        isRecord(item) && typeof item.name === "string" &&
        typeof item.latitude === "number" && Number.isFinite(item.latitude) &&
        typeof item.longitude === "number" && Number.isFinite(item.longitude)
      );
      const uniquePlaces = places.filter((place, index, all) =>
        all.findIndex(candidate => candidate.latitude === place.latitude &&
          candidate.longitude === place.longitude) === index
      );
      if (uniquePlaces.length === 0) throw new Error("WEATHER_LOCATION_NOT_FOUND");
      if (uniquePlaces.length > 1) {
        return {
          needsClarification: true,
          requestedLocation: location,
          candidates: uniquePlaces.slice(0, 5).map(place => ({
            name: place.name,
            ...(place.admin1 ? { region: place.admin1 } : {}),
            ...(place.country ? { country: place.country } : {})
          })),
          source: "Open-Meteo",
          sourceUrl: geocodingUrl.toString()
        };
      }
      const place = uniquePlaces[0]!;

      const forecastUrl = new URL("https://api.open-meteo.com/v1/forecast");
      forecastUrl.search = new URLSearchParams({
        latitude: String(place.latitude),
        longitude: String(place.longitude),
        current: "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m",
        daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset",
        forecast_days: "2",
        timezone: "auto"
      }).toString();
      const forecast = await readJsonBounded(
        await fetchImpl(forecastUrl, { method: "GET", redirect: "error", signal: context.signal, headers: { accept: "application/json" } }),
        128 * 1024
      );
      if (!isRecord(forecast) || !isRecord(forecast.current) || !isRecord(forecast.daily)) {
        throw new Error("WEATHER_RESPONSE_INVALID_SHAPE");
      }
      const currentCode = forecast.current.weather_code;
      const dailyCodes = Array.isArray(forecast.daily.weather_code) ? forecast.daily.weather_code : [];
      return {
        location: {
          name: place.name,
          ...(place.admin1 ? { region: place.admin1 } : {}),
          ...(place.country ? { country: place.country } : {}),
          timezone: typeof forecast.timezone === "string" ? forecast.timezone : (place.timezone ?? null)
        },
        units: {
          temperature: isRecord(forecast.current_units) ? forecast.current_units.temperature_2m ?? "°C" : "°C",
          windSpeed: isRecord(forecast.current_units) ? forecast.current_units.wind_speed_10m ?? "km/h" : "km/h"
        },
        current: {
          temperature: forecast.current.temperature_2m ?? null,
          feelsLike: forecast.current.apparent_temperature ?? null,
          humidity: forecast.current.relative_humidity_2m ?? null,
          precipitation: forecast.current.precipitation ?? null,
          windSpeed: forecast.current.wind_speed_10m ?? null,
          weatherCode: typeof currentCode === "number" ? currentCode : null,
          condition: typeof currentCode === "number" ? weatherLabel(currentCode) : "天气状况未知",
          observedAt: forecast.current.time ?? null
        },
        daily: dailyCodes.slice(0, 2).map((code, index) => ({
          date: Array.isArray(forecast.daily.time) ? forecast.daily.time[index] ?? null : null,
          condition: typeof code === "number" ? weatherLabel(code) : "天气状况未知",
          weatherCode: code,
          temperatureMax: Array.isArray(forecast.daily.temperature_2m_max) ? forecast.daily.temperature_2m_max[index] ?? null : null,
          temperatureMin: Array.isArray(forecast.daily.temperature_2m_min) ? forecast.daily.temperature_2m_min[index] ?? null : null,
          precipitationProbabilityMax: Array.isArray(forecast.daily.precipitation_probability_max) ? forecast.daily.precipitation_probability_max[index] ?? null : null,
          sunrise: Array.isArray(forecast.daily.sunrise) ? forecast.daily.sunrise[index] ?? null : null,
          sunset: Array.isArray(forecast.daily.sunset) ? forecast.daily.sunset[index] ?? null : null
        })),
        source: "Open-Meteo",
        sourceUrls: [geocodingUrl.toString(), forecastUrl.toString()],
        retrievedAt: new Date().toISOString()
      };
    }
  };
}
