# Web Satellite ↔ Core End-to-End Acceptance v1

Status: test plan only. No production pairing, deployment, image publication, or migration is performed by this document.

## Preconditions

- The Core D2 Web terminal-identity implementation is present in the deployed Core image.
- The Satellite unified-session and D2 pairing changes are present in the deployed Satellite image.
- Both services are reachable through the existing same-origin HTTPS route.
- A Core administrator has created a short-lived, one-time pairing code for the intended principal and an administrator-approved device name.
- The pairing code is entered only into the pairing UI. Never paste it into chat, tickets, screenshots, shell history, or logs.

## Acceptance sequence

1. Open the Satellite page and select Core as the backend. Nestor remains the default unless explicitly changed.
2. Confirm the Core panel reports the browser as unpaired and displays the stable Web terminal ID.
3. Enter the one-time pairing code. Confirm the Core panel reports the administrator-approved device name and only the scopes granted by Core.
4. Confirm the page reinitializes the selected Core session after pairing; the main conversation input becomes available without a manual refresh.
5. Send a short text message through the main page. Confirm exactly one Core turn is created and its assistant reply appears in the main conversation UI.
6. Submit one finalized ASR utterance. Confirm it enters the same Core conversation path; do not use the pairing panel as a second chat surface.
7. Refresh the page with no pending work. Confirm the HttpOnly device credential still authenticates the browser and the stable terminal ID remains unchanged.
8. In a controlled test, create a pending Core request, refresh the page, and confirm Satellite restores the same original requestId and content from Core without creating a new request. Complete the original request and verify the FIFO advances exactly once.
9. Repeat with Core restarting while a request is accepted but before model invocation; verify the exact original requestId/content resumes and the model is called once.
10. Repeat with a request already in `processing` or `indeterminate`; verify Satellite only queries status and never POSTs it again. Keep the queue blocked while the outcome remains unknown.
11. Revoke the device from the Core panel. Confirm the host session is reinitialized into an unpaired state and the main input is no longer able to submit to Core.
12. Re-pair only with a newly issued valid code if another test is needed. Confirm the Core audit/device view shows the new credential lifecycle and does not silently reuse the revoked Core device ID.
13. Switch explicitly back to Nestor and verify its legacy path remains unchanged. Do not expect Core request-id guarantees from Nestor.

## Safety and failure cases

- An active, unexpired duplicate terminal ID must return `DEVICE_TERMINAL_ALREADY_PAIRED`; the pairing code must remain unconsumed. Revoke the old device before retrying.
- A network failure after submitting a dialogue request must not trigger automatic resubmission. Query the original request ID and keep the queue blocked while the outcome remains unknown.
- A Core 404/not-found result is unknown, not proof that the request was never executed.
- A device with dialogue-only scopes must not gain Memory, camera, microphone, location, MCP, file, code, or system-operation permissions through the pairing metadata.
- Core failure must never silently fall back to Nestor or dual-send a message.
- Revocation must invalidate the Core credential; clearing browser storage alone is not device revocation.

## Pass criteria

The same browser terminal identity is recorded by Core; Core owns authentication and authorization; the main page is the only conversation UI; text and finalized speech use the selected backend session; Nestor remains independently usable; unknown outcomes and revocation fail closed.
