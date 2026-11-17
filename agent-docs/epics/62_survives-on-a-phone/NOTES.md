# E62 — Notes

## Observations at epic start (2026-11-17)

- `GameLoop.frame` clamps a frame's delta to 250 ms and runs at most `MAX_STEPS` steps; the
  remainder stays in `accMs`. Nothing bounds it.
- `getWallHit` returns the FIRST segment (in wall order, then segment order) closer than half a
  car length. Any faster lookup has to keep that order, or which wall wins at a corner changes.
- `Track.getWallHit` builds a fresh `LayerCollision` object for the primary layer on every call,
  so a cache cannot key on that object; it has to key on the wall arrays.
- The test API is installed in two places; both run on a normal page load.
- Lap timing uses `Date.now()` per step (`GameLoopDriver.ts:128`). All steps of one frame see the
  same time, so a lap time is quantised to the frame. Left as is (owner decision, see Non-Goals).

## Open owner decisions (not decided here)

- Lap timing on simulation time instead of the wall clock.

## S62.1 as built

- `GameLoop.frame`: when a frame ran `maxSteps` steps and at least one whole step is still owed, the owed
  whole steps are dropped (`accMs %= fixedStepMs`). The step itself is untouched; the driving golden test
  calls the step directly and is unaffected.
- Consequence to know: a single long hitch (over 66 ms) used to be caught up over the next frames by running
  extra steps; now that time is dropped, so the game is briefly slower than real time instead of
  fast-forwarding. Lap times are wall-clock, so a hitch costs lap time either way.

## S62.2 as built

- Guard first (`987730b`): `drivingFeel.walls.golden.json` holds six runs (a box with an island and a curved
  corridor, three cars, 153 to 615 wall hits each), recorded with the full scan. Unchanged after the switch.
- `getWallHitFullScan` is the original function, untouched. `getWallHit` now looks only at the 128-unit grid
  cells under the car and returns the hit with the lowest segment number, which is the one the full scan
  returns first; one segment is tested by the same expressions as before.
- `wallGrid.identical.test.ts` compares both on seven real track bundles (every layer) and a legacy ring with
  islands: about 60,000 spots, distance compared with `Object.is`. Checked that the test fails when the
  tie-break is wrong (16 failures with "last hit wins").
- The grid is cached per wall array and rebuilt when the array's fingerprint changes (number of lines, their
  lengths, their end points). Known limit: moving an interior point of an existing line in place would not be
  noticed. No code does that today (`setBounds` and `setRegions` build new arrays or append).
- Segments near the car still allocate vectors as before; far from walls nothing is tested.

## S62.3 as built

- `src/agent/installAgent.ts`: the test API is its own chunk (`agent.bundle.js`, 136 KiB unminified in the dev
  build) fetched only on localhost, with `?agent=1`, or with `localStorage['swaytrace.agent']='1'`. Both start
  sites call `installAgent(game)`, which builds it once per game.
- Probes run on localhost, so they need no change; probe 42 passes.
- For the real-phone run over a LAN address: add `?agent=1`.

## Rendering design (opus design report, 2026-11-17; verified points only are built)

1. Road surfaces: `loadTrack` rebuilds them in `applyExtraRegions` and again in `applyLayerTransitions`
   (seven `rerenderTrack()` calls), plus one build at boot for the empty placeholder (`Game.ts:534`,
   full-map size). The second build is a leftover from a ramp carve removed in E40.4. Old canvases are never
   emptied. Estimated transient on the largest track: about 360 MiB of road canvases against 180 MiB needed.
2. Lighting bake: runs synchronously at the end of a load; creates a throwaway GL context at half map size
   first; never releases its context; no check for a lost context. Slicing it over frames is possible but
   changes what a night frame shows right after a load, so it waits for device numbers.
3. Context loss: the compositor and the ramp renderer already recover. The compositor gives up GL for the
   whole session after two losses, which a phone reaches by being locked twice.
4. Trail fades run every 201 frames, not every frame; uploads are lazy and limited to visible tiles. The
   steadier cost is a full tile upload per frame while skidding. Measure before changing (S62.7 counts).
5. Extra: `RampRenderer` creates a new canvas per visible ramp per frame when the lower layer has trails.
- The canvas-memory helper counts 2D canvases only (no GPU textures, no compositor output) and is a snapshot
  taken after the load peak has passed.

## S62.4 as built

- `TrackLifecycle.loadTrack` calls `rerenderTrack()` once, after the layer transitions are applied; the seven
  calls inside `applyExtraRegions` / `applyLayerTransitions` and the boot call in `Game.ts` are gone, with the
  three unused private wrappers in `Game.ts`. If a load throws before that point the surfaces are still built
  once from the error path, so a failed load never keeps showing the previous road.
- `releaseLayerSurfaces()` runs first in `rerenderTrack`: renderer told there are none (drops GPU copies), then
  every old canvas set to 0x0.
- Probe 43 (`scripts/probes/43-phone-survival.mjs`), same probe on the commit before and on this one:

  | Load | Builds before | Builds now | Old canvases emptied | Road pixels |
  |---|---|---|---|---|
  | figure-eight fixture (3 layers, 92.4 MiB of road canvas) | 2 | 1 | no -> yes | same hash per layer |
  | large user fixture (2 layers, 180.3 MiB) | 2 | 1 | no -> yes | same hash per layer |

  Road canvases reachable during a switch from the first to the second: before 92.4 + 2 x 180.3 = 453 MiB
  until the collector ran; now 180.3 MiB. Boot: 1 build instead of 3.
- Jest covers the release order and the error path; the "exactly one build per full load" count lives in the
  probe, because a full load needs the real game.
- Order of work: the code was changed before its tests were written (tests added right after and checked by
  removing the release, which fails them).
