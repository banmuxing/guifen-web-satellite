# Conversation history and delivery state are independent

Status: implementation contract for Core and Satellite; updated 2026-12-21.

## Authority

- Core is the source of truth for conversation history, message identity, ordering, and request execution state.
- Satellite renders Core history and submits new user intents. Browser storage is a bounded transport journal, not a conversation database.
- A restored history message is never a queued send operation. A page reload must never resubmit an old request.

## Two separate state domains

**Conversation history** contains persisted user and assistant messages, stable message/turn IDs, sequence numbers, timestamps, and the conversation selected by Core.

**Delivery state** describes whether one requestId is queued locally, submitting, awaiting a reply, completed, failed, or uncertain. An uncertain request remains retained and auditable even when its warning is hidden; uncertainty about one old request does not disable unrelated new requestIds.

A status lookup is read-only. It may reconcile the original requestId, but it must never submit it again. The current Satellite chat UI does not expose an abandon action. Instead, a user may dismiss one uncertain-request warning as a presentation-only preference. This dismissal is stored separately in browser localStorage and is keyed by the stable Core requestId (falling back to the local messageId for uncorrelated transports). A compact hidden-notice shelf can display the request text, current local delivery state and requestId again, and can restore the warning for the still-uncertain request.

Dismissing or restoring a warning does not call Core, write a delivery disposition, alter the request status, delete the Outbox record, cancel the request, or resubmit it.

## Ordering and concurrency

Core serializes model execution per principal and conversation. Each request is accepted and builds its model context only after the preceding request in that conversation has finished its Core processing path. Different conversations remain independent.

Satellite continues to dispatch one active local request at a time. If a request becomes uncertain, it retains its original requestId and is reconciled independently; a later user message receives a fresh requestId and may be submitted. A late terminal event for the old request must not cancel the newer request's timeout or overwrite the newer request's state.

Known failed requests retain their existing explicit disposition behavior. An incomplete or corrupt Outbox remains fail-closed because the client cannot prove which local intents were safely journaled. This is distinct from a valid, well-formed uncertain request.

## Multi-terminal behavior

Every terminal reads conversation history and request status from Core. Local Outbox records are scoped to the authenticated Core device and are not shared as authority across terminals. One terminal's uncertain delivery record must not become a global conversation lock.

## Safety invariants

1. Never automatically resubmit an uncertain requestId.
2. Never reuse a requestId for a new user message.
3. Keep old uncertain requests and their audit history; do not silently delete or relabel them as completed.
4. Keep conversation sequence and model context ordering under Core control.
5. Keep the user able to send a new independent message when the Outbox is valid and the Core session is connected.
6. A late event is correlated only to its original requestId and cannot mutate another request's timer or output.
