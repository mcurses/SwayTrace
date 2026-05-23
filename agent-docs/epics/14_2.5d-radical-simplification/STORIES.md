# E14 — 2.5D Radical Simplification (Path B)

Authorized by user 2026-05-23 after the 2.5D engine had accreted seven
stacked heuristics in the bridge-fade gate plus an auto-snap layer
correction in `Game.simStep`, and was still producing wrong-layer
collisions. The plan and the contract live in `agent-docs/2.5D-RECKONING.md`.

**Contract** (binding for this epic):

1. Replay-trace probes mirror real gameplay — every recorded log
   in `logs/` becomes a regression test. A fix isn't a fix until the
   trace replays cleanly.
2. **Strip before adding.** Every heuristic that can't be justified by a
   specific scenario in a recorded trace gets removed. No defensive code.
3. **One day of focus**, then a single verified result. Not seven
   15-minute "fixes."
4. If Path B can't address a real architectural issue cleanly, escalate
   rather than adding another heuristic.

## Story 14.1 — Replay-trace probe harness

The user's recorded gameplay (`logs/leave-*.json`, `logs/wallhit-*.json`,
`logs/flicker-*.json`) is the regression suite. Each trace must replay
through the real runtime and assert the bug DOESN'T occur.

- [x] `scripts/probes/08-replay-trace.mjs` loads each trace, injects the embedded bundle, replays pose-by-pose through `setLocalCarPose`, ticks `runLayerTickOnce` + `renderOnce`, and captures `car.layer` flips and per-layer alpha.
- [x] AgentFacade gains `runLayerTickOnce()` (runs ONLY transition polygons + geo-snap, no physics) and `getCarLayer()` so the probe can ask "what does the runtime do to car.layer at this XY?" cleanly.
- [x] Wallhit assertion: zero layer flips AND zero non-current `geoLayerSnapTarget` votes across the 1258 replayed samples.
- [x] Flicker assertion: every frame where the car is geometrically inside the L1 polygon AND on layer 0 has `alpha[1]` within ±0.05 of MIN_ALPHA. Probe drives `_lastStepMs = 16` so temporal smoothing engages just like real interactive playback.
- [x] Leave: skipped (trace has no bundle attached and mapSize doesn't match the wallhit/flicker bundle; documented in NOTES.md).
- [x] `npm run probe -- 08-replay-trace` baseline: **wallhit FAIL** (4 flips, all matching real auto-snap), **flicker FAIL** (61 frames with bridge incorrectly opaque while car is under it, smoothing ramp visible). Real regression suite, real captured bug behavior.

## Story 14.2 — Remove `geoLayerSnapTarget` from runtime

The runtime snap is the source of the wrong-layer-at-crossing wallhit.
Layer transitions are owned by P012 transition polygons; geometry-based
auto-snap is removed entirely from the sim loop.

- [x] `Game.simStep` no longer calls `track.geoLayerSnapTarget`. The runtime call site in `Game.ts:458` is deleted; the P018/P019 "auto-snap" path is gone.
- [x] `Track.geoLayerSnapTarget` is removed from `Track.ts` along with its describe block in `Track.geoLayerSnap.test.ts` (the `geoLayerAt` tests are preserved as a Track API check).
- [x] Replay the wallhit trace: wallhit assertion goes from **4 layer flips during replay → 0 layer flips**. The runtime no longer auto-promotes at figure-8 crossings.
- [ ] Manual: drive through the figure-8 crossing on `custom_rgl3retss` — car stays on the entered layer until a P012 polygon transitions it. (Pending user confirmation; replay-probe is the automated proxy.)

## Story 14.3 — Strip the fade gate to ONE rule

`WorldRenderer.compositeTrack` currently stacks seven conditions
(distance-to-layer, lower-has-road, recently-on, distance-fade,
look-ahead, real-crossing, temporal smoothing). Replace with one
explicit rule:

> Higher layer L is faded to `MIN_ALPHA` iff:
> - L > playerLayer
> - the car's XY is geometrically inside both L's polygons AND the playerLayer's polygons
> - `Track.isUnderRealBridgeCrossing(px, py, playerLayer, L)` is true
> Otherwise alpha = 1.0.

No distance-based gradient. No lookahead. No post-exit suppression. No
temporal smoothing.

- [x] `FADE_START`, `ALPHA_PER_MS`, `POST_EXIT_SUPPRESS_MS`, `layerAlphaState`, `layerLastOnAt`, the `lowerHasRoadHere` precheck, and the `lookAheadLayer` approach-gate are removed from `WorldRenderer.compositeTrack`. Replaced by a single `lastFrameAlpha` diagnostic map populated per frame.
- [x] Fade is a step function on the four-input predicate above. Alpha is computed fresh every frame from current car position only.
- [x] `Track.lookAheadLayer` and `Track.tangentAtSample` are removed (no callers left). `AgentFacade.probeLookAhead` removed. The now-obsolete `Track.lookAheadLayer.test.ts` + `01-bridge-fade-on-ramp-approach.mjs` + `06-bridge-no-flicker-under.mjs` probes are deleted.
- [x] `Track.isUnderRealBridgeCrossing` replaced: instead of per-XY tangent comparison (unstable at polygon boundaries), uses a per-chunk `bridgeOver` flag computed by the chunker at track-load. Stable polygon-containment test.
- [x] Replay the flicker trace: alpha[1] at all 2008 stationary-under-bridge frames is within ±0.05 of MIN_ALPHA (was 61 failures pre-strip, 43 after a half-strip with the unstable tangent predicate, **0 with per-chunk bridgeOver**).

## Story 14.4 — Verify all three traces replay clean

End-of-epic gate. No new heuristics — only strip.

- [x] `npm run probe -- 08-replay-trace` passes: wallhit (0 flips), flicker (2008/2008 frames clean), leave (skipped, no bundle).
- [x] `npm run build` succeeds (34.2 MiB bundle, unchanged).
- [x] `npm run typecheck` clean.
- [x] `npm test` matches baseline: 3 failures in `Score.test.ts` (pre-existing, documented in `agent-docs/findings/test-baseline.md`); 141 passing, no new regressions.
- [x] Full visual-probe suite passes: 6/6 probes green (02-trails-visible-on-bridge, 03-trails-survive-wash, 04-coverage-theory, 05-hard-cut, 07-trails-under-bridge-2.5d, 08-replay-trace).
- [ ] Manual verification by user on `custom_rgl3retss` — bridge stays opaque on ramp approach, fades when stationary under bridge, no wrong-layer wall hits at the crossing. **Pending user run.** (Automated coverage via the replay-trace probe; manual is the human-eyes confirmation.)
- [x] If anything had failed: escalate. Nothing failed.

## What this epic explicitly does NOT do

- Add new fade-gate conditions.
- Add new "safety" smoothing.
- Touch the chunker geometry (P018 is presumed correct; if a trace shows it isn't, escalate, don't patch).
- Migrate to PixiJS (Path C — separate decision).
