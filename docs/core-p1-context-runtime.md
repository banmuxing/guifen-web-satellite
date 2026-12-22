# P1 — Context Manager 与 Dialogue Window v1

Status: implemented in code; CI and merge gates are pending.

## Scope

P1 centralizes the final pre-provider context assembly inside Core. It does not introduce another agent runtime, a remote memory service, or a provider-specific conversation store.

## Borrowed design, adapted to Core

- **LangGraph**: preserve ordered conversation state and trim only at complete turn boundaries; Core keeps its existing SQLite dialogue ledger and idempotent request lifecycle.
- **Letta**: keep identity and long-term memory owned by Core, then project only relevant material into the current request; memory remains optional, confirmed, and source-linked.
- **LlamaIndex**: apply deterministic budget-aware selection to retrieved context; Core does not add LlamaIndex as a runtime dependency.
- **OpenAI Agents SDK**: treat the assembled request as a stable context snapshot; Core remains provider-neutral and does not rely on provider-side session state.

These are design references, not imported runtime dependencies. No external source code was copied.

## Implemented behavior

- context-manager.ts is the single assembly boundary for safety context, identity projection, optional memory and ordered dialogue history.
- The current user message, safety context and identity projection are mandatory. If they cannot fit the configured character guard, Core fails before creating a model invocation.
- Optional memory is omitted when it does not fit; it is never allowed to evict mandatory context.
- Historical dialogue is retained from newest to oldest in complete user/assistant groups. An orphan assistant fragment is not retained.
- The output is a provider-neutral immutable message snapshot with policy version, character count, retained/dropped message counts and memory inclusion state.
- The 16,000-character guard is explicitly a conservative character limit, not an exact Tokenizer or token budget.
- Original dialogue remains in SQLite; context trimming never deletes or rewrites source messages.
- No schema migration, production database mutation, credential change or new runtime dependency.

## Validation

Automated tests cover mandatory sections, ordering, complete-turn trimming, optional memory, missing current user message and budget rejection. CI is the authoritative compile/test/container validation gate.

## Deferred

Historical summaries with source ranges, tokenizer adapters, provider-specific usage reconciliation, context package persistence and policy administration are not claimed as complete in P1 v1.
