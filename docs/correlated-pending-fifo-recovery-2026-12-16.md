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
