# Core pending-turn FIFO pagination

Date: 2026-12-16

## Contract

`GET /core/v1/turns` now returns a stable keyset-paginated snapshot:

- `turns`: unresolved turn records and their original user messages.
- `snapshot`: the highest SQLite insertion rowid among unresolved turns when the first page is requested.
- `nextCursor`: the last returned rowid when another page exists; otherwise `null`.

The first request sends only `limit`. Subsequent requests send both `after=<nextCursor>` and `snapshot=<snapshot>`. The server orders by immutable SQLite `rowid ASC`, not mutable `updated_at` and not random UUID order. The fixed snapshot excludes turns created after pagination begins.

Page size is capped at 100. Invalid, partial, or non-numeric cursors return HTTP 422. The query is principal-scoped and includes only accepted, processing, and indeterminate turns.

## Safety properties

- A page is never silently treated as the complete backlog when `nextCursor` is present.
- New requests created during a scan are outside the initial snapshot and cannot shift older rows.
- Status changes are re-evaluated by the database on each page; already-terminal turns need not be restored.
- The API does not submit, resume, execute, or activate any turn. It only reads records.

## Tests

Repository tests cover 23 turns across multiple pages, insertion FIFO, and exclusion of a request created after the snapshot. Route tests cover the response cursor and invalid cursor rejection.

This is an API contract change consumed by Satellite's Core adapter. It does not require a database migration; SQLite rowid is already present for the existing rowid-backed table.
