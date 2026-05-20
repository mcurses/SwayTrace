---
name: epic-start
description: Bootstrap an epic for the SwayTrace repo. Checks prerequisites, reads relevant source code, refines stories if needed, then starts the TDD implementation loop.
argument-hint: <epic-folder-name>  e.g. 02_extract-network-controller
user-invocable: true
allowed-tools: Read, Glob, Grep, Write, Edit, Bash
---

# Epic Start: $ARGUMENTS

You are bootstrapping epic "$ARGUMENTS" for SwayTrace. Follow the workflow strictly.

## Step 1 — Check prerequisites and fix outstanding action items

Read `agent-docs/EPICS.md`. Find the epic and check its prerequisites are marked complete. If not, stop and tell the user which epics need to finish first.

Read `agent-docs/NEXT_ACTIONS.md`. **Execute every unchecked item (`- [ ]`) before continuing.** These are mandatory fixes left over from the previous self-rate — do not skip them. Mark each item as `- [x]` once done. Only proceed to Step 2 after all action items are resolved.

## Step 2 — Read existing scaffold

Read `agent-docs/epics/$ARGUMENTS/STORIES.md` and `agent-docs/epics/$ARGUMENTS/NOTES.md`. These were pre-created from findings or a prior planning session.

If stories need refinement based on current code state, update them now. If new stories are needed, add them.

## Step 3 — Read current source code

Read the source files referenced in the stories' "Findings Reference" sections. Also read any relevant findings from `agent-docs/findings/`. Understand the current state — earlier epics may have changed things.

Update NOTES.md with any new observations.

## Step 4 — Refine stories if needed

Review each story in STORIES.md:
- Are the ACs still accurate given current code?
- Are there additional stories needed?
- Are any stories now unnecessary (already fixed by earlier epics)?

Update STORIES.md accordingly.

## Step 5 — Register in PROGRESS.md

Update the epic's entry in `agent-docs/PROGRESS.md` to "In Progress" with today's date.

## Step 6 — Start TDD loop

For each story in order:
1. Write failing tests covering all ACs (use Jest). **Exception:** if the story is a pure code move with no behavior change, skip writing new tests — just keep the existing suite green. State this exception in the story's NOTES.
2. Run tests — confirm red (or, for code-move exceptions, confirm baseline green)
3. Implement minimum code to pass
4. Run `npm run build` and `npm run typecheck` — both must pass
5. Run `npm test` — must not regress beyond the baseline failure set documented in `agent-docs/findings/test-baseline.md`
6. `git commit -m "feat: <summary>"` (or `fix:` / `chore:` / `refactor:` as appropriate). **Commit frequently — each logical change is its own commit.**
7. Mark story ACs as checked
8. Move to next story

After all stories pass, run `/self-rate` and record results. Update PROGRESS.md to mark epic complete.
