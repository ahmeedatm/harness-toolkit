# harness-toolkit

A plugin and CLI (`htk`) that measures, traces, audits and benchmarks coding agents across Claude Code,
Codex, opencode and omp. Node >= 22.13, no dependencies, no build step.

## Using htk (without changing this repo)
Run `node bin/htk.mjs --help` for every command; add `--json` to parse the output. The procedures are in
`skills/*/SKILL.md`; installing the plugin in a harness is in `README.md`.

- Reading is safe: `sessions`, `report`, `audit`, `advise`. Always pass `--cwd` or a session id.
- Ask the user first: `export` and `score` (data leaves the machine), `bench` (costs money, runs agents with
  auto-approval, not sandboxed).
- `not sent: ...` is a privacy rule or a duplicate guard. Report it. Do not work around it, edit `exclude` or
  add `--force` unless the user asks.
- Never print the values of Langfuse keys, or write a user's Langfuse host or paths into this public repo.

## Verify
`npm test` must exit 0 before a task is done: done means the check passed, not that the code is written.
Do not pipe it (`npm test | tail` hides the exit status).

## Layout
- `src/adapters/`: one reader per harness, all returning the shape documented in `src/model.mjs`
- `src/metrics.mjs`, `src/pricing.mjs`: cost, time, quality signals
- `src/langfuse.mjs`: OTLP export and scores
- `src/audit.mjs`, `src/advise.mjs`, `src/bench.mjs`
- `skills/`, `hooks/`, `opencode/`, `omp/`: per-harness entry points

## Rules
- Change only what the task asks. Commit or push only when the user asks.
- MUST NOT add a runtime dependency: plugins are installed without `npm install`.
- MUST NOT report an unknown cost as 0, or a partial one as complete.
- MUST NOT send prompt, output or command content to Langfuse unless capture is enabled.
- Test fixtures are synthetic. Never commit real session logs.
- Do not fix `bench/tasks/fix-bug/repo`: its bug is the benchmark.
- Session formats are undocumented and change: check field names against a real log before editing an adapter.
