---
name: session-eval
description: Evaluate how well an agent session went (cost, time, quality) and optionally trace and score it in Langfuse. Use when the user asks how much a session cost, how long it took, whether it was any good, or wants it sent to Langfuse.
---

# Session evaluation

`HTK` below is `node <this skill's directory>/../../bin/htk.mjs`.

1. `HTK sessions --cwd <repo>` to find it, then `HTK report <id> --json`.
2. Report cost, active time, tokens and the quality signals. An unknown cost stays unknown: never estimate a price.
   A verification result hidden by a pipe is unknown, not a success: rerun the check if it is safe.
3. To judge quality, score each dimension of [rubric.md](rubric.md) from 0 to 1 with one line of evidence. Judging your own running session is self-grading: say so.
4. Only when the user asks to send it: `HTK export <id> --scores`, then `HTK score <id> --name quality.correctness --value 0.8 --comment "..."`.
   Export sends metadata only, unless content capture is enabled.
   If it answers `not sent: ...`, tell the user why and stop: never work around it.
