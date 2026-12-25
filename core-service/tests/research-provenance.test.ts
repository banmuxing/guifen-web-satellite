import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPageProvenanceAuditAnswer, isPageProvenanceAuditRequest } from "../src/cognition/research-provenance.js";

const request = "请只读取 https://docs.example.test/release-notes/ 的网页正文，不要搜索。请明确报告：最初请求地址、是否发生 HTTP 重定向、每一跳的状态码和目标地址、最终实际响应地址、正文和 sourceEvidence 实际属于哪个 URL。";

describe("deterministic page provenance answers", () => {
  it("recognizes explicit provenance audit requests", () => {
    assert.equal(isPageProvenanceAuditRequest(request), true);
    assert.equal(isPageProvenanceAuditRequest("帮我研究一下 Compose 最近的变化"), false);
  });

  it("reports requested URL, every redirect, final URL and evidence ownership from the execution record", () => {
    const answer = buildPageProvenanceAuditAnswer(request, [{
      toolId: "read_public_page",
      requestedUrl: "https://docs.example.test/release-notes/",
      result: {
        ok: true,
        data: {
          requestedUrl: "https://docs.example.test/release-notes/",
          redirects: [{
            statusCode: 301,
            from: "https://docs.example.test/release-notes/",
            to: "https://github.com/example/project/releases"
          }],
          url: "https://github.com/example/project/releases",
          statusCode: 200,
          contentCharacters: 120,
          contentUtf8Bytes: 124,
          contentSha256: "a".repeat(64),
          contentTruncated: false,
          excerptTruncated: false,
          text: "release body",
          sourceEvidence: [{ url: "https://github.com/example/project/releases" }]
        }
      }
    }]);
    assert.ok(answer);
    assert.match(answer, /HTTP 301/);
    assert.match(answer, /https:\/\/github\.com\/example\/project\/releases/);
    assert.match(answer, /HTTP 200/);
    assert.match(answer, /正文最终响应地址与 sourceEvidence URL：一致/);
    assert.match(answer, /正文字符数：120/);
    assert.match(answer, /UTF-8 字节数：124/);
    assert.match(answer, /正文 SHA256：a{64}/);
    assert.match(answer, /正文是否截断：否/);
    assert.match(answer, /摘录是否截断：否/);
  });

  it("does not infer no redirect when the redirect trace is missing", () => {
    const answer = buildPageProvenanceAuditAnswer(request, [{
      toolId: "read_public_page",
      requestedUrl: "https://docs.example.test/release-notes/",
      result: { ok: true, data: { url: "https://github.com/example/project/releases", statusCode: 200, text: "body", contentCharacters: 4 } }
    }]);
    assert.ok(answer);
    assert.match(answer, /无法核实/);
    assert.doesNotMatch(answer, /明确返回 redirects=\[\]/);
  });

 
  it("reports unavailable integrity metrics as unknown instead of omitting or inferring them", () => {
    const answer = buildPageProvenanceAuditAnswer(request, [{
      toolId: "read_public_page",
      requestedUrl: "https://docs.example.test/release-notes/",
      result: {
        ok: true,
        data: {
          url: "https://github.com/example/project/releases",
          statusCode: 200,
          text: "body",
          contentCharacters: 4,
          sourceEvidence: [{ url: "https://github.com/example/project/releases" }]
        }
      }
    }]);
    assert.ok(answer);
    assert.match(answer, /UTF-8 字节数：未知/);
    assert.match(answer, /正文 SHA256：未知/);
    assert.match(answer, /正文是否截断：未知/);
    assert.match(answer, /摘录是否截断：未知/);
  });

  it("reports failed reads without inventing final URLs or body evidence", () => {
    const answer = buildPageProvenanceAuditAnswer(request, [{
      toolId: "read_public_page",
      requestedUrl: "https://docs.example.test/release-notes/",
      result: { ok: false, error: "PUBLIC_WEB_UPSTREAM_HTTP_ERROR_415" }
    }]);
    assert.ok(answer);
    assert.match(answer, /读取失败/);
    assert.match(answer, /没有可确认的成功正文或 sourceEvidence/);
  });
});

it("labels redacted query values and retains safe redirect-target parameters", () => {
  const answer = buildPageProvenanceAuditAnswer(request, [{
    toolId: "read_public_page",
    requestedUrl: "https://httpbin.org/redirect-to?url=https%3A%2F%2Fexample.com%2F&access_token=REDACTED",
    result: {
      ok: false,
      error: "PUBLIC_WEB_CONTENT_TYPE_NOT_ALLOWED",
      data: {
        requestedUrl: "https://httpbin.org/redirect-to?url=https%3A%2F%2Fexample.com%2F&access_token=REDACTED",
        redirects: [{
          statusCode: 302,
          from: "https://httpbin.org/redirect-to?url=https%3A%2F%2Fexample.com%2F&access_token=REDACTED",
          to: "https://example.com/"
        }],
        publicPage: { url: "https://example.com/", statusCode: 200, contentType: "text/html", responseBytes: 100 }
      }
    }
  }]);
  assert.ok(answer);
  assert.match(answer, /url=https%3A%2F%2Fexample.com%2F/);
  assert.match(answer, /access_token=REDACTED/);
  assert.match(answer, /敏感查询参数值已脱敏，非原始完整 URL/);
});

