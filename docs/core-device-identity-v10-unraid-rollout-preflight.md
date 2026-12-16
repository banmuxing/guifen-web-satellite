# Core v10 Unraid rollout preflight

Status: preparation only. This document does not authorize or perform a production migration, image publication, container replacement, restart, or data restore.

## Scope

This rollout brings the unified Web terminal identity v1 implementation (database schema v10) from `core/main` to the existing Unraid Core deployment.

Keep these boundaries:
- Core and Web Satellite remain separately built, deployed, and restarted.
- Do not change Caddy, its host network, the existing Satellite Nginx proxy, or the Nestor voice path.
- Do not run more than one Core instance against the same SQLite database.
- Do not activate or submit any Identity version as part of this rollout.
- Do not grant Memory scopes as part of ordinary Web pairing.
- Do not create a pairing code until the production migration and health checks have passed.

## Confirmed implementation facts

- Core migration v10 is named `device_terminal_identity_metadata`.
- It adds nullable terminal metadata columns to `device_tokens` and a non-unique lookup index on `(principal_id, terminal_id, revoked_at, expires_at)`.
- Existing device rows are intentionally preserved with NULL terminal metadata; no synthetic terminal IDs are assigned.
- Active terminal-ID uniqueness is enforced transactionally by DeviceService, not by a partial unique index.
- The v10 migration is registered in the normal ordered startup migration sequence. It is not run by the admin CLI.
- Device administration commands require schema v10 and explicitly do not migrate the database.
- The v1 Web pairing request carries a stable Web terminal ID and declares protocol version 1. Client-declared capabilities do not grant scopes.
- Ordinary pairing codes grant only `dialogue:read` and `dialogue:write`. Memory scopes require a separate explicit administrator choice.
- PR #21 was merged to `core/main` as commit `810a9870faf504fc591f62b692c898cb6aa50d72`.

## Phase 0 — read-only production inventory

Before selecting or publishing an image, record:
1. Current `guifen-core` container image (tag and image digest).
2. Container state and health.
3. Current Compose image reference, port mapping, environment variable names, and volume mapping. Do not print secret values.
4. Host data directory and the files present in it, including SQLite database, WAL/SHM files if present, and the independent Memory deletion ledger/checkpoint files.
5. Actual `schema_migrations` maximum version and migration names.
6. Current Core readiness response and Memory deletion-ledger verification result.

Known deployment data directory from the existing deployment configuration is `/mnt/cache/appdata/guifen-core`, mounted as `/app/data`; the database default is `/app/data/core.sqlite`. Reconfirm the live mount before using it.

Do not infer the current production schema from a tag name, README, or CI result. Do not infer that a newer image has been deployed because it exists in GHCR.

## Phase 1 — release artifact verification

- Build/publish only from the reviewed `core/main` commit.
- Use the Core publishing workflow and its immutable full-SHA image tag.
- Record the exact source commit, image tag, registry digest, and successful workflow run.
- Verify the published image contains migration v10 and the matching admin schema guard.
- Do not overwrite or move an existing immutable SHA tag.
- Do not update the Satellite image as part of the Core release.

## Phase 2 — backup and rollback rehearsal

The SQLite database uses WAL and the Memory deletion ledger is independent of SQLite. A database-only copy is not a complete recovery point.

Before upgrade:
1. Confirm no other Core process is using the database.
2. Stop the Core container cleanly so SQLite can checkpoint/close its WAL.
3. Copy the complete Core data directory, preserving file names and permissions, to a timestamped backup location on the same trusted local storage.
4. Confirm the backup contains the database and all ledger/checkpoint files that exist in the live directory.
5. Verify the backup is non-empty and record checksums/file sizes.
6. Keep the old immutable image reference and the exact pre-upgrade Compose configuration.

Rollback rehearsal must use a separate disposable copy of the backup, never the live production directory. Confirm the old image can open that copy and pass readiness/ledger verification. Never start old and new Core containers against the same database concurrently.

If migration or readiness fails, stop the new container first. Restore the complete pre-upgrade data-directory snapshot and old Compose image reference together. Do not attempt to downgrade schema v10 in place.

## Phase 3 — controlled production migration

Only after the user explicitly authorizes the production change:
1. Confirm the backup and rollback rehearsal results.
2. Pull the exact immutable image tag and verify its digest.
3. Update only the Core image reference; preserve the existing API configuration, port, network, and data mount.
4. Start exactly one Core container.
5. Inspect startup logs for migration completion or errors.
6. Check `/health/live` and `/health/ready`.
7. Verify `schema_migrations` records v10 with name `device_terminal_identity_metadata`.
8. Verify Memory deletion-ledger status and verification.
9. Restart once only after the first checks pass, then repeat readiness, schema, and ledger checks.
10. Keep the backup until post-upgrade acceptance is complete.

## Phase 4 — pairing acceptance

Only after the user explicitly authorizes pairing acceptance:
- Create an ordinary dialogue-only one-time pairing code for the intended principal and the administrator-selected device name.
- Pair the Web Satellite and verify `/core/v1/me` reports the expected Core device identity.
- Verify the same browser terminal ID is reused after page reload and reconnect.
- Verify a second active pairing attempt with the same principal and terminal ID is rejected with `DEVICE_TERMINAL_ALREADY_PAIRED` and does not consume the new pairing code.
- Verify capabilities declared by the terminal do not expand server-granted scopes.
- Verify revocation invalidates the device credential; a new pairing after revocation receives a new Core device ID.
- Confirm the existing Nestor voice route and Caddy/Nginx proxy configuration were not changed.

## Stop conditions

Stop and do not continue automatically if:
- The live data mount or database path differs from the confirmed values.
- The actual schema version is unknown or differs from the expected pre-upgrade state.
- The full data directory cannot be backed up and independently verified.
- The Memory deletion ledger is missing, invalid, or cannot be verified.
- The image digest does not match the release record.
- More than one Core process may access the database.
- Startup migration, readiness, or post-restart checks fail.

## Current status

- PR #21 merged into `core/main`.
- Production v10 migration: not confirmed and not authorized by this document.
- GHCR release for the merge commit: not yet confirmed by this document.
- Unraid container upgrade/restart: not performed by this document.
- Web pairing acceptance: not performed by this document.
- Satellite branch synchronization: separate work; do not merge the diverged branches wholesale.
