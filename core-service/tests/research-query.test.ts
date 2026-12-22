import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractExplicitSearchQuery, isSafeSearchQuery } from "../src/research/research-query.js";

describe("explicit web search query extraction", () => {
  it("rejects private context in model-generated search tool arguments", () => {
    assert.equal(isSafeSearchQuery("my account balance"), false);
    assert.equal(isSafeSearchQuery("my phone number"), false);
    assert.equal(isSafeSearchQuery("OpenAI GPT-6.3 product release"), true);
  });
  it("extracts only the research subject from an explicit search request", () => {
    assert.equal(
      extractExplicitSearchQuery("请联网搜索 OpenAI 最近发布的产品或模型消息，总结最重要的三条，并给出来源链接。"),
      "OpenAI 最近发布的产品或模型消息"
    );
    assert.equal(extractExplicitSearchQuery("帮我查找 TypeScript 5.9 release notes"), "TypeScript 5.9 release notes");
  });

  it("recognizes explicit research and investigation requests", () => {
    assert.equal(
      extractExplicitSearchQuery("请联网研究 SearXNG 项目的最新正式 Release。"),
      "SearXNG 项目的最新正式 Release"
    );
    assert.equal(
      extractExplicitSearchQuery("请帮我调查 TypeScript 5.9 release notes"),
      "TypeScript 5.9 release notes"
    );
    assert.equal(
      extractExplicitSearchQuery("Please research SearXNG releases"),
      "SearXNG releases"
    );
  });

  it("deterministically extracts natural first-person research requests", () => {
    assert.equal(
      extractExplicitSearchQuery("我想研究一下如何使用 Docker Compose 部署一个支持自动备份的 PostgreSQL 服务。请参考 PostgreSQL 官方文档和 Docker 官方镜像文档，给出可实际部署的 Compose 配置。"),
      "如何使用 Docker Compose 部署一个支持自动备份的 PostgreSQL 服务"
    );
    assert.equal(
      extractExplicitSearchQuery("我想了解一下 PostgreSQL 自动备份的官方最佳实践。"),
      "PostgreSQL 自动备份的官方最佳实践"
    );
  });

  it("does not send messages containing personal or sensitive context to search", () => {
    assert.equal(extractExplicitSearchQuery("请联网搜索我的账号余额"), null);
    assert.equal(extractExplicitSearchQuery("请联网搜索我在郑州附近的诊所"), null);
    assert.equal(extractExplicitSearchQuery("搜索这个邮箱 test@example.com 的资料"), null);
    assert.equal(extractExplicitSearchQuery("搜索 +1 555 123 4567"), null);
    assert.equal(extractExplicitSearchQuery("我想研究我家附近的诊所"), null);
  });

  it("does not treat ordinary conversation as an explicit search request", () => {
    assert.equal(extractExplicitSearchQuery("OpenAI 最近发布了什么？"), null);
    assert.equal(extractExplicitSearchQuery("你好呀"), null);
  });
});
