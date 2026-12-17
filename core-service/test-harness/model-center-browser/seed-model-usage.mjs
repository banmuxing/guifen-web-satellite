import { openDatabase } from "/app/dist/src/database.js";
import { DialogueService } from "/app/dist/src/dialogue/dialogue.service.js";
import { DeviceService } from "/app/dist/src/device/device.service.js";

if (process.env.CORE_MODEL_CENTER_BROWSER_TEST !== "1" ||
    process.env.CORE_ALLOWED_ORIGIN !== "http://192.168.0.2:18788" ||
    process.env.CORE_DATABASE_PATH !== "/app/data/core.sqlite") {
  throw new Error("REFUSING_TO_SEED_OUTSIDE_ISOLATED_MODEL_CENTER_TEST_STACK");
}
const db = openDatabase("/app/data/core.sqlite");
try {
  const count = db.prepare("SELECT COUNT(*) AS count FROM model_invocations").get().count;
  if (count !== 0) throw new Error("MODEL_USAGE_ALREADY_SEEDED; refusing duplicate fixture insertion");
  const actor = { actorType: "user", actorId: "model-center-browser-test" };
  const devices = new DeviceService(db);
  const dialogue = new DialogueService(db);
  const principalId = devices.provisionPrincipal(actor);
  const rows = [
    { suffix:"a", status:"completed", provider:"deepseek", model:"deepseek-chat", at:"2026-12-15T10:00:00.000Z", input:1200, output:320, total:1520, hit:700, miss:500, reasoning:80, duration:1400 },
    { suffix:"b", status:"completed", provider:"deepseek", model:"deepseek-reasoner", at:"2026-12-16T11:30:00.000Z", input:2100, output:650, total:2750, hit:1500, miss:600, reasoning:400, duration:3200 },
    { suffix:"c", status:"failed", provider:null, model:null, at:"2026-12-16T14:00:00.000Z", input:null, output:null, total:null, hit:null, miss:null, reasoning:null, duration:null },
    { suffix:"d", status:"indeterminate", provider:null, model:null, at:"2026-12-17T08:15:00.000Z", input:null, output:null, total:null, hit:null, miss:null, reasoning:null, duration:null },
    { suffix:"e", status:"pending", provider:null, model:null, at:"2026-12-17T09:00:00.000Z", input:null, output:null, total:null, hit:null, miss:null, reasoning:null, duration:null }
  ];
  for (const row of rows) {
    const conversation = dialogue.createConversation(principalId, "模型中心浏览器验收样例");
    const accepted = dialogue.acceptUserMessage(principalId, conversation.id, "model-center-fixture-"+row.suffix, "仅用于隔离统计展示的模拟输入");
    db.prepare(`
      INSERT INTO model_invocations (
        id, principal_id, conversation_id, turn_id, request_id, status,
        input_tokens, output_tokens, total_tokens, cache_hit_input_tokens,
        cache_miss_input_tokens, reasoning_tokens, duration_ms,
        identity_version, identity_content_hash, projection_version, projection_hash,
        memory_context_refs_json, memory_context_policy_version, created_at, completed_at,
        provider, model
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, '[]', 0, ?, ?, ?, ?)
    `).run(
      "model-center-fixture-"+row.suffix, principalId, conversation.id, accepted.turn.id,
      "model-center-fixture-"+row.suffix, row.status, row.input, row.output, row.total,
      row.hit, row.miss, row.reasoning, row.duration, "a".repeat(64), "b".repeat(64),
      row.at, row.status === "pending" ? null : row.at, row.provider, row.model
    );
  }
  process.stdout.write(JSON.stringify({
    testOnly:true, principalId, insertedInvocations:rows.length,
    expectedStatuses:{completed:2,failed:1,indeterminate:1,pending:1},
    expectedKnownInputTokens:3300, expectedKnownOutputTokens:970,
    modelCalls:0, credentialsCreated:0, memoryWrites:0
  },null,2)+"\n");
} finally { db.close(); }
