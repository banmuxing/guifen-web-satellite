import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { after, it } from "node:test";
import { openDatabase } from "../src/database.js";
import { DeviceService } from "../src/device/device.service.js";
import { IdentityService } from "../src/identity/identity.service.js";
import { DialogueService } from "../src/dialogue/dialogue.service.js";
import { buildApp } from "../src/app.js";

const allowedOrigin = "https://guifen-crash.test";
const directories: string[] = [];

function cookie(token: string): string {
  return "__Secure-guifen_core=" + token;
}

function waitForChildMessage(
  child: ChildProcess,
  expectedType: string
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for child message: " + expectedType));
    }, 10_000);
    const onMessage = (message: unknown) => {
      if (typeof message !== "object" || message === null) return;
      const record = message as Record<string, unknown>;
      if (record.type === "error") {
        cleanup();
        reject(new Error(String(record.message ?? "Child process failed")));
      }
      if (record.type === expectedType) {
        cleanup();
        resolve(record);
      }
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      cleanup();
      reject(new Error("Child exited before " + expectedType + ": " + code + "/" + signal));
    };
    const cleanup = () => {
      clearTimeout(timeout);
      child.off("message", onMessage);
      child.off("exit", onExit);
    };
    child.on("message", onMessage);
    child.once("exit", onExit);
  });
}

after(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

it("recovers a real SIGKILL as indeterminate history and allows a later turn", async () => {
  const directory = mkdtempSync(join(tmpdir(), "guifen-process-crash-"));
  directories.push(directory);
  const databasePath = join(directory, "core.sqlite");

  const database = openDatabase(databasePath);
  const identity = new IdentityService(database);
  identity.submitForReview(1, "isolated-test");
  identity.activate(1, "isolated-test");

  const devices = new DeviceService(database);
  const actor = { actorType: "user" as const, actorId: "isolated-test" };
  const principalId = devices.provisionPrincipal(actor);
  const pairing = devices.createPairingCode(principalId, "Crash Test Browser", actor);
  const token = devices.consumePairingCode(pairing.pairingCode).token;
  const dialogue = new DialogueService(database);
  const conversation = dialogue.createConversation(principalId, "Crash recovery");
  database.close();

  const fixturePath = fileURLToPath(new URL("./fixtures/core-process-crash-child.js", import.meta.url));
  const child = fork(fixturePath, [], {
    execArgv: [],
    env: { ...process.env, CORE_TEST_DATABASE_PATH: databasePath },
    stdio: ["ignore", "ignore", "ignore", "ipc"]
  });

  let restartedApp: ReturnType<typeof buildApp> | null = null;
  try {
    const ready = await waitForChildMessage(child, "ready");
    assert.equal(typeof ready.address, "string");
    const baseUrl = String(ready.address);

    const inFlight = fetch(baseUrl + "/core/v1/conversations/" + conversation.id + "/messages", {
      method: "POST",
      headers: {
        cookie: cookie(token),
        origin: allowedOrigin,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        requestId: "process-crash-request-001",
        content: "这条请求会在模型处理中遭遇进程崩溃"
      })
    }).then(response => response, error => error);

    await waitForChildMessage(child, "model-request-started");
    child.kill("SIGKILL");
    const [exitCode, exitSignal] = await once(child, "exit") as [number | null, NodeJS.Signals | null];
    assert.equal(exitCode, null);
    assert.equal(exitSignal, "SIGKILL");
    const interruptedResult = await inFlight;
    assert.ok(interruptedResult instanceof Error);

    let restartModelCalls = 0;
    restartedApp = buildApp({
      databasePath,
      logger: false,
      allowedOrigin,
      modelConfig: {
        deepseekApiKey: "isolated-test-only-key",
        deepseekBaseUrl: "https://api.deepseek.com",
        deepseekModelId: "deepseek-flash",
        defaultTimeoutMs: 10_000,
        defaultMaxOutputTokens: 128,
        defaultReasoning: "disabled"
      },
      modelFetch: async () => {
        restartModelCalls += 1;
        return new Response(JSON.stringify({
          id: "post-crash-response",
          model: "deepseek-flash",
          choices: [{ message: { content: "桂芬儿：旧请求仍待核实，但新消息可以继续。" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 12, completion_tokens: 10, total_tokens: 22 }
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
    });
    const restartedAddress = await restartedApp.listen({ host: "127.0.0.1", port: 0 });

    const status = await fetch(restartedAddress + "/core/v1/requests/process-crash-request-001", {
      headers: { cookie: cookie(token) }
    });
    assert.equal(status.status, 200);
    assert.equal((await status.json() as { turn: { status: string } }).turn.status, "indeterminate");

    const laterRequest = await fetch(restartedAddress + "/core/v1/conversations/" + conversation.id + "/messages", {
      method: "POST",
      headers: {
        cookie: cookie(token),
        origin: allowedOrigin,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        requestId: "process-crash-request-002",
        content: "旧请求结果未知后继续发送新消息"
      })
    });
    assert.equal(laterRequest.status, 200);
    const laterResult = await laterRequest.json() as {
      turn: { status: string };
      assistantMessage: { content: string } | null;
    };
    assert.equal(laterResult.turn.status, "completed");
    assert.equal(laterResult.assistantMessage?.content, "桂芬儿：旧请求仍待核实，但新消息可以继续。");
    assert.equal(restartModelCalls, 1);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await once(child, "exit").catch(() => undefined);
    }
    if (restartedApp) await restartedApp.close();
  }
});
