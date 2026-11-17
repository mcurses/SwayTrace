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

## S62.5 as built

- `TrackLightingBake.bake` creates its `PointLightGL` after the bake size is known and releases it in a
  `finally`; the earlier lazy helper at half the map size is gone. `PointLightGL.dispose` now also calls
  `WEBGL_lose_context.loseContext()` and sets its canvas to 0x0.
- Old lighting canvases (per layer and ramps) are set to 0x0 before the new ones are allocated.
- A context lost during the bake: all lighting dropped, `bake` returns -1, no bake time stored,
  `getLastBakeFailure()` says `context-lost` (`no-webgl2` when there is no WebGL2). The track load warns once.
- `getLastBakeBreakdown()` gives ms and size per pass; `Track.getLightingBakeReport()` is added to the
  `canvasMemory` debug event of a track load.
- Probe 43, same probe on the commit before and on this one (desktop Chromium):

  | Load | GL contexts created before | still alive after the load, before | created now | alive now | Lighting pixels |
  |---|---|---|---|---|---|
  | figure-eight fixture | 2 (3783x2000 never drawn into, 2048x1163) | 2 | 1 (2048x1163) | 0 | same hash per canvas |
  | large user fixture | 2 (4088x3371 never drawn into, 2047x1668) | 2 | 1 (2047x1668) | 0 | same hash per canvas |

  The unused context alone was a 30 MB (figure-eight) or 55 MB (large fixture) drawing buffer per load, and
  every load added two contexts until the collector ran; iOS Safari drops the oldest context when a page
  holds too many, which is the likely way the game's own compositor context got lost.
- The whole bake takes 6 to 7 ms on the desktop for both fixtures, so slicing it over frames stays unbuilt
  until a phone number says otherwise.
- Known limit, not changed: a manual "Rebake lighting" in the editor leaves the GPU copies of the old lighting
  canvases in the compositor's texture cache until the next track load or the cache's 64-entry guard.

## S62.6 as built

- `src/render/gl/contextLossPolicy.ts`: `shouldLatchPermanentLoss(timestamps, now)`, five losses within ten
  seconds. `GLCompositor` uses it instead of "second loss of the session"; `RampTrailGL` uses the same
  function instead of its own copy (same numbers, no behaviour change there).
- `GLCompositor` takes an optional clock (`{ now }`) for tests and writes `glContextLost`
  (`lossesInWindow`, `permanent`) and `glContextRestored` (`usable`) to the debug stream.
- Restore path was already there (rebuild program and buffers, empty texture cache so every source uploads
  again); it is now covered by tests through `src/render/gl/testing/fakeWebGL2.ts`, a recording stand-in
  for a WebGL2 context and its canvas.
- Checked by changing the rule back to two losses: 5 tests fail.
- Not verifiable here: a real loss on a phone. The procedure in S62.9 says how to read the two events.

## S62.7 as built

- `TiledCanvas.extractRegionAsCanvas(x, y, w, h, into?)` fills a canvas it is given instead of creating one
  (same size: cleared; other size: resized, which also clears). `RampRenderer` keeps one such canvas for the
  trail copy under a ramp.
- Measured in the browser (probe `43-phone-survival`, figure-eight track, camera parked on a ramp with skid
  marks on it): before, a frame created 2 canvases; now 0. The copy made into a reused canvas that still held
  other content is pixel-identical to a freshly created one, at the same size and at another size
  (590x692, 64733 painted pixels).
- A whole-screen hash was tried first and dropped: the screen picture differs between two runs of the same
  code, so it proves nothing.
- `GLCompositor` counts the bytes of every texture upload by kind (`trailTile`, `scratch`, `roadSurface`,
  `lighting`, `shadow`, `other`), reset at the start of each frame; the composite debug breakdown carries
  them as `glUploadBytes`.
- First numbers from that counter, desktop, 2400x1200 canvas, one frame with a ramp on screen: **46 MB
  for the 2D scratch layer (four full-screen uploads) and 11.5 MB for the shadow canvas, per frame**; trail
  tiles, road and lighting 0 once cached. Nothing was changed on the strength of this: it is the first
  thing to read on the phone (S62.9), and the likely next fix if the phone confirms it.

## S62.9 as built

- `agent-docs/findings/phone-survival-2026-11.md`: the desktop before/after table, the new per-frame GPU
  upload numbers, and the iPhone procedure with a table of "if the phone shows X, build Y".
- `scripts/phone-run-summary.mjs` turns a live-debug log into that report (canvas memory and lighting bake
  per load, frame times, GPU bytes per frame by kind, lost and restored contexts).
- The setup in the procedure was rehearsed here: production-mode server on port 3055 with a scratch data
  folder, page opened over the LAN address in a 390x844 Chrome with `?debug=1&agent=1`, log filled, summary
  printed. Not rehearsed: Safari Web Inspector against a real iPhone.
- Desktop frame time and memory at rest are unchanged; the gains are load peaks and GL contexts. Said so in
  the findings file rather than claiming a speed-up.
- Found while building the probe's ramp check: the local player could be removed from the player list by
  the echo of its own pre-switch message (4 of 5 probe runs). Fixed as `P143`.

