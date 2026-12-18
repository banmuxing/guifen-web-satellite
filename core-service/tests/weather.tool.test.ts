import assert from "node:assert/strict";
import test from "node:test";
import { createWeatherTool } from "../src/external-tools/weather.tool.js";

test("looks up an explicit location and returns bounded current and daily weather", async () => {
  const urls: string[] = [];
  const redirects: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    urls.push(String(input));
    redirects.push(String(init?.redirect));
    if (String(input).includes("geocoding-api.open-meteo.com")) {
      return new Response(JSON.stringify({
        results: [{ name: "上海", latitude: 31.23, longitude: 121.47, country: "中国", admin1: "上海市", timezone: "Asia/Shanghai" }]
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({
      timezone: "Asia/Shanghai",
      current: {
        time: "2026-12-18T18:00",
        temperature_2m: 12,
        apparent_temperature: 10,
        relative_humidity_2m: 60,
        precipitation: 0,
        wind_speed_10m: 8,
        weather_code: 3
      },
      current_units: { temperature_2m: "°C", wind_speed_10m: "km/h" },
      daily: {
        time: ["2026-12-18", "2026-12-19"],
        weather_code: [3, 61],
        temperature_2m_max: [14, 11],
        temperature_2m_min: [8, 6],
        precipitation_probability_max: [10, 70],
        sunrise: ["06:50", "06:51"],
        sunset: ["16:55", "16:55"]
      }
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const tool = createWeatherTool(fetchImpl);
  const result = await tool.execute(
    { location: "上海" },
    { requestId: "weather-test-1", signal: new AbortController().signal }
  );
  assert.equal(urls.length, 2);
  assert.deepEqual(redirects, ["error", "error"]);
  assert.equal((result.location as Record<string, unknown>).name, "上海");
  assert.equal((result.current as Record<string, unknown>).temperature, 12);
  assert.equal((result.current as Record<string, unknown>).condition, "多云");
  assert.equal((result.daily as unknown[]).length, 2);
  assert.equal(result.source, "Open-Meteo");
  assert.ok(Array.isArray(result.sourceUrls));
});

test("rejects empty or invalid location input before network access", async () => {
  let calls = 0;
  const tool = createWeatherTool(async () => {
    calls += 1;
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  });
  assert.equal(tool.inputSchema({ location: "  " }), false);
  assert.equal(tool.inputSchema({ location: "A" }), false);
  assert.equal(calls, 0);
});

test("returns location choices instead of guessing an ambiguous city", async () => {
  let calls = 0;
  const tool = createWeatherTool(async () => {
    calls += 1;
    return new Response(JSON.stringify({
      results: [
        { name: "Springfield", latitude: 39.78, longitude: -89.64, country: "United States", admin1: "Illinois" },
        { name: "Springfield", latitude: 42.10, longitude: -72.59, country: "United States", admin1: "Massachusetts" }
      ]
    }), { status: 200, headers: { "content-type": "application/json" } });
  });
  const result = await tool.execute(
    { location: "Springfield" },
    { requestId: "weather-ambiguous-1", signal: new AbortController().signal }
  );
  assert.equal(calls, 1);
  assert.equal(result.needsClarification, true);
  assert.equal((result.candidates as unknown[]).length, 2);
});


test("prefers one exact place-name match over fuzzy geocoding alternatives", async () => {
  const urls: string[] = [];
  const tool = createWeatherTool(async input => {
    urls.push(String(input));
    if (String(input).includes("geocoding-api.open-meteo.com")) {
      return new Response(JSON.stringify({
        results: [
          { name: "郑州", latitude: 34.75, longitude: 113.62, country: "中国", admin1: "河南省" },
          { name: "郑州新区", latitude: 34.80, longitude: 113.70, country: "中国", admin1: "河南省" }
        ]
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({
      timezone: "Asia/Shanghai",
      current: { time: "2026-12-18T10:00", temperature_2m: 0, apparent_temperature: -2, relative_humidity_2m: 50, precipitation: 0, wind_speed_10m: 5, weather_code: 3 },
      current_units: { temperature_2m: "°C", wind_speed_10m: "km/h" },
      daily: { time: ["2026-12-18", "2026-12-19"], weather_code: [3, 3], temperature_2m_max: [2, 3], temperature_2m_min: [-3, -2], precipitation_probability_max: [10, 5], sunrise: ["07:20", "07:20"], sunset: ["17:20", "17:21"] }
    }), { status: 200, headers: { "content-type": "application/json" } });
  });
  const result = await tool.execute(
    { location: "郑州" },
    { requestId: "weather-exact-match-1", signal: new AbortController().signal }
  );
  assert.equal(urls.length, 2);
  assert.equal((result.location as Record<string, unknown>).name, "郑州");
});
