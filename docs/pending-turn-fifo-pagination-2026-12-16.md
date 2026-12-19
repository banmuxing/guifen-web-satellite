# Core pending-turn FIFO pagination

Date: 2026-12-16

## Contract

`GET /core/v1/turns` now returns a stable keyset-paginated snapshot:

- `turns`: unresolved turn records and their original user messages.
- `snapshot`: the highest SQLite insertion rowid among unresolved turns when the first page is requested.
- `nextCursor`: the last returned rowid when another page exists; otherwise `null`.

The first request sends only `limit`. Subsequent requests send both `after=<nextCursor>` and `snapshot=<snapshot>`. The server orders by immutable SQLite `rowid ASC`, not mutable `updated_at` and not random UUID order. The fixed snapshot excludes turns created after pagination begins.

Page size is capped at 100. Invalid, partial, or non-numeric cursors return HTTP 422. The query is principal-scoped and includes accepted, processing, and indeterminate turns that do not have an explicit delivery disposition.

## Safety properties

- A page is never silently treated as the complete backlog when `nextCursor` is present.
- New requests created during a scan are outside the initial snapshot and cannot shift older rows.
- Status changes are re-evaluated by the database on each page; already-terminal turns need not be restored.
- The API does not submit, resume, execute, or activate any turn. It only reads records.

## Tests

Repository tests cover 23 turns across multiple pages, insertion FIFO, and exclusion of a request created after the snapshot. Route tests cover the response cursor and invalid cursor rejection.

This is an API contract change consumed by Satellite's Core adapter. It does not require a database migration; SQLite rowid is already present for the existing rowid-backed table.

## Release and device-acceptance checklist

The implementation PR #48 is merged into `core/main` at `83106612a2714dc66242bc4e0a677f4d673c3e8e`. Core CI, Docker build, startup and persistent-volume smoke test passed. The Core image is published; production deployment to Unraid is still pending.

### Before any production rollout
- Merge authorization and image publication are complete. Production deployment still requires an operator to update the existing Unraid container after verified backup.
- Record the currently running Core image reference and digest for rollback; do not infer it from a branch or README.
- Back up the Core data directory and verify the backup before replacing the image.
- Published image: `ghcr.io/banmuxing/guifen-core:sha-83106612a2714dc66242bc4e0a677f4d673c3e8e`.
- Registry digest: `sha256:93156b8f2f34c9e7740e388cc1927057f6b97a28f2c9f9545430cb917ecb8fca`.
- Mutable convenience tag: `ghcr.io/banmuxing/guifen-core:edge`; prefer the immutable SHA tag for deployment.
- Preserve the existing container name, port, environment, persistent data mount, and network arrangement. No Caddy/Nginx changes are part of this work.

### Device acceptance (after image deployment)
- Confirm Core health/ready and existing device authentication still work.
- Confirm the pending-turn API returns the new `snapshot` and `nextCursor` fields for both empty and non-empty result sets.
- Verify a 23-record fixture across multiple pages in CI; do not manufacture production dialogue records for this acceptance.
- Keep Identity and Memory inactive. Do not send real dialogue as part of this change.
- If any health or authentication check regresses, restore the previously recorded image digest and retain the data directory unchanged.


## 2026-12-20: explicit delivery disposition

Migration v19 adds `dialogue_delivery_dispositions`. The user may explicitly abandon waiting for an indeterminate request through `POST /core/v1/requests/{requestId}/disposition`. The original turn remains `indeterminate`; the disposition is an independent audit fact and does not cancel execution or prove that the request was not executed. The pending scan excludes disposed requests, and the Cognition FIFO guard allows later turns past only those explicitly disposed indeterminate turns. See [Core protocol §16](core-protocol.md).
