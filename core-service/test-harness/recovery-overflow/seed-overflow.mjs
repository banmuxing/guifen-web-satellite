import { openDatabase } from "/app/dist/src/database.js";
import { DialogueService } from "/app/dist/src/dialogue/dialogue.service.js";
import { DeviceService } from "/app/dist/src/device/device.service.js";

if (process.env.CORE_RECOVERY_OVERFLOW_TEST !== "1" ||
    process.env.CORE_ALLOWED_ORIGIN !== "https://192.168.0.2:18078") {
  throw new Error("REFUSING_TO_SEED_OUTSIDE_THE_ISOLATED_RECOVERY_OVERFLOW_STACK");
}

const databasePath = process.env.CORE_DATABASE_PATH ?? "/app/data/core.sqlite";
if (databasePath !== "/app/data/core.sqlite") {
  throw new Error("UNEXPECTED_TEST_DATABASE_PATH");
}

const database = openDatabase(databasePath);
try {
  const devices = new DeviceService(database);
  const dialogue = new DialogueService(database);
  const actor = { actorType: "user", actorId: "recovery-overflow-test" };

  const principals = database.prepare(
    "SELECT id FROM principals ORDER BY created_at ASC"
  ).all();
  if (principals.length > 1) {
    throw new Error("TEST_DATABASE_CONTAINS_MORE_THAN_ONE_PRINCIPAL; tear down the test volume");
  }

  const principalId = principals[0]?.id ?? devices.provisionPrincipal(actor);
  const conversations = database.prepare(
    "SELECT id FROM conversations WHERE principal_id = ? ORDER BY created_at ASC"
  ).all(principalId);

  if (conversations.length > 1) {
    throw new Error("TEST_DATABASE_CONTAINS_MORE_THAN_ONE_CONVERSATION; tear down the test volume");
  }

  const conversationId = conversations[0]?.id ??
    dialogue.createConversation(principalId, "隔离测试：恢复容量边界").id;

  let pendingCount = database.prepare(
    "SELECT COUNT(*) AS count FROM dialogue_turns WHERE principal_id = ? AND status IN ('accepted', 'processing', 'indeterminate')"
  ).get(principalId).count;

  if (pendingCount === 0) {
    for (let index = 1; index <= 9; index += 1) {
      dialogue.acceptUserMessage(
        principalId,
        conversationId,
        "recovery-overflow-test-" + String(index).padStart(2, "0"),
        "仅供隔离测试：第 " + index + " 条待恢复请求，共 9 条。请勿执行。"
      );
    }
    pendingCount = 9;
  }

  if (pendingCount !== 9) {
    throw new Error("EXPECTED_EXACTLY_NINE_PENDING_TEST_REQUESTS; found " + pendingCount + ". Tear down the test volume before retrying.");
  }

  const pairing = devices.createPairingCode(
    principalId,
    "恢复容量测试浏览器",
    actor,
    ["dialogue:read", "dialogue:write"]
  );

  process.stdout.write(JSON.stringify({
    testOnly: true,
    principalId,
    conversationId,
    pendingRequests: pendingCount,
    scopes: ["dialogue:read", "dialogue:write"],
    pairingCode: pairing.pairingCode,
    pairingExpiresAt: pairing.expiresAt,
    modelCalls: 0,
    memoryWrites: 0
  }, null, 2) + "\n");
} finally {
  database.close();
}
