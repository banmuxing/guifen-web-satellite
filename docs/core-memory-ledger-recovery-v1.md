# Core Memory Deletion Ledger Recovery v1

## Purpose

The deletion ledger is an independent append-only audit chain that prevents explicitly deleted memory sources from being reintroduced. A missing ledger file must never be silently replaced during normal startup.

A recovery is allowed only for the narrow bootstrap-loss case where SQLite records exactly the original initialization checkpoint and there is no deletion history.

## Safety gate

The read-only command:

```bash
node dist/src/admin.js memory ledger recovery-check
```

reports whether recovery is eligible. Recovery is refused unless all conditions hold:

- The persistent ledger file does not exist.
- SQLite says the ledger is initialized.
- The checkpoint sequence is exactly 1 (the initial entry only).
- The deletion tombstone table is empty.
- The memory event table contains no `deleted` events.

The check does not create files or mutate SQLite.

## Recovery record

When explicitly confirmed in an interactive terminal, the command:

```bash
node dist/src/admin.js memory ledger-recover
```

creates a new ledger generation with a single genesis `recovery` entry. The entry records the previous ledger ID, sequence, and checkpoint hash, plus the verified zero counts and a fixed reason code. It does not pretend to reconstruct the missing original initialize entry or claim that the old hash was verified.

The recovery entry is created with exclusive file creation (`wx`), so a file appearing after the safety check is never overwritten or appended to. The recovery entry is fsynced before the SQLite checkpoint is updated. If exclusive creation detects an existing file, the SQLite transaction rolls back. If writing or fsync fails after file creation, the partial file is deliberately left in place and Core remains blocked; do not delete or replace it without investigating the failure. If the process stops between those operations, normal startup recognizes the recovery entry only when the SQLite checkpoint exactly matches the recorded prior checkpoint, then replays the checkpoint update. A mismatched or uninitialized checkpoint is rejected.

## Operational boundaries

- Recovery never runs automatically during application startup.
- Recovery never clears tombstones, deleted events, or memory content.
- Any tombstone, deletion event, later checkpoint sequence, existing ledger file, or in-memory (`:memory:`) ledger path blocks this recovery path. The operator remains responsible for configuring a durable filesystem location for the ledger.
- The command requires an interactive confirmation phrase.
- Restart the Core container after recovery so the running service replays the new generation and refreshes its file-integrity signature.
- Back up the SQLite database using a consistent SQLite backup before running the recovery command.
- This is a repair for a lost initial-only ledger, not a general ledger reset or repair tool.

## Validation

Automated tests cover eligible initial-only recovery, rejection when tombstones or deleted events exist, and replay after an interrupted SQLite checkpoint update.
