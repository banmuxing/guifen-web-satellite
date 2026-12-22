import assert from "node:assert/strict";
import test from "node:test";
import { buildEngineeringQualityNotice, buildEngineeringTaskContext } from "../src/model/engineering-quality.js";

const fence = String.fromCharCode(96).repeat(3);

test("does not add engineering policy to an ordinary Docker explanation", () => {
  assert.equal(buildEngineeringTaskContext("解释一下 Docker Compose 是什么"), null);
  assert.equal(buildEngineeringQualityNotice("解释一下 Docker Compose 是什么", "Compose is a tool."), "");
});

test("adds engineering constraints when asked to create a Compose deployment", () => {
  const prompt = buildEngineeringTaskContext("请帮我生成一份 Docker Compose 生产部署配置");
  assert.ok(prompt);
  assert.match(prompt, /现代 Docker Compose 插件语法/);
  assert.match(prompt, /service_healthy/);
  assert.match(prompt, /docker compose config -q/);
  assert.match(prompt, /不得声称配置已经通过/);
});

test("keeps generic engineering tasks separate from Compose-specific rules", () => {
  const prompt = buildEngineeringTaskContext("请帮我检查 Unraid 上的 Caddy 反向代理配置");
  assert.ok(prompt);
  assert.match(prompt, /最小权限/);
  assert.doesNotMatch(prompt, /Docker Compose 专项约束/);
});

test("automatically warns about common Compose deployment hazards", () => {
  const answer = [
    fence + "yaml",
    'version: "3.8"',
    "services:",
    "  web:",
    "    image: example/web:latest",
    "    privileged: true",
    "    network_mode: host",
    "    ports:",
    '      - "8080:80"',
    "    depends_on:",
    "      - db",
    "    volumes:",
    "      - /var/run/docker.sock:/var/run/docker.sock",
    "  db:",
    "    image: postgres",
    fence
  ].join("\n");
  const notice = buildEngineeringQualityNotice("请生成 Docker Compose 部署配置", answer);
  assert.match(notice, /部署前有几项需要确认/);
  assert.match(notice, /version 字段/);
  assert.match(notice, /latest/);
  assert.match(notice, /privileged/);
  assert.match(notice, /host 网络/);
  assert.match(notice, /Docker Socket/);
  assert.match(notice, /所有宿主机接口/);
  assert.match(notice, /只保证启动顺序/);
  assert.match(notice, /docker compose config -q/);\n  assert.doesNotMatch(notice, /Core 工程预检|静态风险扫描/);
  assert.match(notice, /没有连接目标 Docker Engine/);
});

test("does not claim that an unrecognized YAML block is a Compose file", () => {
  const answer = [fence + "yaml", "name: demo", "value: 1", fence].join("\n");
  assert.equal(buildEngineeringQualityNotice("请生成 Docker Compose 配置", answer), "");
});

test("does not claim full validation when the Compose block has no known warning pattern", () => {
  const answer = [fence + "yaml", "services:", "  app:", "    image: example/app:1.2.3", fence].join("\n");
  const notice = buildEngineeringQualityNotice("请生成 Docker Compose 配置", answer);
  assert.match(notice, /docker compose config -q/);
  assert.doesNotMatch(notice, /Core 工程预检|静态风险扫描/);
});
