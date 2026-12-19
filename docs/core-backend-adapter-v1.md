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
- A Core `indeterminate` turn remains unresolved and is never automatically resubmitted.
- On initialization, the adapter reads the authenticated pending-turn list and reports the original requestId and user content to the delivery manager for restoration.
- An `accepted` turn may be continued by POSTing the exact original content with the exact original requestId. Core's request fingerprint prevents payload changes and idempotency prevents a second logical turn. This path is only for turns with no claimed model invocation.
- `processing` and `indeterminate` turns are status-queried only; they are never re-POSTed.
- A completed turn must include its assistant message, as declared by the capability contract.
- Failed turns are terminal and are not automatically retried.
- Core v1 has no wake-notification API; wake notifications are not converted into fake user dialogue.

## Conversation selection

The first implementation reuses an existing active Core conversation and creates one only when none exists. It does not yet provide conversation selection UI. The host can later inject an explicit conversation ID without changing the backend protocol.

## Scope boundary

This adapter is wired through `BackendSessionController` and the App's explicit backend selector. Text and finalized speech use the same selected session; Nestor remains a separate compatibility path. Startup recovery reconstructs server-owned pending requests in the correlated delivery manager. Unresolved requests remain visibly blocked for manual status checks; no polling loop or blind retry is introduced.


## 2026-12-20：恢复会话归属保护

Pending recovery records now retain Core `conversationId`, `turnId` and original user `sequenceNo`. History projections retain Core message ID and turn/conversation identity so the UI can use stable message keys instead of treating history as anonymous text.

The current correlated delivery manager is still a single-conversation FIFO. During startup recovery:

- If unresolved requests belong to one conversation, that conversation is selected for history restoration.
- If the snapshot contains unresolved requests from multiple conversations, initialization fails closed before publishing any partial recovery batch.
- If the pending conversation is missing or not active in the conversation list, initialization also fails closed.
- No request is re-created, no requestId is changed, and indeterminate requests are not re-submitted.

This is a containment fix for cross-conversation misdelivery, not implementation of independent concurrent queues per conversation. Persistent browser Outbox and an explicit Core delivery-disposition API remain separate work items; do not infer that local unsent messages are durable or that an indeterminate backend invocation has been cancelled.
