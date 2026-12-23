# Core P5.2 — Verified Model Capability & Pricing Catalog

Status: implementation slice for P5.2. This document describes the source-backed registry and its current limits; it does not claim multi-provider automatic routing is enabled.

## Design adopted from mature projects

- LiteLLM Model Cost Map: borrow the idea that model capability, context limits and cost metadata belong in one queryable model record. Core does not download an unreviewed remote map at runtime; the shipped registry is pinned, reviewed and versioned.
- Promptfoo: keep provider/model evaluation inputs explicit and reproducible; catalog eligibility is a deterministic precondition, not a quality score.
- Langfuse: keep model metadata, experiment results and production traces separate. Catalog evidence is not a substitute for measured model quality.

No external runtime or dependency is added. Core's SQLite remains authoritative for user configuration and invocation audit; this versioned registry is immutable application metadata.

## Registry contract

Each entry carries provider/model identity and lifecycle status; context and output limits (nullable when not verified); explicit capability flags; capability evidence source, verification time and expiry; pricing currency, plan ID, source, verification time and expiry; and price rates in integer micro-CNY per million tokens where supported.

Candidate filtering fails closed. A model is eligible only when its capability and pricing evidence are both verified and current, its lifecycle status is available, required capabilities are present, context constraints pass, and worst-case input/output price limits pass.

The registry currently has source-backed evidence only for DeepSeek Flash and V4 Pro. OpenAI and Gemini remain manually selectable through the existing administrator flow, but their model-specific capabilities, context limits and prices are marked unknown and they are excluded from automatic routing. No guessed metadata is exposed as verified.

## DeepSeek evidence checked 2026-12-23

Official source: https://api-docs.deepseek.com/zh-cn/quick_start/pricing/

- deepseek-flash maps to DeepSeek-V4.1-Flash-1214; deepseek-v4-pro maps to DeepSeek-V4-Pro-0813.
- Both list 1M context, 384K maximum output, reasoning modes and Tool Calls.
- Flash supports image understanding; Pro does not.
- CNY per million tokens:
  - Flash: cache hit 0.02/0.04, cache miss 1/2, output 4/8 (idle/peak).
  - Pro: cache hit 0.15/0.30, cache miss 4.5/9, output 13.5/27 (idle/peak).
- Peak hours are Beijing weekdays 09:00–12:00 and 14:00–18:00, excluding Chinese public holidays. The existing estimator intentionally reports a range for weekday peak windows because it does not yet include an authoritative holiday calendar.

Evidence expires after seven days in this release. Expired evidence removes the model from automatic candidate selection until the registry is reviewed and refreshed. The cost estimator stops pricing calls with an expired snapshot, and the hard-budget guard blocks before dispatch rather than trusting stale rates. It does not prevent the administrator from explicitly selecting a configured provider/model when hard budget protection is off.

## Boundaries

- The registry is a reviewed snapshot, not a live pricing API.
- No exchange-rate conversion is performed.
- No OpenAI/Gemini candidate is eligible until official model-specific capability and pricing evidence is added.
- Price evidence does not prove answer quality; P5.3 evaluates quality separately.
- No automatic cross-provider fallback, retry of indeterminate requests, live paid evaluation or production deployment is introduced.
