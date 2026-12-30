---
name: harness-audit
description: Audit a repository's agent harness and propose improvements, using both the repo files and past agent sessions. Use when the user asks to audit, review or improve a harness, AGENTS.md or CLAUDE.md, or when agents keep failing, drifting or claiming done too early.
---

# Harness audit

`HTK` below is `node <this skill's directory>/../../bin/htk.mjs`.

1. Run `HTK advise <repo> --json`. It returns behaviour observed in past sessions (`runtime`) and missing harness pieces (`static`).
2. Read the instruction files and verification scripts yourself. The checks are heuristics: drop false positives and say why.
3. Run the documented verification command, if it is safe to, and report whether it passes.
4. Report at most 3 changes, ranked. Runtime evidence outranks a missing file. For each: the evidence, the exact edit, how to tell it worked (`HTK bench` or a metric from `HTK sessions`).
5. Edit files only after the user agrees. `HTK init <repo>` creates missing files without overwriting.
