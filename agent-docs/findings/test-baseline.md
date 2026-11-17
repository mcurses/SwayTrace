# Test Baseline — 2026-05-20 (unit numbers refreshed 2026-11-17)

The starting point for this refactor effort. **Only failures NEW relative to this list count as regressions.** Failures listed here are pre-existing and acknowledged.

## Pre-existing failures

| File | Failing tests | Notes |
|------|---------------|-------|
| `src/components/Score/tests/Score.test.ts` | 3 | Marked `it.failing` on 2026-11-17 (P135), so `npm test` is green (1179/1179 as of the epic 64 audit) and CI can gate on it. Test and `Score.update` disagree on the angle convention; owner decides which is right. |

## Overall (re-run 2026-11-17, after epic 65)

- Test suites: 162 passed (162 total)
- Tests: 1235 passed (1235 total); the 3 Score tests above are `it.failing` and count as passed
- Known flake: `src/editor/__tests__/editorDraft.test.ts` "writes {trackId, savedAt, bundle}" fails about
  one run in three (the expected bundle's `createdAt` is stamped a millisecond after the stored one).
  Not a regression; seen during epic 65, older than it.
- Typecheck (`tsc --noEmit`): clean
- Lint: 0 errors, 27 warnings (all unused `eslint-disable` directives)
- Build: passes (bundle.js 13.2 MiB dev build, three.js vendor chunk 5.51 MiB)

First run after the October 2026 dependency bump (2026-11-17, before P135): 98 suites, 674 tests, 3 failing in the Score file.

Original baseline (2026-05-20): 5 suites, 27 tests, 3 failing in the same file.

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

## Running probes — operational gotchas (recorded 2026-06-25, E49)

**Run shadow/ramp probes INDIVIDUALLY, not via the full suite, when judging
a regression.** `node scripts/visual-probe.mjs <full-basename>` (exact name,
e.g. `27-ramp-car-zorder` — the filter is an exact `includes`, not a
substring/glob).

- **`27` / `28` / `29` report "no ramps" in a FULL-suite run but pass
  individually.** This is suite-ordering state bleed (the `custom_rampeval`
  fixture's ramp diagnostics come back empty after earlier probes have run),
  NOT a code regression. The E48 PROGRESS note already says these are "green
  individually." Don't chase it. These postdate the E45 baseline above, so
  they're not in the 11/8 count.
- **`13-ramp-lighting` R2 is flaky via the E45.5 off-canvas-sample flake.**
  Signature: when it fails, `checklist.json` R2 `compRampLum == 0` (off-canvas
  zero sample); when the sample lands, it's ~157–165 (well above the 145
  threshold). A single fail is the flake, not a darkening regression — run it
  3–5× and look at the lum value before concluding anything. Confirmed via A/B
  (stash the change, recompile, re-run) during E49.
- **Probes hit the webpack-dev-server on :9000, not `dist/`.** `npm run build`
  writes `dist/` (used by deploy); the probe harness drives the live dev
  server. If you (or the user) already have a dev server on :9000, the harness
  reuses it — it recompiles on save (watch mode), but give it a few seconds
  after an edit before trusting probe output. `npm run dev` (P132) starts the
  dev server + game server together.
- **Probes regenerate tracked PNG/JSON artifacts under
  `agent-docs/visual-probes/`** on every run. The tree is therefore usually
  "dirty" with non-deterministic image diffs after a probe session; these are
  output noise, not deliverables — don't commit them with feature work.

## End-to-end shadow scene probes are hard (E49 lesson)

A full-composite screen sample of a shadow-on-road region is confounded by
the caster's own body (drawn on a higher layer, on top), street lamps, and
the road-clip (`destination-in`) that discards shadow off the receiver road.
An attempt to build a deterministic prop-on-bridge "negative shadow" probe
this way failed (`maxDarken=0`, the shadow never landed on sampled road; a
`+174 lum` "lighten" was the prop body). To test shadow-MASK correctness
end-to-end, sample the mask in ISOLATION (e.g. a future
`AgentFacade.dumpReceiverShadowMask(layer)` hook — filed in NEXT_ACTIONS),
not the final composite. Mechanism-level proof (probe `30-shadow-monotonic`)
+ a user visual check was the pragmatic fallback.


## E52–E58 multiplayer probes — full-suite ordering (recorded 2026-07-07)

Probes 34/35/36/37/38/39 (the playtest-multiplayer batch) each pass
INDIVIDUALLY and in small groups (verified 34→35→36→37→39 = 5/5, 37→38
= 2/2, all green twice). In a FULL `npm run probe` run they can show
spurious failures — same class as 27/28/29's "no ramps": earlier
multiplayer probes (16/19) leave a room/menu/stale-server state that
bleeds into later ones, and the shared :3000 game server may be a
zombie from a previous session (check `/healthz.bootAtMs` +
`lsof -ti :3000`). Judge these probes individually or in the batch
group, not by the full-suite line. Not a code regression.
