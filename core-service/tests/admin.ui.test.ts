import assert from "node:assert/strict";
import { Script } from "node:vm";
import { describe, it } from "node:test";
import { CORE_ADMIN_HTML } from "../src/admin/admin-ui.js";

describe("Core growth management UI", () => {
  it("contains all five management areas and parses its browser script", () => {
    for (const label of [
      "Identity 人格版本", "Memory 记忆列表", "成长数据中心",
      "统一成长时间线", "登记桂芬儿自身经历与偏好"
    ]) assert.ok(CORE_ADMIN_HTML.includes(label), "missing UI section: " + label);

    const match = CORE_ADMIN_HTML.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(match, "admin page script is present");
    assert.doesNotThrow(() => new Script(match[1]!));
  });

  it("keeps explicit V3 activation and deletion confirmation controls in the page", () => {
    assert.ok(CORE_ADMIN_HTML.includes("明确激活此版本"));
    assert.ok(CORE_ADMIN_HTML.includes("DELETE MEMORY "));
    assert.ok(CORE_ADMIN_HTML.includes("memoryDeleteScope"));
    assert.ok(CORE_ADMIN_HTML.includes("不计算人格分"));
  });
});
