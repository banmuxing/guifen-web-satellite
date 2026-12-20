# Core indeterminate delivery disposition

Date: 2026-12-20

## Purpose

A terminal may lose the response to a request that Core accepted. The turn can remain `indeterminate`: the model may have executed, but Core cannot prove the final outcome. This is not the same as a definite failure or a safe-to-retry request.

The user needs a controlled way to stop waiting for that delivery result and continue the conversation without rewriting the original execution record.

## API

`POST /core/v1/requests/{requestId}/disposition`

```json
{
  "action": "abandon_delivery",
  "reason": "用户明确选择不再等待"
}
```

Requirements:
- configured allowed Origin;
- authenticated paired device with `dialogue:write`;
- existing per-device write rate limit;
- request belongs to the authenticated principal;
- turn is currently `indeterminate`.

Repeated requests are idempotent. The first disposition and audit reason are retained.

## Persistence and FIFO

Migration v19 creates `dialogue_delivery_dispositions`, recording principal, turn, action, optional reason, acting device ID and timestamp. It is independent of `dialogue_turns.status` and `model_invocations.status`.

The pending-turn scan omits turns with a disposition for terminals that choose to stop tracking that historical request. Cognition's conversation-order guard blocks earlier `accepted` and any `processing` turn, but does not block on an earlier `indeterminate` turn: indeterminate is a terminal, audited outcome whose delivery status is unresolved, not an active Core execution lock. A later request receives a new requestId and is claimed in normal FIFO order once no earlier accepted/processing turn remains. The original request remains queryable; its status is still `indeterminate`, and its request response includes any optional disposition.

## Explicit non-semantics

`abandon_delivery` does not:
- cancel a running model/provider task;
- prove that the provider did not receive or execute the request;
- change the original turn or invocation to completed/failed;
- delete the user message or its audit history;
- create a replacement request or resend the original.

Satellite must obtain an explicit user action and explain these limits before calling the endpoint.
