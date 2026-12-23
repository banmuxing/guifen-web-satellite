# Core P5.3 — Reproducible Evaluation Runner & Human Review

Status: first implementation slice. The runner, review ingestion and comparison workflow are implemented; no live-provider baseline has been run and no quality claim is made.

## Mature-project review

### Promptfoo

Reviewed the current MIT-licensed Promptfoo repository, its evaluator engine, result projection and execution tests.

Patterns adopted:
- separate dataset/test-case definitions from provider execution and grading;
- bounded provider-call scheduling, progress/result collection and deterministic output;
- preserve token, latency and cost metrics with each item;
- project/sanitize artifacts rather than dumping raw provider state into summary records.

Not adopted:
- no Promptfoo runtime dependency, provider plugin tree, hosted telemetry, red-team service or database;
- no automatic LLM-as-judge. Guifen's four-dimension human rubric and hard-fail review remain authoritative.

### Langfuse

Reviewed the MIT-licensed Langfuse JS/TS SDK ExperimentManager, RunnerContext, types and concurrency/experiment-ID tests. The main Langfuse repository reports NOASSERTION at the repository root because it contains separately licensed Enterprise Edition areas; Core does not copy its server code.

Patterns adopted:
- local, versioned dataset as the reproducible source of truth;
- task callback separated from item evaluators and run-level aggregation;
- bounded concurrency, per-item failure isolation and stable run identity;
- compare experiment runs only when their dataset identity is compatible.

No Langfuse SDK, server, external tracing, or private conversation export is added.

## Workflow

1. **Prepare** — pin Core commit, benchmark version and SHA-256, provider/model/settings, prompt policy, routing mode, deployment state, environment and tool-mocking state. Produce a run plan, response template and blank human-review template.
2. **Execute** — a caller-supplied Core execution adapter passes each case to the runner. The runner defaults to concurrency 1 (maximum 4), preserves case order, isolates individual failures and never retries a failed/indeterminate case. For scripted memory cases, the adapter receives the fixed setup turns. The adapter stores raw answers and context manifests in a private artifact location and returns references only.
3. **Review** — a human reviewer fills four integer scores (0–4) and hard-fail flags for every case. Empty review templates are deliberately not valid completed results.
4. **Finalize** — merge response references and human scores; verify all 100 case IDs and categories in dataset order, benchmark version/hash, category sample counts, aggregate scores and hard-fail counts. Incomplete or failed cases cannot produce a completed record.
5. **Compare** — compare two completed runs only when benchmark ID, version and SHA-256 match. Emit overall/category deltas, hard-fail delta, and comparable cost/latency deltas. This is descriptive comparison, not an automatic release gate.

## Commands

Run from the `core-service` directory after `npm run build`. The output directory must be an absolute path outside the repository and must not already exist; the CLI creates it with owner-only permissions.

Prepare an evaluation package (no model call is made):

```bash
npm run evaluation:prepare -- \
  --out-dir /mnt/user/appdata/guifen-evaluations/run-001 \
  --core-commit-sha <40-character-core-commit-sha> \
  --deployment-state isolated-test \
  --provider deepseek \
  --model-id deepseek-flash \
  --model-settings-json '{"temperature":0.2,"max_output_tokens":4096}' \
  --routing-policy-version p5.2 \
  --routing-mode disabled \
  --prompt-policy-version identity-v3-context-v2 \
  --tools-mocked true
```

The private directory contains:
- `run-plan.json`: pinned metadata and the full benchmark prompts/rubrics;
- `responses.json`: per-case execution status, artifact references, trace references, usage, cost and latency;
- `review.json`: blank score and hard-fail fields.

The `runEvaluationCases` API accepts a caller-supplied execution callback. It does not itself call a provider or know any API key. A live adapter must target an isolated evaluation Core, not the production database or production memory.

After filling the response references and human review:

```bash
npm run evaluation:finalize -- --dir /mnt/user/appdata/guifen-evaluations/run-001
npm run evaluation:compare -- \
  --baseline /mnt/user/appdata/guifen-evaluations/run-001/run-record.json \
  --candidate /mnt/user/appdata/guifen-evaluations/run-002/run-record.json \
  --out /mnt/user/appdata/guifen-evaluations/comparison-001-002.json
```

The final run record contains references and aggregate metrics, not prompt or answer bodies. The plan contains the benchmark prompts, so it must remain in the restricted evaluation directory. CLI-created files use mode 0600 and directories mode 0700. The CLI rejects credential-like keys in model settings; never put API keys, tokens, passwords or user-specific data in the run plan.

## Validation and safety boundaries

- CI uses deterministic fake executors only; it does not call DeepSeek, OpenAI, Gemini, live Research tools or external telemetry.
- The runner does not retry failed cases. A failed case remains visible and blocks completion.
- Human scores must be integers from 0 through 4. The validator checks exact dataset identity/order, per-category sample counts, score arithmetic, hard-fail counts and benchmark SHA-256.
- Cost summary is null if any case is unpriced or currencies differ; no implicit FX conversion is performed.
- Latency percentiles use only cases with recorded latency.
- No LLM-as-judge score is treated as a human score.
- No production deployment, production database access, live baseline run or paid API call is performed by this implementation.
- P5.4 will define quality feedback and regression thresholds only after real reviewed runs exist. No automatic model upgrade/downgrade is enabled here.

## Reviewed source references

- Promptfoo evaluator engine: https://github.com/promptfoo/promptfoo/blob/main/src/evaluator/engine.ts
- Promptfoo result sanitization/projection: https://github.com/promptfoo/promptfoo/blob/main/src/evaluator/resultProcessing.ts
- Promptfoo execution tests: https://github.com/promptfoo/promptfoo/blob/main/test/evaluator/execution.test.ts
- Langfuse JS experiment runner: https://github.com/langfuse/langfuse-js/blob/main/packages/client/src/experiment/ExperimentManager.ts
- Langfuse runner context: https://github.com/langfuse/langfuse-js/blob/main/packages/client/src/experiment/RunnerContext.ts
- Langfuse concurrency and run-ID tests: https://github.com/langfuse/langfuse-js/blob/main/tests/unit/ExperimentManager.test.ts
- Promptfoo license: MIT. Langfuse JS SDK license: MIT. Langfuse main repository root: NOASSERTION; Enterprise Edition subtrees are not reused.
