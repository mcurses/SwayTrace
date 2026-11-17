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
