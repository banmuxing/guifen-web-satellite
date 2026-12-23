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

  it("surfaces Memory correction, confirmation, and retraction failures instead of leaving rejected actions unhandled", () => {
    const match = CORE_ADMIN_HTML.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(match);
    const script = match[1]!;
    for (const phrase of ["CORRECT MEMORY ", "CONFIRM MEMORY ", "RETRACT MEMORY "]) {
      assert.ok(script.includes(phrase), "missing explicit confirmation: " + phrase);
    }
    const guardedActions = script.match(/catch\(err\)\{alert\(err&&err\.message\?err\.message:String\(err\)\)\}/g) ?? [];
    assert.equal(guardedActions.length, 3);
    assert.ok(script.includes("memoryDeletionAudit"));
    assert.ok(script.includes("该记忆已删除；仅保留删除审计，不恢复正文。"));
  });

});

it("exposes task-aware model routing controls and decision audit in the Core admin UI", () => {
  assert.match(CORE_ADMIN_HTML, /任务型模型路由/);
  assert.match(CORE_ADMIN_HTML, /toggleModelRouting/);
  assert.match(CORE_ADMIN_HTML, /ENABLE AUTOMATIC MODEL ROUTING/);
  assert.match(CORE_ADMIN_HTML, /modelRoutingDecisions/);
  assert.match(CORE_ADMIN_HTML, /modelRoutingDecisions[^]*colspan="6"/);
});
