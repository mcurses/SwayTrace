# Epic 01: cleanup-and-gates

Delete dead code, set up build/test/lint gates, flip TypeScript to strict.

**Findings Reference:** `findings/audit-2026-05.md` Part 2 (entire section).

## Story 1.1 — Delete dead root files

**As a** maintainer
**I want** dead utilities and backup files removed
**So that** the repo presents only live code

### Acceptance Criteria
- [ ] Deleted: `get-bounds.js`, `get-bounds.ts`, `serve-app.js`, `__preact.config.js.bak`
- [ ] Deleted: `legacy_data_backup/` directory
- [ ] Deleted: `tools/no-trackdata.sh`, `tools/prepare-data-shaping.sh` (and `tools/` if empty after)
- [ ] `npm run build` passes
- [ ] `npm test` shows no new regressions

## Story 1.2 — Asset hygiene and .gitignore

**As a** maintainer
**I want** the .gitignore correct and the bundle size auditable
**So that** future commits don't carry binary bloat

### Acceptance Criteria
- [ ] `.gitignore` adds: `/checkpoints/`, `/runs/`, `**/.DS_Store` (already partial — make complete)
- [ ] Any committed `.DS_Store` files removed from git index
- [ ] Asset audit recorded in NOTES.md (list every file in `src/assets/` ≥ 500 KB with size)
- [ ] Bundle size before/after recorded
- [ ] Note: PNG → webp conversion is **out of scope** for this story; just inventory

## Story 1.3 — Strip debug noise from hot paths

**As a** developer
**I want** no per-frame or per-message `console.log` calls
**So that** the server can run under load and the client doesn't slow down

### Acceptance Criteria
- [ ] `server.ts` — remove `console.log` lines at `:25, :26, :27, :31, :36, :43, :57, :67, :79, :84` (keep `console.error` for real errors)
- [ ] `Game.ts` — remove `console.log` calls in `setup()`, the performance-mode selector block, and game initialization paths
- [ ] Keep error logs (`console.error`, `console.warn`) — only strip `console.log`
- [ ] `npm run build` passes; `npm test` no regressions

## Story 1.4 — Add typecheck, lint, and prod webpack config

**As a** developer
**I want** standard npm scripts for typecheck / lint / prod build
**So that** the self-rate gate has something to enforce

### Acceptance Criteria
- [ ] `npm run typecheck` runs `tsc --noEmit` and exits 0 (errors are surfaced; this story does NOT fix them — that's Story 1.5)
- [ ] `npm run lint` runs ESLint with a minimal config (`@typescript-eslint/recommended`); exits 0 even if warnings exist (errors block)
- [ ] `npm run build:prod` runs webpack with `mode: 'production'`; bundle size recorded in NOTES.md
- [ ] `npm run serve` still works
- [ ] All four scripts documented in CLAUDE.md (already drafted)

## Story 1.5 — Flip tsconfig to strict and fix fallout

**As a** developer
**I want** TypeScript strict mode enabled
**So that** the next epics build on a real type system

### Acceptance Criteria
- [ ] `tsconfig.json` has `"strict": true`
- [ ] `npm run typecheck` exits 0
- [ ] Fixes use real types, not `any` or `@ts-ignore` (count `any` instances; should not increase materially)
- [ ] `npm test` shows no new regressions
- [ ] `npm run build` passes
- [ ] If fallout is huge (>50 errors), split into a follow-up story rather than a single massive commit
