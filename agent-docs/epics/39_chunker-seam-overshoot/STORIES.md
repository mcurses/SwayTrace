# E39 — Chunker seam overshoot (the "BLUE/RED" night artifacts)

Inherits from E38 (Bug A) — see `agent-docs/epics/38_lighting-regressions/`.

## Background

User reported two visible artifacts on the wh00p L=0 night lit canvas
(2026-06-03):
- **RED rectangle** — gap in the bridge shadow (light leaks through
  where the L=1 bridge should occlude L=0).
- **BLUE rectangle** — dark stripe at the foot of a ramp (the lit
  canvas has a gap between the chunk and the ramp polygon).

E38 attempted to fix these at the lighting-bake layer (P105, P106,
both reverted; then E38.4 deferred). The root cause was identified
in E38.2:

`LayerChunker.ts:301` adds `overlap = 2` SAMPLE-COUNT indices before
and after each chunk's run. World-distance overshoot then depends
on centerline resample density, so the chunker's seam never aligns
with the ramp polygon's fixed `seamDepth`. Result: thin worldspace
overshoot in some places (BLUE dark stripe at ramp foot — chunk
extends past the ramp edge into adjacent road area) and undershoot
in others (RED light leak — chunk stops short of the ramp polygon,
leaving a small region uncovered by either).

P105 + P106 tried to compensate inside `TrackLightingBake` (a
bake-private polygon snap) and failed visually because surgical
polygon ops on the figure-8 lobe geometry create new artifacts as
fast as they cancel old ones.

## Locked design choices

- **Chunker-level fix only.** The bake / runtime shadow / minimap
  / collision layers all consume `extraBoundariesForRender`. Fixing
  the seam in one consumer but not the others creates inconsistency.
- **Switch overlap from sample-count to world-distance.** Match
  `seamDepth` (currently ~22 world units in `buildSeamPolygon`)
  so chunk seams and ramp polygons share a single overlap budget.
- **Don't break Track.geoLayerSnap.test or any existing probe.**
  E07's geoLayerSnap test caught the P105 chunker change; any new
  chunker work must keep it green.

## Stories (sketch — finalize when epic starts)

### 39.1 — Probe instrumentation

ACs:
- [x] Extend `20-wh00p-lighting.mjs` with `rampFootSamples`: per
  ramp, sample L=0 lit canvas at the L=0-side near edge + 20
  world units along the tangent. Record alpha + geoLayerAt +
  point-in-L0-chunk + strip scan (d=-10..+80).
- [x] Reuse existing `getExtraChunks` accessor from E38.1 — the
  probe builds its point-in-polygon test from those rings. No new
  Track accessor needed.

### 39.2 — Switch chunker overlap to world-distance

ACs:
- [x] `LayerChunker.chunkByLayer`: overlap derived from average
  sample spacing — `max(2, ceil(seamDepthBaseline / avgSampleSpacing))`
  where `seamDepthBaseline = halfWidth * 0.8`. Keeps min 2 on coarse
  tracks; scales up on dense ones.
- [x] `Track.geoLayerSnap.test` still passes (3/3). New chunker
  unit test "world-distance overlap" exercises a dense-sampling
  fixture and asserts the ribbon X-extent matches the new overlap.
  All LayerChunker tests still green (6 existing + 1 new).
- [x] Probe 20-wh00p-lighting now asserts on `footInsideL0Chunk` —
  2/2 wh00p ramps' L=0-side feet (20u out from the edge) sit
  inside the L=0 chunk polygon after the fix. **NOTE:** the probe
  strip scan revealed that ramp0's L=0 area receives NO lamp halo
  at all (alpha=0 from -10 to +80) — so the user's "BLUE dark
  stripe" is likely lamp-coverage, not chunker mask. Filed in
  NOTES.md as a follow-up area.

### 39.3 — Lock visual baseline

ACs:
- [x] Probe suite re-run: 11-lighting-eval (12/12),
  13-ramp-lighting (3/3), 20-wh00p-lighting (16/16 lamps + noon
  bridge shadow 75 lum delta + ramp feet 2/2 inside chunk). The
  other failing probes in the harness (02–08 trail probes, 14 R3,
  15 session-reload) are pre-existing and unrelated.
- [x] PATCHES.md P105/P106 tombstones updated to point at E39.2
  as the proper chunker-level resolution.
- [x] Honest note in NOTES.md: the architectural fix is right, but
  it doesn't visually remove the user's BLUE artifact on wh00p
  because that artifact's root cause appears to be lamp coverage at
  the ramp end, not chunker overshoot. Separate work.

## Out of scope

- Daytime bridge shadow (covered + shipped in E38.3).
- Changing the `seamDepth` formula in `buildSeamPolygon` —
  only changing overlap to MATCH it.
- Per-pixel anti-aliasing on the seam — that's polish.

## References

- E38 NOTES + STORIES — full investigation log.
- P105 (reverted in `e9d4260`) — first chunker snap attempt that
  broke Track.geoLayerSnap.test. Useful as a "what not to do"
  reference.
- P106 (reverted in `b912a79`) — bake-private kill-rect attempt.
  Same lesson: bake-private snap can't unwind chunker overshoot
  cleanly on the figure-8.
