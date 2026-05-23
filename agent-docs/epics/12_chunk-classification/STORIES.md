# E12 — Chunk Classification

Make "is this car driving over a bridge or under one?" an explicit value
in the data model, not a runtime guess. Without it, future visual /
gameplay features that depend on the distinction will accumulate ad-hoc
heuristics.

## Story 12.1 — Chunker emits per-sample bridgeOver flag

- [ ] `chunkByLayer` returns `sampleAnnotations: { layer: number, bridgeOver: boolean }[]` parallel to the input samples (one entry per centerline sample).
- [ ] `bridgeOver[i]` is true iff samples[i].xy is geometrically inside at least one chunk whose layer differs from samples[i].layer.
- [ ] No regression: existing ChunkResult fields (extraRegions, chunked) unchanged.
- [ ] Test against NT1337 fixture: at the node-7 area, layer-1 samples that sit over the layer-0 loop have `bridgeOver: true`; the ramp-end samples have `bridgeOver: false`.
- [ ] Test against a flat (single-layer) track: every sample has `bridgeOver: false`.

## Story 12.2 — Track exposes annotations + lookahead helper

- [ ] Game / applyExtraRegions forwards `sampleAnnotations` from the chunker into Track.
- [ ] `Track.lookAheadLayer(x, y, vx, vy, lookaheadCount = 10): number | null` — projects (x, y) onto the nearest centerline sample, walks lookaheadCount samples in the direction implied by (vx, vy), returns the MAX layer encountered (or null if there are no samples / no track).
- [ ] When velocity is near-zero, falls back to "current sample's layer".
- [ ] Test: with NT1337 fixture, a car approaching the bridge from the layer-0 road heading INTO the ramp returns layer 1; the same XY heading the other way (back along the loop) returns layer 0.

## Story 12.3 — WorldRenderer uses lookAheadLayer for approach fade

- [ ] In `compositeTrack`, the approach-fade (distance > 0 but < FADE_START) is suppressed when `track.lookAheadLayer(carX, carY, carVx, carVy)` >= L (the higher layer being faded). I.e. don't fade a bridge the player is about to drive onto.
- [ ] Fade-while-under (d <= 0 + lowerHasRoadHere) behavior unchanged.
- [ ] Post-exit suppression + temporal smoothing unchanged.
- [ ] Manual verify on NT1337: approaching the bridge from the under-side → bridge fades (current behavior). Approaching the bridge from the ramp-side → bridge stays opaque.
