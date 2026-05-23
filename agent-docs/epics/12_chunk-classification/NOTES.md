# E12 Notes

## Why now

E11.1 added bridge alpha fading. Without a way to ask "am I on the upper or
lower side of this bridge XY?", the runtime can't tell approach-to-go-under
from approach-to-go-onto and the bridge wrongly fades when the player is
about to drive a ramp.

## Key files

- `src/editor/LayerChunker.ts` — where the per-sample annotation is computed
- `src/components/Playfield/Track.ts` — stores annotations + exposes lookAheadLayer
- `src/Game.ts:applyExtraRegions` — forwards annotations from chunker → Track
- `src/render/WorldRenderer.ts:compositeTrack` — call site that needs the lookahead

## Design — bridgeOver computation

For each sample, check if its XY is contained in ANY chunk polygon of a
different layer. Pre-compute by:
1. Run chunker to produce extraRegions
2. For each sample i: for each region r: if r.layer !== samples[i].layer, test pointInPolygon for each ring of r — if any contains, mark bridgeOver[i] = true

Runtime cost is O(samples × regions × ring_size); fine because it's done
once per chunker run (track load / editor change), not per-frame.

## Design — lookAheadLayer

Project car XY onto centerline by finding the nearest sample. Look at the
next lookaheadCount samples in the direction the car is moving (dot product
of car velocity with sample-to-next-sample tangent). Return max layer seen.

Care: when the car is near a centerline self-intersection (the bridge area
itself), there may be MULTIPLE near-equal-distance samples on different
segments of the centerline. The closest sample alone is fragile. Use the
sample whose tangent is best-aligned with car velocity as the tiebreaker.

## What this does NOT do

It doesn't reorganize chunks into ramp / span / standalone subdivisions —
that would be a bigger chunker refactor. The bridgeOver annotation is just
enough metadata for the runtime to make the over-vs-under decision per
sample, which is what the fade logic needs.
