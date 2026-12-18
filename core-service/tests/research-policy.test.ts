import assert from "node:assert/strict";
import test from "node:test";
import { buildResearchQualityNotice, buildResearchTaskContext } from "../src/model/research-policy.js";

test("adds an official release-index requirement for recent OpenAI product release questions", () => {
  const prompt = buildResearchTaskContext("请搜索 OpenAI 最近发布的三条产品消息");
  assert.ok(prompt);
  assert.match(prompt, /openai\\.com\\/news\\/product-releases/);
  assert.match(prompt, /实际产品发布日期/);
});

test("warns deterministically when the official OpenAI release index is absent", () => {
  const warning = buildResearchQualityNotice(
    "OpenAI 最近发布的三条产品消息",
    [{ url: "https://openai.com/index/introducing-gpt-model/", title: "Model announcement" }],
    [{ url: "https://news.example.com/openai", title: "Media", sourceType: "search", snippet: "News", siteName: "Example", publishedAt: null }]
  );
  assert.match(warning, /官方时间线检查：未通过/);
  assert.match(warning, /排序尚未得到官方时间线确认/);
});

test("accepts only the exact configured official release index path", () => {
  const warning = buildResearchQualityNotice(
    "OpenAI latest product releases",
    [],
    [{ url: "https://openai.com/news/product-releases/", title: "Product releases", sourceType: "search", snippet: null, siteName: "OpenAI", publishedAt: null }]
  );
  assert.equal(warning, "");
});

test("does not add research policy to ordinary non-recency questions", () => {
  assert.equal(buildResearchTaskContext("解释一下什么是大语言模型"), null);
  assert.equal(buildResearchQualityNotice("解释一下什么是大语言模型"), "");
});
