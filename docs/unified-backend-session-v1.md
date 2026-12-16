# Unified Satellite Backend Session v1

## Purpose

The Web Satellite host uses one application-facing session contract for both Nestor and Core. Text input and finalized ASR speech enter the same selected session; the audio capture, wake-word, VAD, ASR and TTS pipeline remains owned by the Satellite.

## Backend selection

- `nestor` remains the default compatibility backend.
- `core` is an explicit opt-in selection.
- The selected mode is a non-secret browser preference stored as `guifen-satellite-backend-mode`.
- The Core pairing/device-management panel is mounted only in Core mode; Nestor mode does not make background Core identity requests.
- Switching modes reloads the page so the previous transport, delivery queue and callbacks are disposed before another backend starts.
- Switching is refused while a message is active/queued/uncertain/failed, while speech is playing or recording, or while autonomous listening is enabled.
- There is no automatic fallback between Core and Nestor. A Core failure never silently sends the same message to Nestor.

## Shared host contract

`BackendSessionController` exposes the host-level operations:

- connect/dispose
- enqueue user text
- enqueue finalized speech turns
- subscribe to a common delivery snapshot
- recover uncertain Core requests
- restore server-owned pending Core turns after page reload
- resolve/retry/skip legacy Nestor delivery states where supported

The implementation deliberately retains different delivery semantics underneath:

- Nestor uses the existing legacy single-flight FIFO because its current SDK does not expose request IDs.
- Core uses the correlated request-id manager, Core idempotency and authoritative request-status queries.

The shared host API does not pretend that Nestor has request correlation or that Core supports Nestor's wake-notification behavior.

## Core pairing

Core requires an authenticated device cookie with both `dialogue:read` and `dialogue:write`. If the selected Core backend is not paired, the Core management/pairing panel is opened. The panel is deliberately pairing-and-device-management only; the main page is the single text and speech conversation entry point. The Web client sends the Core D2 protocol v1 terminal metadata and its stable browser terminal ID. After successful pairing or device revocation, the panel notifies the host and the page reloads to dispose the stale session and initialize the selected backend with the new credential state. Pairing and credential issuance remain Core-owned.

## Safety

- Unknown Core request outcomes remain blocked and are queried using the original requestId.
- Startup recovery discovers pending turns from Core and rebuilds the original requestId/content in the local queue.
- Only an `accepted` turn with no model invocation may be resumed by posting the exact original requestId and content; Core enforces the original payload fingerprint.
- `processing` and `indeterminate` turns are queried only; neither is automatically resubmitted.
- A Core 404/not-found response or indeterminate turn is not proof that a request was never executed.
- Core is never silently replaced by Nestor after an error.
- A Core terminal failed request pauses the FIFO; the user can explicitly skip it. Core retry is intentionally unavailable until a safe same-request retry contract exists.
- The adapter does not send Memory scopes or fabricate unsupported wake notifications.
- Switching backend is a local selection only; it does not change Core credentials, permissions, Nestor configuration or production deployment.
