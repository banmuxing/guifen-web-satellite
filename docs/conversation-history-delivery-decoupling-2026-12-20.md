# Conversation history and delivery state are independent

Status: Core execution-order contract, 2026-12-20.

Core is authoritative for persisted conversation history, message identity, sequence numbers, and request execution. Satellite browser storage is a bounded transport journal only.

History and delivery are separate state domains. An uncertain old request remains visible and auditable, but it is not a global conversation lock. A status lookup is read-only and never resubmits the original requestId. A new user message always receives a fresh requestId.

Core serializes model execution per principal and conversation. A later request in the same conversation waits until the previous request's Core processing path has completed, then builds context from the latest persisted history. Different conversations are independent. This prevents overlapping requests from using the same stale context and committing assistant replies out of order.

A request that becomes indeterminate remains indeterminate; serialization does not imply that Core can recover or replay it. Once its processing path has returned or the process has restarted, a later request may proceed using the actual persisted history. The missing assistant response is not fabricated.

## Invariants

1. One requestId identifies one immutable user intent.
2. Duplicate requestIds with the same conversation and content are idempotent; conflicting reuse is rejected.
3. Model execution is serialized per principal/conversation.
4. Different conversations may progress independently.
5. Unknown/indeterminate status is not treated as not-executed or completed.
6. Core history is the only context source for subsequent turns.
7. Delivery disposition does not change turn status or cancel model execution.
