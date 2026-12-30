# harness-toolkit

A plugin and CLI (`htk`) that measures, traces, audits and benchmarks coding agents across Claude Code,
Codex, opencode and omp. Node >= 22.13, no dependencies, no build step.

## Verify
`npm test` must exit 0 before a task is done.

## Layout
- `src/adapters/`: one reader per harness, all returning the shape documented in `src/model.mjs`
- `src/metrics.mjs`, `src/pricing.mjs`: cost, time, quality signals
- `src/langfuse.mjs`: OTLP export and scores
- `src/audit.mjs`, `src/advise.mjs`, `src/bench.mjs`
- `skills/`, `hooks/`, `opencode/`, `omp/`: per-harness entry points

## Rules
- MUST NOT add a runtime dependency: plugins are installed without `npm install`.
- MUST NOT report an unknown cost as 0, or a partial one as complete.
- MUST NOT send prompt, output or command content to Langfuse unless capture is enabled.
- Test fixtures are synthetic. Never commit real session logs.
- Do not fix `bench/tasks/fix-bug/repo`: its bug is the benchmark.
- Session formats are undocumented and change: check field names against a real log before editing an adapter.
