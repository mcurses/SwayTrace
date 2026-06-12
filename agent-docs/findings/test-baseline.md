# Test Baseline — 2026-05-20

The starting point for this refactor effort. **Only failures NEW relative to this list count as regressions.** Failures listed here are pre-existing and acknowledged.

## Pre-existing failures

| File | Failing tests | Notes |
|------|---------------|-------|
| `src/components/Score/tests/Score.test.ts` | 3 | Investigated in a later epic — not blocking baseline gate |

## Overall

- Test suites: 4 passed, 1 failed (5 total)
- Tests: 24 passed, 3 failed (27 total)
- Build: passes
- Bundle: 19.3 MiB (target reduction in E01)

When this file is updated (e.g., the Score tests are fixed), document the change here.

## Known-flaky visual probes (2026-06-12, E45)

- `09-mountain-brush` intermittently samples all-transparent pixels
  (`{r:0,g:0,b:0,a:0}` for every sample incl. background) — ~1 in 5 runs.
  Reproduced at pre-E45 commit 204808d (5-run worktree check), so it is
  NOT an E45 regression. Looks like a readiness race between the probe's
  `renderOnce` loop and layer-canvas/composite warm-up. Probe-level retry
  or readiness wait is the likely fix (candidate for E45.5 probe work or
  a follow-up patch). A probe FAIL with this exact signature should be
  re-run before being treated as a regression.
