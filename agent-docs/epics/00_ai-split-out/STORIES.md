# Epic 00: AI split-out

Split AI training code out into a separate repository at `~/code/SwayTrace-AI`, carrying git history. Excise from SwayTrace.

**Findings Reference:** `findings/audit-2026-05.md` Part 1 ("AI inference path is a stub", "`ai_server.py` is abandoned v1"), Part 2 ("`ai/v1/checkpoints/` ≈ 123 MB").

**Scope of files to move:**
- `src/ai/` (entire directory)
- `ai_server.py`, `ai_ppo_server.py`
- `ai/` (entire directory, ~231 MB)
- `README_AI_TRAINING.md`
- `checkpoints/`, `runs/` (root, if they exist)

**Touch points in client code:**
- `src/InputController.ts:2` — `import { AIController } from './ai/AIController'`
- `src/Game.ts:41-42` — imports `AIController`, `TrainingBridge`
- `src/Game.ts:112-114, 154, 186-206, 263, 300, 336-379, 423-449, 563-583, 642-648, 666-670, 835-840` — `trainingEnabled` / `aiController` / `trainingBridge` / `handleAI*` branches

## Story 0.1 — Create SwayTrace-AI repo with git history

**As a** maintainer
**I want** the AI training code preserved at `~/code/SwayTrace-AI` with its commits intact
**So that** I can pick it back up later without losing context

### Acceptance Criteria
- [x] `~/code/SwayTrace-AI` exists and is a valid git repo
- [x] Contains files from the scope list above, with relative paths preserved (e.g., `src/ai/` becomes `src/ai/` in the new repo)
- [x] `git log` shows commits that touched any of those paths (filter-repo carries blame) — 4 commits preserved
- [x] A README at the new repo root explains it was split from SwayTrace and how to wire the training bridge back to the client

## Story 0.2 — Excise AI imports and runtime branches from SwayTrace

**As a** developer
**I want** all `trainingEnabled` / `AIController` / `TrainingBridge` references removed from SwayTrace
**So that** Game.ts shrinks and the build no longer depends on AI code

### Acceptance Criteria
- [x] `src/Game.ts` has no `import` from `./ai/`
- [x] All `trainingEnabled`, `aiController`, `trainingBridge`, `handleAIReset`, `handleAIStep` removed from Game.ts
- [x] `src/InputController.ts` no longer imports `AIController`; `InputType.AI` removed
- [x] `npm run build` passes
- [x] `npm test` shows no new regressions vs `test-baseline.md`

## Story 0.3 — Delete AI files from SwayTrace working tree

**As a** maintainer
**I want** all AI files physically removed from SwayTrace
**So that** the repo size drops and no one is confused by orphaned code

### Acceptance Criteria
- [x] `src/ai/` directory deleted
- [x] `ai_server.py`, `ai_ppo_server.py`, `ai/`, `README_AI_TRAINING.md`, `checkpoints/`, `runs/` deleted
- [x] Also deleted: `src/ui/TrainingOverlay.tsx` (only used to render training state)
- [x] `.gitignore` lines for `ai/checkpoints/`, `ai/runs/`, and the `ai/` + `!ai/*server.py` negation removed
- [x] `git status` clean after commit
- [x] Repo size reduction documented in NOTES.md

## Story 0.4 — Verify SwayTrace builds and tests cleanly

**As a** developer
**I want** to confirm SwayTrace runs end-to-end without AI
**So that** I know the excision didn't break anything

### Acceptance Criteria
- [x] `npm run build` passes
- [x] `npm test` shows same failure set as `test-baseline.md` (no new failures)
- [ ] Manual smoke check: dev server starts, page loads, you can drive a car _(deferred — owner to verify before merging)_
- [x] Bundle size measurement recorded in NOTES.md (pre vs post)
