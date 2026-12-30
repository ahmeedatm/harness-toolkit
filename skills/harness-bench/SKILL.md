---
name: harness-bench
description: Benchmark agents or harness changes on a repeatable task and compare pass rate, cost and time. Use when the user wants to compare models or harnesses, or to prove that an AGENTS.md, skill or hook change helps.
---

# Harness benchmark

`HTK` below is `node <this skill's directory>/../../bin/htk.mjs`.

A task is a directory with `task.json` (`prompt`, `verify`, optional `protected` files and `timeoutSec`) and `repo/`, the starting files. A variant is a directory of harness files copied over `repo/`.

1. Write the task so that `verify` fails before the work and passes only if it is done. List the tests in `protected`.
2. State the number of real agent runs (agents × (variants + 1) × reps) and get the user's go-ahead: they cost money and run with auto-approved permissions.
3. `HTK bench <task> --agent claude:haiku --variant <dir> --reps 3 --out results.json`
4. Fewer than about 5 runs per cell is anecdote, not a result: say so.
