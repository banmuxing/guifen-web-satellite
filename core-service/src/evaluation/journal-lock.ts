import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";

interface LockOwner {
  readonly pid: number;
  readonly token: string;
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : "";
    if (code === "ESRCH") return false;
    // EPERM means the process exists but cannot be signalled. Unknown errors
    // are treated as alive so recovery always fails closed.
    return true;
  }
}

/**
 * Acquires a same-host filesystem lock. A lock is reclaimed only when its
 * recorded PID is demonstrably absent. Malformed/incomplete locks are retained
 * for 30 seconds before quarantine, covering a crash between mkdir and owner
 * publication. Unknown process states are never treated as stale.
 */
export function acquireJournalLock(lockPath: string, errorCode: string): () => void {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      mkdirSync(lockPath, { mode: 0o700 });
      const owner: LockOwner = { pid: process.pid, token: randomUUID() };
      try {
        writeFileSync(lockPath + "/owner.json", JSON.stringify(owner) + "\n", {
          encoding: "utf8", flag: "wx", mode: 0o600
        });
      } catch {
        try { rmSync(lockPath, { recursive: true, force: true }); } catch { /* fail closed below */ }
        throw new Error(errorCode);
      }
      return () => {
        try {
          const current = JSON.parse(readFileSync(lockPath + "/owner.json", "utf8")) as Partial<LockOwner>;
          if (current.pid === owner.pid && current.token === owner.token) {
            rmSync(lockPath, { recursive: true, force: true });
          }
        } catch {
          // Never remove a lock whose ownership cannot be proven.
        }
      };
    } catch (error) {
      if (error instanceof Error && error.message === errorCode) throw error;
      let stale = false;
      try {
        const owner = JSON.parse(readFileSync(lockPath + "/owner.json", "utf8")) as Partial<LockOwner>;
        if (Number.isSafeInteger(owner.pid) && (owner.pid ?? 0) > 0 && typeof owner.token === "string") {
          stale = !processIsAlive(owner.pid!);
        } else {
          stale = Date.now() - statSync(lockPath).mtimeMs >= 30_000;
        }
      } catch {
        try { stale = Date.now() - statSync(lockPath).mtimeMs >= 30_000; }
        catch { continue; }
      }
      if (!stale) throw new Error(errorCode);
      const quarantine = lockPath + ".stale-" + randomUUID();
      try {
        // rename is atomic: only one contender can quarantine a stale lock.
        renameSync(lockPath, quarantine);
        rmSync(quarantine, { recursive: true, force: true });
      } catch {
        // Another contender may have won the quarantine race. Retry acquisition.
      }
    }
  }
  throw new Error(errorCode);
}
