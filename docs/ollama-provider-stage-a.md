# Ollama Provider — Stage A

## Scope

Stage A adds Ollama as a selectable local inference provider in Core. It does not enable cross-provider automatic routing or background growth scheduling; those remain later stages.

## Runtime endpoint

The initial approved endpoint is fixed to the user's Windows inference host:

- Base URL: http://192.168.0.232:11434/v1
- Model: qwen3.5:9b-q4_K_M
- Authentication: none
- Admin status probe: GET /api/version and GET /api/tags
- Chat: POST /v1/chat/completions

The endpoint is intentionally allowlisted in code. Do not expose an arbitrary URL field to Satellite or ordinary users. Keep Windows Firewall enabled and restrict TCP 11434 to the Unraid Core host.

## Core behavior

- Ollama is a dedicated Provider ID and adapter; cloud-provider HTTPS and API-key requirements remain unchanged.
- Local provider credentials are not stored in the encrypted API-key vault.
- Selecting the local model requires a successful health/model-list probe and an exact installed model name.
- OpenAI-compatible tool calls are normalized into Core's existing tool-call contract. Core remains the only tool executor; model-specific tool-call capability remains unverified until live integration acceptance.
- Core reasoning mode is mapped to Ollama's documented reasoning_effort field (none/medium).
- Streaming is text-only in this first release; tool execution continues through Core's existing non-streaming cognition loop.
- Missing usage values remain null; no estimated billing values are fabricated.
- Request/response sizes, timeout, abort, redirects and HTTP errors are bounded and classified.

## Database

Migration v30 extends the model selection and audit CHECK constraints to include ollama and qwen3.5:9b-q4_K_M, preserving existing selection and audit rows.

## Verification required before production selection

1. CI build and test suite pass.
2. Core container can reach the configured Windows endpoint from its own network namespace.
3. /api/version and /api/tags report the installed Qwen model.
4. A real Core chat request completes and is recorded as provider ollama.
5. A real tool-call request is validated and executed only by Core.
6. Concurrent SenseVoice and Qwen TTS operation remains stable on the RTX 3060.
7. Failure/timeout returns a bounded error without silently resubmitting to a cloud provider.

Do not change production model selection until these checks have been performed.