it("reports HTML quality rejection separately from HTTP success", () => {
  const answer = buildPageProvenanceAuditAnswer(request, [{
    toolId: "read_public_page",
    requestedUrl: "https://httpbin.org/redirect-to",
    result: {
      ok: false,
      error: "PUBLIC_WEB_CONTENT_QUALITY_INSUFFICIENT",
      data: {
        requestedUrl: "https://httpbin.org/redirect-to",
        redirects: [{ statusCode: 302, from: "https://httpbin.org/redirect-to", to: "https://example.com/" }],
        publicPage: {
          url: "https://example.com/", statusCode: 200, contentType: "text/html",
          rawContentType: "text/html; charset=utf-8", responseBytes: 1256,
          qualityStatus: "rejected", extractedCharacters: 95
        }
      }
    }
  }]);
  assert.ok(answer);
  assert.match(answer, /HTTP 200/);
  assert.match(answer, /读取失败（PUBLIC_WEB_CONTENT_QUALITY_INSUFFICIENT）/);
  assert.match(answer, /正文质量检查状态：rejected/);
  assert.match(answer, /正文提取字符数（质量检查前）：95/);
  assert.match(answer, /没有可确认的成功正文或 sourceEvidence/);
});

it("reports the observed redirect and final HTTP response for a failed read without claiming body evidence", () => {
    const answer = buildPageProvenanceAuditAnswer(request, [{
      toolId: "read_public_page",
      requestedUrl: "https://docs.example.test/release-notes/",
      result: {
        ok: false,
        error: "PUBLIC_WEB_CONTENT_TYPE_NOT_ALLOWED",
        data: {
          requestedUrl: "https://docs.example.test/release-notes/",
          redirects: [{
            statusCode: 302,
            from: "https://docs.example.test/release-notes/",
            to: "https://httpbin.org/get"
          }],
          publicPage: {
            url: "https://httpbin.org/get",
            statusCode: 200,
            contentType: "application/json",
            rawContentType: "application/json; charset=utf-8",
            responseBytes: 11
          }
        }
      }
    }]);
    assert.ok(answer);
    assert.match(answer, /第 1 跳：HTTP 302/);
    assert.match(answer, /最终实际响应地址：\*\* https:\/\/httpbin\.org\/get（HTTP 200）/);
    assert.match(answer, /最终响应 Content-Type：application\/json; charset=utf-8/);
    assert.match(answer, /读取失败/);
    assert.match(answer, /没有可确认的成功正文或 sourceEvidence/);
  });


it("prefers the original request URL while redacting credentials and retaining safe query parameters", () => {
  const originalUrl = "https://httpbin.org/redirect-to?url=https%3A%2F%2Fexample.com%2F&access_token=top-secret";
  const answer = buildPageProvenanceAuditAnswer(request, [{
    toolId: "read_public_page",
    requestedUrl: originalUrl,
    result: {
      ok: false,
      error: "PUBLIC_WEB_CONTENT_TYPE_NOT_ALLOWED",
      data: {
        requestedUrl: "https://httpbin.org/redirect-to?url=https%3A%2F%2Fexample.com%2F&access_token=REDACTED",
        redirects: [],
        publicPage: { url: "https://httpbin.org/get", statusCode: 200, contentType: "application/json", responseBytes: 11 }
      }
    }
  }]);
  assert.ok(answer);
  assert.match(answer, /url=https%3A%2F%2Fexample.com%2F/);
  assert.match(answer, /access_token=REDACTED/);
  assert.match(answer, /敏感查询参数值已脱敏，非原始完整 URL/);
  assert.doesNotMatch(answer, /top-secret/);
});

it("recognizes natural-language URL-only redirect provenance requests", () => {
  const naturalPrompt = "只读取用户给定 URL，不进行搜索；报告原始 URL、重定向链和最终状态。";
  assert.equal(isPageProvenanceAuditRequest(naturalPrompt), true);
  const answer = buildPageProvenanceAuditAnswer(naturalPrompt, [{
    toolId: "read_public_page",
    requestedUrl: "https://httpbin.org/redirect-to?url=https%3A%2F%2Fexample.com%2F",
    result: {
      ok: false,
      error: "PUBLIC_WEB_CONTENT_QUALITY_INSUFFICIENT",
      data: {
        redirects: [{
          statusCode: 302,
          from: "https://httpbin.org/redirect-to?url=https%3A%2F%2Fexample.com%2F",
          to: "https://example.com/"
        }],
        publicPage: {
          url: "https://example.com/",
          statusCode: 200,
          contentType: "text/html",
          responseBytes: 577,
          qualityStatus: "rejected",
          extractedCharacters: 156
        }
      }
    }
  }]);
  assert.ok(answer);
  assert.match(answer, /最初请求地址：\*\* https:\/\/httpbin\.org\/redirect-to\?url=https%3A%2F%2Fexample\.com%2F/);
  assert.match(answer, /第 1 跳：HTTP 302/);
  assert.match(answer, /最终实际响应地址：\*\* https:\/\/example\.com\/（HTTP 200）/);
  assert.match(answer, /读取失败（PUBLIC_WEB_CONTENT_QUALITY_INSUFFICIENT）/);
});
