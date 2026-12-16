# Satellite Core Backend Adapter v1

## Purpose

Implement Core as a first-class backend behind the Satellite's vendor-neutral correlated adapter contract. Core and Satellite remain independent projects connected only through the versioned HTTP contract.

## Responsibilities

- Satellite owns terminal I/O, audio capture/playback, UI, device-local state and transport adaptation.
- Core owns principal/device trust, scopes, identity, memory, cognition, model/provider selection, planning and execution policy.
- The adapter calls only Core's public same-origin `/core/v1` HTTP API. It does not import Core internals or duplicate Core business rules.
- Nestor remains a separate legacy adapter. This change does not replace or modify its SDK or voice path.

## Protocol negotiation

Before reporting connected, the adapter calls `GET /core/v1/me` and `GET /core/v1/capabilities`, validates the declared protocol and checks both `dialogue:read` and `dialogue:write` scopes. A missing/invalid capability declaration fails closed.

Core v1 declares request-id idempotency and status query, but no event resume. The adapter therefore maps each completed REST response into correlated protocol events and uses `GET /core/v1/requests/:requestId` for recovery.

## Delivery and recovery rules

- `submit()` returning true means local adapter acceptance only.
- A transport/network error is an unknown remote outcome; reconnect and query the same requestId.
- A Core `404 DIALOGUE_RESOURCE_NOT_FOUND` is unknown, not proof that the request was never executed.
- A Core `indeterminate` turn remains unresolved.
- Neither case causes automatic resubmission.
- A completed turn must include its assistant message, as declared by the capability contract.
- Failed turns are terminal and are not automatically retried.
- Core v1 has no wake-notification API; wake notifications are not converted into fake user dialogue.

## Conversation selection

The first implementation reuses an existing active Core conversation and creates one only when none exists. It does not yet provide conversation selection UI. The host can later inject an explicit conversation ID without changing the backend protocol.

## Scope boundary

This adapter is a transport bridge, not the full application backend selector. The current App composition still uses the legacy Nestor conversation controller and delivery coordinator. Wiring this adapter into the shared host lifecycle and routing both text and finalized speech through a single selected-backend facade is a separate integration step, with Nestor remaining the default until explicit acceptance.
