---
name: patch
description: Apply a small, epicless change to the SwayTrace repo. Adds a row to PATCHES.md, does the work, commits, and updates the row with the commit hash.
argument-hint: <description>  e.g. fix HUD font size on mobile
user-invocable: true
allowed-tools: Read, Glob, Grep, Write, Edit, Bash
---

# Patch: $ARGUMENTS

You are making a small, tracked change. No stories, no NOTES.md, no self-rate gate. Just do the work cleanly.

## Step 1 — Assign patch number

Read `agent-docs/PATCHES.md`. Find the highest existing patch number (e.g. P003). The new patch is the next number (P004). If the table is empty, start at P001.

Add a WIP row:

```
| P004 | $ARGUMENTS | WIP | — |
```

## Step 2 — Do the work

Implement the change. Follow the same conventions as epic work:
- TypeScript strict
- `npm run build` must pass
- `npm run typecheck` must pass
- `npm test` must not regress beyond the baseline

## Step 3 — Commit

Commit with the standard convention:
- Bug fix: `fix: <summary>`
- Small feature: `feat: <summary>`
- Maintenance: `chore: <summary>`

## Step 4 — Update PATCHES.md

Change status to `Done` and fill in the short commit hash.

```
| P004 | $ARGUMENTS | Done | abc1234 |
```

## Escalation rule

If the change turns out to need more than ~3 commits, stop. Promote to a proper epic instead.
