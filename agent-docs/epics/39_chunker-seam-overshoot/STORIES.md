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
- [ ] Extend `20-wh00p-lighting.mjs` with a probe that finds the
  exact pixel locations of the BLUE / RED artifacts by scanning
  `litCanvas-L0.png` for: (a) lit-pixel-inside-bridge-occluder
  (= RED), (b) dark-pixel-on-L0-chunk-outside-ramp-area (= BLUE).
  Record screen + world coords + size.
- [ ] Add `getChunkerSampleSpacing()` accessor on Track so the
  probe can report current world-distance overlap (=
  sample_spacing × 2). Compare against
  `buildSeamPolygon`'s `seamDepth` and confirm the mismatch.

### 39.2 — Switch chunker overlap to world-distance

ACs:
- [ ] `LayerChunker.ts` overlap mechanism: instead of pushing 2
  sample indices, walk backward along the centerline by
  `seamDepth` world units (using the cumulative arc-length array
  already passed via `nodeArcLengthFractions`) to find the
  point at which to extend. Emit chunk polygons that meet the
  ramp's `v0-v3` / `v1-v2` edges at the same world distance from
  the seam point.
- [ ] `Track.geoLayerSnap.test` and all existing probes stay green.
- [ ] Probe 39.1 metrics show the BLUE/RED artifacts removed
  quantitatively.

### 39.3 — Lock visual baseline

ACs:
- [ ] `litCanvas-L0.png` for wh00p shows no visible light leaks
  inside bridge polygons and no dark stripes at ramp feet.
- [ ] Re-run all lighting probes (11, 13, 20). All green.
- [ ] PATCHES.md P105/P106 tombstones updated to point at E39 as
  the proper resolution.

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
