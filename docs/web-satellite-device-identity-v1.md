# Web Satellite Device Identity v1

Status: implemented on `feature/satellite-device-identity-v1`; depends on the Core D2 Web pairing contract.

## Purpose

The browser terminal has a stable, non-secret identity that Core can associate with its device credential. Core remains the only authority for pairing, authentication, scopes, expiry, revocation, and audit. The browser's terminal ID is an identifier, never an authentication credential.

## Pair request

The Web client sends `POST /core/v1/pair` through the existing same-origin `/core/` proxy with:

- `protocolVersion: 1`
- `terminalId: guifen-web-<UUIDv4>`
- `terminalType: web`
- `platform: browser`
- `capabilities: ["dialogue"]`
- `pairingCode`

The browser reuses the ID stored under `guifen-web-satellite-device-id` in local storage. It does not send a client-selected device name. Core uses the administrator-approved name and scopes bound to the one-time pairing code.

The declared capability list is descriptive metadata only. It does not grant device scopes or permissions. This Web flow requests no Memory, camera, microphone, location, MCP, file, code, or system-operation scope.

## Lifecycle and recovery

- Refreshing the page or restarting the browser profile preserves the terminal ID while local storage remains intact.
- Clearing site data or using another browser profile creates a different terminal ID. The old Core device record is not automatically revoked.
- If Core reports `DEVICE_TERMINAL_ALREADY_PAIRED`, the same principal already has an active, unexpired credential for that terminal ID. The conflict does not consume the pairing code. Revoke the old device through Core administration, then retry with the still-valid pairing code.
- A successful pair establishes the existing Core-managed HttpOnly/Secure cookie. The cookie/token, not the terminal ID, authenticates subsequent requests.
- Core device revocation invalidates the credential. Satellite does not attempt to override or locally simulate Core revocation.

## Compatibility

This implementation uses protocol version 1 and the Core-defined Web terminal ID format. It does not merge Core implementation code into Satellite, change the Nestor transport, or introduce another identity authority. Other terminal types require their own explicitly defined protocol and secure credential storage.
