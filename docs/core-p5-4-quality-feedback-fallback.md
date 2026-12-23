# Core P5.4 — Reviewed Quality Feedback & Safe Fallback Policy

Status: policy engine implemented as an offline, deterministic advisory. It does not change the active provider/model and does not authorize retries or automatic routing changes.

## Mature-project review

P5.4 continues the P5 research already recorded for LiteLLM Router reliability, Promptfoo evaluation, and Langfuse experiment concepts:

- LiteLLM separates candidate filtering, retry/fallback and cooldown. Core keeps a single policy authority and does not retry indeterminate requests or silently cross providers.
- Promptfoo separates execution results from evaluation. Core consumes completed run records with human scores; it does not use LLM-as-judge.
- Langfuse experiment comparisons require compatible datasets. Core requires exact benchmark ID/version/SHA and prompt-policy/tool-mocking context compatibility.

Core does not add these projects as runtime dependencies or export private conversation data.

## Evidence requirements

- At least two independent, completed, human-reviewed 100-case runs per model.
- Each run must pass the existing run-record validator.
- Runs within each model group must use the same provider/model, benchmark ID/version/SHA, prompt-policy version and tool-mocking mode.
- Incumbent and candidate must use the same provider and matching benchmark/prompt/tool context. Cross-provider fallback is forbidden in this policy.
- The input contains run-record metadata and reviewed scores, not raw answers or private user dialogue.
- Missing, malformed, failed, unreviewed, mismatched or insufficient evidence results in a hold/error, never an inferred score.

## Conservative decision policy

The default advisory policy is relative to the incumbent:

- require at least two independent runs per model;
- reject if candidate mean overall score regresses by more than 0.10;
- reject if any category mean regresses by more than 0.25;
- reject if mean hard-fail count increases at all;
- otherwise mark the candidate eligible for **manual** fallback consideration.

These are conservative engineering guardrails, not statistically calibrated confidence intervals. The result is labelled limited evidence. Cost and latency do not override quality or hard-fail regressions. A candidate being eligible is not a claim that it is objectively better.

## Safe fallback boundary

- This module evaluates reviewed evidence only; it does not call providers.
- It never changes the current model, routing settings, budget settings or credentials.
- It never retries a request. Timeout/indeterminate outcomes must not be resubmitted automatically.
- It never switches providers. A later live fallback integration must separately verify adapter capability, credentials, budget, task/tool requirements and explicit admin policy.
- Even a passing candidate requires explicit operator approval and a separate controlled rollout. P5.4 does not enable automatic fallback.

## API

`assessModelQualityFallback({ incumbentRuns, candidateRuns, policy? })` returns:
- `hold_insufficient_evidence` when either model has fewer than two reviewed runs;
- `reject_quality_regression` with machine-readable reason codes on a policy breach;
- `eligible_for_manual_fallback` when the relative guardrails pass.

Every result includes `automaticSwitchPerformed: false`.

## Verification

CI uses synthetic, deterministic run records to test validation and policy decisions. Synthetic records are test fixtures only and must never be presented as a live model benchmark.
