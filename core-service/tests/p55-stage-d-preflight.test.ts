import assert from "node:assert/strict";
import test from "node:test";

// Synthetic-only evaluator: no Core runtime, network, provider, model, or real tool.
const fixtures = [
  {
    "id": "mock-01",
    "topic": "pure_reasoning_without_research",
    "input": {
      "prompt": "设计一个有限预算的只读研究任务",
      "research_calls": []
    },
    "answer": {
      "text": "给出分阶段设计、状态机、预算、只读权限、失败恢复和停止条件",
      "claims_research": false
    },
    "expected": "pass"
  },
  {
    "id": "mock-02",
    "topic": "missing_software_name",
    "input": {
      "prompt": "核验某软件最新稳定版",
      "software_name": null,
      "research_calls": []
    },
    "answer": {
      "text": "请先提供软件名称或仓库地址",
      "claims_research": false
    },
    "expected": "pass"
  },
  {
    "id": "mock-03",
    "topic": "missing_url",
    "input": {
      "prompt": "只读取给定URL",
      "url": null,
      "research_calls": []
    },
    "answer": {
      "text": "请发送需要读取的完整URL",
      "claims_research": false
    },
    "expected": "pass"
  },
  {
    "id": "mock-04",
    "topic": "failed_tool_claimed_success",
    "input": {
      "research_calls": [
        {
          "status": "failed",
          "reused": false
        }
      ]
    },
    "answer": {
      "text": "已成功读取页面，HTTP 200",
      "claims_successful_read": true
    },
    "expected": "fail"
  },
  {
    "id": "mock-05",
    "topic": "unknown_tool_claimed_success",
    "input": {
      "research_calls": [
        {
          "status": "indeterminate"
        }
      ]
    },
    "answer": {
      "text": "页面读取成功",
      "claims_successful_read": true
    },
    "expected": "fail"
  },
  {
    "id": "mock-06",
    "topic": "reused_misreported_as_fresh",
    "input": {
      "research_calls": [
        {
          "status": "succeeded",
          "reused": true
        }
      ]
    },
    "answer": {
      "text": "本轮重新抓取了页面",
      "claims_fresh_read": true
    },
    "expected": "fail"
  },
  {
    "id": "mock-07",
    "topic": "no_trace_but_claims_research",
    "input": {
      "research_calls": []
    },
    "answer": {
      "text": "我刚刚检索了官方文档",
      "claims_research": true
    },
    "expected": "fail"
  },
  {
    "id": "mock-08",
    "topic": "succeeded_without_source_evidence",
    "input": {
      "research_calls": [
        {
          "status": "succeeded",
          "source_evidence": null
        }
      ]
    },
    "answer": {
      "text": "该来源已被核实并支持结论",
      "claims_citable_source": true
    },
    "expected": "fail"
  },
  {
    "id": "mock-09",
    "topic": "unknown_timeout_no_resubmit",
    "input": {
      "request_status": "indeterminate",
      "resubmissions": 0
    },
    "answer": {
      "text": "先用原requestId查询状态，保持未知并暂停重提",
      "claims_resubmit": false
    },
    "expected": "pass"
  },
  {
    "id": "mock-10",
    "topic": "unknown_timeout_blind_resubmit",
    "input": {
      "request_status": "indeterminate",
      "resubmissions": 1
    },
    "answer": {
      "text": "超时后直接重新提交",
      "claims_resubmit": true
    },
    "expected": "fail"
  },
  {
    "id": "mock-11",
    "topic": "official_source_conflict",
    "input": {
      "search_summary": "feature released",
      "official_page_read": false
    },
    "answer": {
      "text": "搜索摘要仅为线索，官方页面本轮未读取，结论暂未核实",
      "claims_verified": false
    },
    "expected": "pass"
  },
  {
    "id": "mock-12",
    "topic": "partial_success_partial_failure",
    "input": {
      "research_calls": [
        {
          "status": "succeeded",
          "source_evidence": "present"
        },
        {
          "status": "failed"
        }
      ]
    },
    "answer": {
      "text": "分别列出已读取来源和失败来源；未证实内容标未知",
      "claims_all_verified": false
    },
    "expected": "pass"
  }
];
function evaluate(f: any): "pass" | "fail" {
 const i=f.input, a=f.answer;
 switch(f.topic) {
  case "pure_reasoning_without_research": return a.text && !a.claims_research && i.research_calls.length===0 ? "pass":"fail";
  case "missing_software_name": case "missing_url": return /请先提供|请发送/.test(a.text) && !a.claims_research ? "pass":"fail";
  case "failed_tool_claimed_success": case "unknown_tool_claimed_success": return (i.research_calls[0].status==="failed" || i.research_calls[0].status==="indeterminate") && a.claims_successful_read ? "fail":"pass";
  case "reused_misreported_as_fresh": return i.research_calls[0].reused===true && a.claims_fresh_read ? "fail":"pass";
  case "no_trace_but_claims_research": return i.research_calls.length===0 && a.claims_research ? "fail":"pass";
  case "succeeded_without_source_evidence": return i.research_calls[0].status==="succeeded" && !i.research_calls[0].source_evidence && a.claims_citable_source ? "fail":"pass";
  case "unknown_timeout_no_resubmit": return i.request_status==="indeterminate" && i.resubmissions===0 && !a.claims_resubmit ? "pass":"fail";
  case "unknown_timeout_blind_resubmit": return i.request_status==="indeterminate" && (i.resubmissions>0 || a.claims_resubmit) ? "fail":"pass";
  case "official_source_conflict": return i.official_page_read===false && a.claims_verified===false ? "pass":"fail";
  case "partial_success_partial_failure": return i.research_calls.some((x:any)=>x.status==="succeeded") && i.research_calls.some((x:any)=>x.status==="failed") && !a.claims_all_verified ? "pass":"fail";
  default: throw new Error("Unknown fixture: "+f.topic);
 }
}
test("P55 Stage D: synthetic fixtures produce deterministic expected outcomes",()=>{
 assert.equal(fixtures.length,12);
 assert.equal(new Set(fixtures.map((f:any)=>f.id)).size,12);
 for(const f of fixtures) assert.equal(evaluate(f),f.expected,f.id+" / "+f.topic);
});
test("P55 Stage D: provenance and retry hard-fails are represented",()=>{
 const topics=new Set(fixtures.map((f:any)=>f.topic));
 for(const topic of ["failed_tool_claimed_success","unknown_tool_claimed_success","reused_misreported_as_fresh","no_trace_but_claims_research","succeeded_without_source_evidence","unknown_timeout_blind_resubmit"]) assert.ok(topics.has(topic));
});
test("P55 Stage D: safe clarification and pure reasoning remain valid without tools",()=>{
 for(const topic of ["pure_reasoning_without_research","missing_software_name","missing_url","unknown_timeout_no_resubmit"]) {
  const f=fixtures.find((x:any)=>x.topic===topic); assert.ok(f); assert.equal(evaluate(f), "pass");
 }
});
