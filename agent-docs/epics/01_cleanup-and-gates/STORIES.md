# Epic 01: cleanup-and-gates

Delete dead code, set up build/test/lint gates, flip TypeScript to strict.

**Findings Reference:** `findings/audit-2026-05.md` Part 2 (entire section).

## Stories at a glance

| # | Story | Status |
|---|-------|--------|
| 1.1 | Delete dead root files | ✅ |
| 1.2 | Asset hygiene + .gitignore | ✅ |
| 1.3 | Strip debug noise from hot paths | ✅ |
| 1.4 | Add typecheck, lint, prod webpack | ✅ |
| 1.5 | Flip tsconfig strict | ✅ (3 flags deferred — see E06) |

## Story 1.1 — Delete dead root files

**As a** maintainer
**I want** dead utilities and backup files removed
**So that** the repo presents only live code

### Acceptance Criteria
- [x] Deleted: `get-bounds.js`, `get-bounds.ts`, `serve-app.js`, `__preact.config.js.bak`
- [x] Deleted: `legacy_data_backup/` directory
- [x] Deleted: `tools/no-trackdata.sh`, `tools/prepare-data-shaping.sh` (and `tools/` if empty after)
- [x] `npm run build` passes
- [x] `npm test` shows no new regressions

## Story 1.2 — Asset hygiene and .gitignore

**As a** maintainer
**I want** the .gitignore correct and the bundle size auditable
**So that** future commits don't carry binary bloat

### Acceptance Criteria
- [x] `.gitignore` audited — `**/.DS_Store` already covered; `/checkpoints/` and `/runs/` no longer needed (deleted in E00)
- [x] Stale `.DS_Store` files removed from disk; CopyWebpackPlugin now ignores `**/.DS_Store`
- [x] Asset audit recorded in NOTES.md (11 files ≥ 500 KB totalling ~30 MB)
- [x] Bundle size recorded — dev 19.2 MB, prod 4.1 MB
- [x] Note: PNG → webp conversion is **out of scope** for this story; just inventory

## Story 1.3 — Strip debug noise from hot paths

**As a** developer
**I want** no per-frame or per-message `console.log` calls
**So that** the server can run under load and the client doesn't slow down

### Acceptance Criteria
- [x] `server.ts` — 9 `console.log` lines removed (kept only the "Listening on port 3000" startup log)
- [x] `Game.ts` — 4 `console.log` calls removed (setup, player-add, createTrackFromBestLap)
- [x] Kept `console.error` / `console.warn` for real errors
- [x] `npm run build` passes; `npm test` no regressions

## Story 1.4 — Add typecheck, lint, and prod webpack config

**As a** developer
**I want** standard npm scripts for typecheck / lint / prod build
**So that** the self-rate gate has something to enforce

### Acceptance Criteria
- [x] `npm run typecheck` runs `tsc --noEmit` and exits 0
- [x] `npm run lint` runs ESLint with a minimal config; exits 0; catches `eval` / `new Function` / `debugger`
- [x] `npm run build:prod` runs webpack with `mode: 'production'`; 4.1 MB bundle (vs 19.2 MB dev — 78% reduction)
- [x] `npm run serve` still works (webpack-dev-server config unchanged)
- [x] All four scripts documented in CLAUDE.md

## Story 1.5 — Flip tsconfig to strict and fix fallout

**As a** developer
**I want** TypeScript strict mode enabled
**So that** the next epics build on a real type system

### Acceptance Criteria
- [x] `tsconfig.json` has `"strict": true`
- [x] `npm run typecheck` exits 0
- [x] Fixes use real types, not `any` or `@ts-ignore`
- [x] `npm test` shows no new regressions
- [x] `npm run build` passes
- [x] If fallout is huge (>50 errors), split into a follow-up story rather than a single massive commit

### Outcome (2026-05-20)

Flipping `strict: true` surfaced **160 errors**. The story's own escape valve applies. Three flags are explicitly deferred with TODOs pointing to follow-up epic **E06: full-strict** (see EPICS.md):

- `noImplicitAny: false` — 56 errors (TS7006)
- `strictNullChecks: false` — 67 errors (TS18048, TS2532, TS18047, TS2531, TS2345, TS2322)
- `strictPropertyInitialization: false` — 48 errors (TS2564)

The flags that remain active (`alwaysStrict`, `strictBindCallApply`, `strictFunctionTypes`, `useUnknownInCatchVariables`) caught one real bug — `Serializer.ts:85` was accessing `.message` on a catch variable that's now correctly `unknown`. Fixed.
