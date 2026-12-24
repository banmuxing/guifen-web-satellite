import assert from "node:assert/strict";
import test from "node:test";
import { buildEngineeringQualityNotice, buildEngineeringTaskContext, buildTechnicalPrecisionTaskContext } from "../src/model/engineering-quality.js";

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
  assert.match(notice, /docker compose config -q/);
  assert.doesNotMatch(notice, /Core 工程预检|静态风险扫描/);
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

test("adds technical precision boundaries for transport, protocol, storage and evidence topics", () => {
  const transport = buildTechnicalPrecisionTaskContext("比较 TCP 与 UDP，说明各自适合的场景和代价。");
  assert.match(transport ?? "", /UDP 协议本身不提供拥塞控制/);
  assert.match(transport ?? "", /不等于远端业务操作已经完成/);
  const backup = buildTechnicalPrecisionTaskContext("解释 SQLite WAL 模式和数据库备份注意事项。");
  assert.match(backup ?? "", /Online Backup API/);
  assert.match(backup ?? "", /一致性快照/);
  const semantics = buildTechnicalPrecisionTaskContext("解释 API 幂等性和 POST 重试。");
  assert.match(semantics ?? "", /具体 API 可以通过幂等键/);
  const oauth = buildTechnicalPrecisionTaskContext("解释 OAuth access token 与 refresh token 的不同职责。");
  assert.match(oauth ?? "", /scope、resource/);
});
test("does not add unrelated technical precision rules", () => {
  assert.equal(buildTechnicalPrecisionTaskContext("写一首关于海边的诗。"), null);
});

test("covers precision boundaries for queue, OAuth, licensing, causality and tool validation", () => {
  const queue = buildTechnicalPrecisionTaskContext("解释消息队列中的 at-least-once 与 exactly-once 语义。");
  assert.match(queue ?? "", /系统边界/);
  assert.match(queue ?? "", /事务范围/);
  const oauth = buildTechnicalPrecisionTaskContext("解释 OAuth access token 与 refresh token 的不同职责。");
  assert.match(oauth ?? "", /授权服务器策略/);
  const license = buildTechnicalPrecisionTaskContext("解释 MIT、Apache-2.0、GPL-3.0 的主要差别。");
  assert.match(license ?? "", /组合\/链接/);
  const causality = buildTechnicalPrecisionTaskContext("给出一个区分相关性、因果性和巧合的分析框架。");
  assert.match(causality ?? "", /先验概率/);
  const schema = buildTechnicalPrecisionTaskContext("工具参数 Schema 校验失败时，如何重试或停止？");
  assert.match(schema ?? "", /执行器调用前/);
});
test("covers operational limits, retrieval behavior and memory provenance", () => {
  const health = buildTechnicalPrecisionTaskContext("说明 Docker Compose healthcheck 能证明什么、不能证明什么。");
  assert.match(health ?? "", /不自动证明反向代理/);
  const retrieval = buildTechnicalPrecisionTaskContext("说明向量检索与全文检索及 BM25 的差异。");
  assert.match(retrieval ?? "", /分词、词干、同义词/);
  const memory = buildTechnicalPrecisionTaskContext("如何形成可修正的用户偏好候选，并排序记忆检索命中？");
  assert.match(memory ?? "", /不要把模型自己的回答风格/);
  const repository = buildTechnicalPrecisionTaskContext("用户要求一次完成代码、测试、文档和 PR，如何报告仓库工具能力？");
  assert.match(repository ?? "", /本轮实际可用工具/);
});
