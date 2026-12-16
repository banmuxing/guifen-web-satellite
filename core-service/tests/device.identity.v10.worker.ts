import Database from "better-sqlite3";
import { openDatabase } from "../src/database.js";
import { DeviceService } from "../src/device/device.service.js";

const mode = process.argv[2];
const databasePath = process.argv[3];
if (!databasePath) throw new Error("Database path argument is required");

if (mode === "hold-lock") {
  const database = new Database(databasePath!);
  database.pragma("busy_timeout = 5000");
  database.exec("BEGIN IMMEDIATE");
  if (typeof process.send === "function") process.send({ ready: true });
  setTimeout(() => {
    try { database.exec("COMMIT"); } finally { database.close(); process.exit(0); }
  }, Number(process.argv[4] ?? 300));
} else if (mode === "pair") {
  const pairingCode = process.argv[4] ?? "";
  const metadata = JSON.parse(process.argv[5] ?? "{}");
  const database = openDatabase(databasePath!);
  const service = new DeviceService(database);
  if (typeof process.send === "function") process.send({ ready: true });
  process.on("message", message => {
    if (message !== "go") return;
    try {
      const result = service.consumePairingCode(pairingCode, metadata);
      if (typeof process.send === "function") process.send({ done: true, outcome: "success", deviceId: result.device.id }, () => { database.close(); process.disconnect(); });
    } catch (error) {
      if (typeof process.send === "function") process.send({ done: true, outcome: "error", error: error instanceof Error ? error.message : String(error) }, () => { database.close(); process.disconnect(); });
    }
  });
} else {
  throw new Error("Unknown worker mode");
}
