import { buildApp } from "./app.js";

const port = Number(process.env.CORE_PORT ?? 8788);
const host = process.env.CORE_HOST ?? "0.0.0.0";

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("CORE_PORT must be an integer between 1 and 65535");
}

const app = buildApp();

const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
  app.log.info({ signal }, "Core is shutting down");
  await app.close();
};

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

try {
  await app.listen({ host, port });
} catch (error) {
  app.log.error(error, "Core failed to start");
  await app.close();
  process.exitCode = 1;
}
