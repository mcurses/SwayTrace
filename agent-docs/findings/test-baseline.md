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

## Visual probe baseline (recorded 2026-06-12, E45)

Full-suite run at pre-E45 commit 204808d: **11 pass, 8 fail**. The failing
set is pre-existing and identical at E45 HEAD (which adds probe 25 as a
new pass): `02/03/04/05/07` (trail probes crash with `undefined.map` —
probe-script rot, the page API they evaluate against has drifted),
`08-replay-trace` (flicker sub-check), `15-session-reload` (A2–A7), and
flaky `09-mountain-brush` / `14-ramp-leak` (each fails ~1 in 3–5 runs).
Only failures NEW relative to this set count as probe regressions.

### "All-transparent sample" flake — root cause (E45.5)

`09-mountain-brush`-style probes intermittently sample `{0,0,0,0}`
everywhere. Root cause found while building probe 25: before the
websocket connects, `game.net.socketId` is undefined →
`ensureLocalPlayer(undefined, …)` creates no local player →
`setLocalCarPose` no-ops → the camera tracks a car at the origin and
`samplePixelCompositeForLayer` computes an off-canvas pixel, where
`getImageData` returns zeros. Additionally the async E28 session pose
restore can yank the car once after `loadTrack`.

Probe-side fix (applied in `25-model-slicer.mjs`, candidate patch for
the older probes): `waitForFunction(() => !!agent.game.net?.socketId)`
before the render phase, and re-pin pose + camera every frame of the
sample loop.
