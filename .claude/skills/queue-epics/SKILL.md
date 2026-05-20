---
name: queue-epics
description: Run one or more SwayTrace epics in order using the full epic-start → TDD → self-rate workflow.
argument-hint: <range-or-list>  e.g. 01-03 or 01,03,05
user-invocable: true
allowed-tools: Read, Glob, Grep, Write, Edit, Bash
---

# Queue Epics: $ARGUMENTS

Parse "$ARGUMENTS" as either a range (`01-03` → epics 01, 02, 03) or a comma-separated list (`01,03,05`). Look up each epic number in `agent-docs/EPICS.md` to resolve the folder name.

For each epic in order:

1. Run `/epic-start <folder-name>` — this checks prerequisites, reads source code, refines stories, and starts the TDD loop.
2. Execute the TDD loop: failing tests → implement → build passes → commit → check off ACs. Repeat per story.
3. Run `/self-rate` — build + typecheck + tests + audit + score.
4. If any dimension scored ≤ 2: stop, fix it, re-run `/self-rate`. Do not advance until all dimensions are ≥ 3.
5. If all dimensions ≥ 3: mark the epic ✅ Complete in `agent-docs/EPICS.md`, then proceed to the next epic in the queue.

When all epics in the queue are done, run `/sanity-check` across the completed batch. If any category is FAIL, fix it before reporting completion.

Then output a one-paragraph summary: epics completed, total tests, any dimensions that needed a fix cycle, and the sanity check verdict.
