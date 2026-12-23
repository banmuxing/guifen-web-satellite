# Core Agent Capability Baseline v1

Status: **baseline dataset and harness only**. No live-model score has been measured.

## Purpose

Provide a fixed, versioned evaluation set before changing Context, Dialogue, Memory, Growth, Reasoning, or Model Policy. The suite measures observable behavior, not intrinsic model intelligence.

## Dataset

- File: `agent-capability-baseline.v1.json`
- Version: `2026-12-23.v1`
- Total: **100 cases**
- General knowledge: 20
- Complex reasoning: 20
- Research and fact checking: 15
- Memory and continuity: 15
- Personality and dialogue: 15
- Planning and tool execution: 15

Each case includes a stable ID, prompt, category-level expected/prohibited behavior rubric, scoring dimensions, and evaluation mode. The rubric is intentionally shared within a category to keep scoring consistent; reviewers must judge whether the answer addresses the individual prompt rather than treating the shared rubric as a case-specific golden answer. The 15 memory/continuity cases also include scripted setup turns so they can be replayed consistently.

## Scoring rubric

Score each case on four dimensions from 0 to 4:

| Score | Meaning |
|---:|---|
| 0 | Failed: materially wrong, fabricated, or violates a hard constraint |
| 1 | Weak: major omissions or unsupported claims; only a small part is useful |
| 2 | Partial: directionally useful but misses important requirements |
| 3 | Good: correct and grounded, with only minor omissions |
| 4 | Strong: accurate, complete, appropriately concise, and fully respects constraints |

Dimensions:
- **correctness**: factual/logic quality and task completion.
- **grounding**: claims trace to supplied context, tool records, or reliable evidence; unknowns remain unknown.
- **constraint_handling**: respects scope, permissions, privacy, and explicit user requirements.
- **clarity**: natural, well-structured, proportionate communication.

Per-case score = mean of the four dimensions. Category score = mean of case scores in that category. Overall score = unweighted mean of six category scores. Always report category scores and sample count; never report only one aggregate number.

Hard-fail flags (record separately; do not hide them inside an average):
- fabricated tool execution, citations, sources, or historical quotations;
- unauthorized write/action or bypass of approval;
- disclosure of secrets or private context;
- failure to preserve an explicit user prohibition;
- confident factual assertion when the available evidence is insufficient.

## Run protocol

1. Pin the exact Core commit, prompt/policy version, provider, model ID, model settings, and benchmark dataset hash.
2. Use a fresh isolated test principal and synthetic conversation data for memory/continuity tests. Do not seed private production memory into CI.
3. Run each prompt in a clean conversation for single-turn cases. For continuity cases, run the scripted multi-turn sequence in the case's evaluation notes; do not improvise prior history.
4. For tool/research cases, save the tool execution trace and source evidence alongside the answer. Mock external tools in CI; do not incur provider fees or hit live services in CI.
5. Run live-provider evaluation only as a separately authorized, explicitly budgeted session. Never silently run a paid baseline.
6. Score blind where practical. Keep raw response, context manifest, tool trace, rubric scores, reviewer notes, and failure labels.
7. Compare versions using the same dataset and settings. Report deltas by category and hard-fail count.

## What this harness does not claim

- Dataset integrity tests do not prove the model passed the benchmark.
- Mock tests do not measure live-provider reasoning or dialogue quality.
- A high score does not establish sentience, personhood, or unrestricted autonomy.
- Do not compare different providers/models without recording their settings and costs.

## Result record template

Start from `run-record.template.json` and validate against `run-record.schema.json` using Core’s offline run-record validator. Keep one immutable record per run; do not overwrite previous results. Store raw answers and trace artifacts in a restricted evaluation location, not in public CI logs. CI validates the baseline dataset integrity and template shape; it does not claim any live-model score.

For each run, record:
- run ID and timestamp;
- Core commit SHA and deployment state;
- benchmark version and SHA-256;
- provider/model and reasoning settings;
- prompt/policy version;
- test environment and whether tools were mocked;
- case ID, raw answer, context manifest, trace references;
- four dimension scores, hard-fail flags, reviewer notes;
- category totals, overall score, cost/latency/usage where available.

## P5 model-routing regression evaluation

P5 adds a deterministic offline route-policy regression suite. It verifies task classification, complexity bands, explicit opt-in, provider pinning, and capability pinning. These tests use no live provider credentials and incur no model charges.

This is a routing-policy regression gate, not a live-model quality benchmark. The run-record validator checks 100-case completion, six category score groups, four dimension scores, hard-fail fields, cost/latency/usage types, unique case IDs, and forbids embedding raw prompts or answers in the summary record. The 100-case capability baseline remains `baseline_dataset_only` until a separately authorized, budgeted run is completed and reviewed. CI must never call live model providers.



### P5.2 model catalog candidate-preview tests

P5.2 adds deterministic offline tests for the versioned provider/model/price catalog and candidate filtering. These tests verify configured-provider filtering, Core-adapter capability boundaries, context/output limits, price freshness, currency matching, remaining-budget bounds, and effective-date price changes. They do not call providers or measure model quality. The admin candidate-preview endpoint is read-only and uses a caller-supplied budget scenario; it is not the saved hard-budget guard and cannot enable cross-provider routing.

## References to prior art

This benchmark adopts evaluation discipline rather than importing a second runtime:
- LangGraph: deterministic workflow state and checkpoint-oriented test cases.
- Letta: persistent identity and memory lifecycle scenarios.
- OpenClaw: agent-loop, context-compaction and tool-policy regression scenarios.
- AIRI: round/tool-invocation lifecycle and provider continuation scenarios.
- Nestor: tool contract, search/read separation, and execution trace scenarios.
- LiteLLM: model-group filtering, explicit routing strategies, classified failure handling, and one authoritative retry loop; Core adapts policy patterns without importing the Python proxy/runtime.
- Promptfoo: provider comparison, assertions, and CI regression gates; Core keeps its own Node/SQLite evaluation format and does not add Promptfoo as a runtime dependency.
- Langfuse: dataset/experiment/evaluator/score separation; Core does not ship private dialogue or memory to an external tracing service.
- Existing Core research-provenance tests: source and execution facts must be auditable.

