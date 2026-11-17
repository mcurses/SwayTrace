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
