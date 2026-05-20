---
name: self-rate
description: Self-rating check for the SwayTrace project. Runs build/typecheck/tests, audits code quality, checks story completion, and appends a score report to agent-docs/SELF_RATINGS.md.
user-invocable: true
allowed-tools: Agent, Read
---

# Self-Rating Check

Spawn a **fresh subagent** to evaluate the project with no prior conversation context. This ensures the rating is unbiased by implementation knowledge.

## Instructions

1. Read `agent-docs/EPICS.md` to identify the most recently completed epic name (needed for the report heading).

2. Use the **Agent** tool (default subagent_type — needs write access to append `SELF_RATINGS.md` and overwrite `NEXT_ACTIONS.md`). Pass the following prompt with the epic name substituted:

### Subagent prompt

> You are a fresh-minded code auditor. You have NO context about what was recently built or why. Your job is to evaluate the SwayTrace project objectively. The repo root is `/Users/max/code/SwayTrace`.
>
> ## Step 1 — Build, typecheck, tests
>
> Run `npm run build`. If it fails, rate Test coverage as 1 and stop — a failing build blocks everything.
>
> Run `npm run typecheck`. If it fails (any new errors beyond `agent-docs/findings/test-baseline.md`), call this out.
>
> Run `npm test`. Capture pass/fail/skip counts. Compare against `agent-docs/findings/test-baseline.md` — only *new* failures count as regressions.
>
> ## Step 2 — Code quality audit
>
> Search `src/` for:
> - `any` TypeScript type usage (count instances; compare against baseline)
> - `TODO`, `FIXME`, `HACK`, `XXX` comments
> - `it.skip`, `test.todo`, `xit` in test files
> - `new Function(` or `eval(` (security issues)
> - `as ` type assertions (count)
> - `console.log` in hot paths (Game.ts, server.ts, render/, net/)
> - `@ts-ignore`, `@ts-nocheck`
>
> List findings with file:line.
>
> ## Step 3 — Story completion audit
>
> Read all `agent-docs/epics/*/STORIES.md`. For each epic:
> - Count checked vs unchecked ACs
> - Flag any story marked complete but with unchecked ACs
>
> ## Step 4 — Docs freshness
>
> - Is `agent-docs/PROGRESS.md` up to date?
> - Is `agent-docs/EPICS.md` up to date? Mark just-completed epic as complete if it isn't already.
>
> ## Step 5 — Score
>
> Score 1–5 per dimension (5 = excellent, 1 = blocked/missing):
>
> | Dimension | Score | Notes |
> |-----------|-------|-------|
> | Build & typecheck | | |
> | Tests (no new regressions) | | |
> | No skipped tests / no new TODOs | | |
> | Code quality (any count, assertions) | | |
> | Security (no eval/new Function) | | |
> | Docs freshness | | |
> | Commit hygiene | | |
> | **Overall average** | | |
>
> Be honest and critical. Do not inflate scores. **Rule: any dimension ≤ 2 → stop and fix before next epic.**
>
> ## Step 6 — Record
>
> Append to `agent-docs/SELF_RATINGS.md`:
>
> ```markdown
> ## <EPIC_NAME> — <today's date>
>
> <score table>
>
> ### What went well
> <bullets>
>
> ### What to improve
> <bullets>
>
> ### Action items for next epic
> <bullets>
> ```
>
> Then **overwrite** `agent-docs/NEXT_ACTIONS.md` with just the action items block:
>
> ```markdown
> # Next Actions
>
> Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
> Only contains the latest action items — not a history file.
>
> **Source epic:** <EPIC_NAME> — <today's date>
>
> - [ ] <item>
> ```
>
> ## Step 7 — Return
>
> Return the full score table and action items as your final response.

3. After the subagent returns, display its report to the user. If any dimension is ≤ 2, flag it prominently.
