import Fastify, { type FastifyInstance } from "fastify";
import { checkDatabase, openDatabase } from "./database.js";

export interface BuildAppOptions {
  databasePath?: string;
  logger?: boolean;
}

export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const databasePath =
    options.databasePath ?? process.env.CORE_DATABASE_PATH ?? "/app/data/core.sqlite";
  const database = openDatabase(databasePath);
  const app = Fastify({ logger: options.logger ?? true });

  app.addHook("onClose", async () => {
    database.close();
  });

  app.get("/health/live", async () => ({
    status: "alive",
    service: "guifen-core"
  }));

  app.get("/health/ready", async (_request, reply) => {
    try {
      checkDatabase(database);
      return {
        status: "ready",
        service: "guifen-core",
        database: "ok"
      };
    } catch {
      return reply.code(503).send({
        status: "not_ready",
        service: "guifen-core",
        database: "unavailable"
      });
    }
  });

  return app;
}
