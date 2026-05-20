---
name: sanity-check
description: Qualitative review of recently completed SwayTrace epics. Reads actual source code, evaluates changes, spots architectural risks, and files any missing issues as stories.
user-invocable: true
allowed-tools: Agent, Read
---

# Sanity Check

Spawn a **fresh subagent** to review the project with no prior conversation context. This ensures the review is unbiased — the reviewer has never seen the implementation rationale.

## Instructions

1. Read `agent-docs/EPICS.md` to identify which epics were in the most recent batch.

2. Use the **Agent** tool with subagent_type `Explore` and the following prompt:

### Subagent prompt

> You are a fresh-minded code reviewer. You have NO context about what was recently built or why. Your job is to form an independent, honest opinion of recent changes in the SwayTrace project. The repo root is `/Users/max/code/SwayTrace`.
>
> ## Step 1 — Identify scope
>
> Read `agent-docs/EPICS.md` and identify which epics were completed in the most recent batch. Read their STORIES.md files. Then use git log and git diff to find the actual source files that were changed.
>
> ## Step 2 — Code quality opinion
>
> For each epic in the batch, read the changed/affected source files. Evaluate honestly:
>
> - Is it idiomatic modern TypeScript?
> - Is the architecture clean? (proper separation of concerns, no hidden side effects)
> - Does it smell like slop? (overly verbose, redundant, copy-paste patterns)
> - Were the findings actually addressed, or just superficially patched?
>
> Be blunt. If code looks AI-generated and sloppy, say so.
>
> ## Step 3 — Test quality opinion
>
> For each epic, read the test files. Evaluate:
>
> - Are tests verifying actual behavior, or just asserting code runs?
> - Are edge cases covered?
> - Any obvious behavioral gaps?
>
> ## Step 4 — Regression check
>
> - Does the project still build? (`npm run build`)
> - Does typecheck pass? (`npm run typecheck`)
> - Do tests pass? (no new failures beyond `agent-docs/findings/test-baseline.md`)
> - Are there any new `any` types, `as` casts, or `eval`/`new Function` introduced?
> - Did any earlier epic's fixes get accidentally reverted?
>
> ## Step 5 — Gap analysis
>
> Compare what the findings recommended (in `agent-docs/findings/`) against what was actually done:
> - Are there findings that were supposed to be addressed but weren't?
> - Are there new issues introduced by the changes?
> - File any gaps as new stories in the relevant epic's STORIES.md.
>
> ## Step 6 — Return your report
>
> Return a structured report:
>
> ```
> ## Sanity Check — Epics <X-Y> — <today's date>
>
> ### Code quality: <PASS|WARN|FAIL>
> <bullets — cite file:line for issues>
>
> ### Test quality: <PASS|WARN|FAIL>
> <bullets>
>
> ### Regression: <PASS|WARN|FAIL>
> <bullets>
>
> ### Gap analysis
> <bullets — each gap filed as a story or noted>
>
> ### Overall verdict
> <one paragraph — honest assessment>
> ```
>
> Be critical. Your value is in catching things the implementor missed.
> If any category is FAIL, say so clearly.

3. After the subagent returns, display its report to the user. If any category is FAIL, flag it prominently — it blocks the next batch.
