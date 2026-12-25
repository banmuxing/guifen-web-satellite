import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("voice inference proxies require the Core HttpOnly device cookie", async () => {
  const nginx = await readFile(new URL("../nginx.conf", import.meta.url), "utf8");
  assert.match(nginx, /location = \/_internal\/voice-auth\s*\{\s*internal;/);
  assert.match(nginx, /proxy_pass http:\/\/\$\{CORE_UPSTREAM\}\/core\/v1\/me;/);
  assert.match(nginx, /proxy_set_header Cookie \$http_cookie;/);
  assert.equal((nginx.match(/proxy_set_header Cookie "";/g) ?? []).length, 5);
  for (const route of ["sensevoice", "qwen-tts", "asr", "edge-tts"]) {
    const location = new RegExp("location \\^~ /core/voice/" + route + "/ \\{\\s*auth_request /_internal/voice-auth;");
    assert.match(nginx, location);
  }
  assert.match(nginx, /client_max_body_size 10m;/);
  assert.match(nginx, /limit_req zone=voice_rate burst=2 nodelay;/);
  assert.match(nginx, /limit_conn voice_conn 1;/);
  assert.doesNotMatch(nginx, /location \/sensevoice\//);
  assert.doesNotMatch(nginx, /location \/asr\//);
  assert.doesNotMatch(nginx, /location \/edge-tts\//);
});

test("Qwen voice catalog is a GET-only Core-authenticated proxy and strips cookies upstream", async () => {
  const nginx = await readFile(new URL("../nginx.conf", import.meta.url), "utf8");
  assert.match(nginx, /location = \/core\/voice\/qwen-tts\/v1\/audio\/voices\s*\{[\s\S]*?auth_request \/_internal\/voice-auth;[\s\S]*?limit_except GET \{ deny all; \}[\s\S]*?proxy_pass http:\/\/192\.168\.0\.232:9002\/v1\/audio\/voices;[\s\S]*?proxy_set_header Cookie "";/);
});

test("Qwen TTS proxy strips the same-origin prefix and targets the Windows service", async () => {
  const nginx = await readFile(new URL("../nginx.conf", import.meta.url), "utf8");
  assert.match(nginx, /location \^~ \/core\/voice\/qwen-tts\/ \{[\s\S]*?proxy_pass http:\/\/192\.168\.0\.232:9002\//);
  assert.match(nginx, /proxy_read_timeout 180s;/);
});
