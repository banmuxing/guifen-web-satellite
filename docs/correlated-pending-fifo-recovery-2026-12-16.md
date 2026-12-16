# Correlated pending-request FIFO recovery

Date: 2026-12-16

## Core adapter recovery

The Core adapter now reads `GET /core/v1/turns` in pages of 100 using the first page's fixed snapshot and each page's continuation cursor. It preserves server order, deduplicates by requestId, validates each record and cursor, and refuses to report the backend ready if the scan cannot be completed. A safety ceiling of 1,000 unresolved requests prevents an unbounded startup scan; reaching it with another page available is an explicit initialization failure, not silent truncation.

Core's server-side ordering is immutable insertion FIFO. `updated_at` is not used because retries and state transitions mutate it; random request IDs are not used as a chronology key.

## Local delivery capacity

The correlated delivery manager validates the complete restored set before adding any records. If the complete set exceeds the available pending-message or tracker capacity, it restores none of the set, reports `delivery.pending-recovery-capacity`, sets `recoveryIncomplete`, rejects new enqueue attempts, and keeps dispatch paused. This is deliberately fail-closed.

Restored requests retain their original requestId and text. The manager queries/reconciles them in FIFO order; it never manufactures a replacement requestId or blindly resubmits an uncertain request. A terminal resolution of the oldest restored request permits recovery of the next one.

## Nestor boundary

Nestor remains on its existing legacy text adapter and legacy delivery manager. The new pagination contract is specific to the correlated Core adapter; no Core cursor, rowid, or API dependency is introduced into Nestor. The shared correlated manager remains backend-neutral.

## Tests

Automated coverage includes:
- 12 pending Core requests over three pages (more than the previous eight-request fetch).
- Stable page cursor progression and invalid/repeating cursor rejection.
- 23 Core repository records over multiple pages, with a concurrent later insertion excluded by the snapshot.
- FIFO restoration, requestId deduplication, and no new submit during restore.
- Capacity overflow fails closed without partially restoring or sending.
- Existing Nestor and legacy delivery tests remain part of the full repository test suite.

## Explicitly out of scope

This change does not alter deterministic 4xx classification, chat history hydration, lazy conversation creation, user-facing error wording, Core Identity/Memory activation, voice flow, or production deployment.

## Release and device-acceptance checklist

The implementation PR #49 is merged into `satellite/main` at `2615242a3839e7778bcbe9cec99903a790f8bf1b`. Satellite architecture checks, all tests, type-check and build passed. The image is published; production deployment to Unraid is still pending.

### Before any production rollout
- Merge authorization and image publication are complete. Production deployment still requires an operator to update the existing Unraid container after verified backup.
- Record the currently running Satellite image reference and digest; current previously accepted baseline was `ghcr.io/banmuxing/guifen-web-satellite:sha-b17fa40`.
- Published image: `ghcr.io/banmuxing/guifen-web-satellite:sha-2615242`.
- Registry digest: `sha256:9a8e520beb6f5d4d5d0f1843d295f41b92c02acaad2828f7b81b775f481a2342`.
- Mutable convenience tag: `ghcr.io/banmuxing/guifen-web-satellite:satellite-edge`; prefer the immutable SHA tag for deployment.
- Keep the existing Unraid container, port mapping, volumes, environment, and Caddy host-network arrangement unchanged.

### Device acceptance (after image deployment)
- Deploy Core's compatible API first, then Satellite; do not deploy Satellite against an older Core API.
- Confirm the existing paired device remains authenticated and still shows Core connected after a browser refresh.
- Confirm an empty pending backlog initializes successfully.
- Use CI fixtures for 12+ pending requests, FIFO ordering, cursor progression, duplicate IDs, and overflow. Do not create real production pending dialogue turns for this acceptance.
- Confirm a deliberately over-capacity fixture remains blocked and reports an explicit recovery fault; no later request may pass it.
- Switch to Nestor mode and confirm its legacy connection/text path remains unchanged.
- Keep Identity/Memory inactive and do not send real dialogue or voice turns.
- If the device or backend regresses, restore the previously recorded image digest without changing Core data or Caddy/Nginx.

## Current Core-mode capacity limit

The current Core session composition still configures `maxPendingMessages: 8` (and `maxTrackedRequests: 128`). This PR deliberately does not raise that operational limit. Therefore, if Core returns more than eight unresolved requests, the adapter will fetch the complete backlog, but the delivery manager will reject the entire restore batch, expose `recoveryIncomplete`, and pause all new submissions. It will not restore only the first eight.

This is a safe, visible stop rather than successful processing of a larger backlog. Raising the limit is a separate capacity-policy decision and should be based on memory/UI behavior and device acceptance; it must not be done by silently weakening the overflow guard.
