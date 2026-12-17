import { buildApp } from "../../src/app.js";

const databasePath = process.env.CORE_TEST_DATABASE_PATH;
const allowedOrigin = "https://guifen-crash.test";

if (!databasePath) throw new Error("CORE_TEST_DATABASE_PATH is required");

const app = buildApp({
  databasePath,
  logger: false,
  allowedOrigin,
  modelConfig: {
    deepseekApiKey: "isolated-test-only-key",
    deepseekBaseUrl: "https://api.deepseek.com",
    deepseekModelId: "deepseek-flash",
    defaultTimeoutMs: 60_000,
    defaultMaxOutputTokens: 128,
    defaultReasoning: "disabled"
  },
  modelFetch: async () => {
    if (process.send) process.send({ type: "model-request-started" });
    return await new Promise<Response>(() => undefined);
  }
});

const address = await app.listen({ host: "127.0.0.1", port: 0 });
if (process.send) process.send({ type: "ready", address });
