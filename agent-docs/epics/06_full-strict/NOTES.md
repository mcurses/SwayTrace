# Notes — Epic 06: full-strict

## Why this epic is independent

The three strict flags can be fixed in isolation from the architectural refactors (E02-E04). It's a pure code-quality pass — no behavior change. The three stories can also run in parallel by file if it ever becomes urgent.

## Priority

Low. The deferred flags are explicit TODOs in tsconfig; the remaining strict flags caught one real bug already. This epic can run anytime — recommended after E03 or E04 when the codebase is structurally simpler (fewer touch points).

## Initial error counts (2026-05-20)

- TS7006 (implicit any): 56 — mostly `WebGLUtils.ts` and untyped lambda params
- Null-check family (TS18048 + TS2532 + TS18047 + TS2531 + TS2345 + TS2322): ~67 — many `?` chains needed
- TS2564 (property init): 48 — Game.ts class fields are biggest offender

Re-run `npm run typecheck` for current counts before starting each story.
