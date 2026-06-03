# E39 — Notes

## What shipped

- **39.1** — wh00p probe extended with `rampFootSamples`: for each
  ramp polygon, sample the L=0 lit canvas at the L=0-side near edge
  + 20 world units along the centerline tangent. Captures alpha,
  geoLayerAt, point-in-L=0-chunk-polygon, and a strip scan from
  -10 to +80 units past the edge.

- **39.2** — `LayerChunker.chunkByLayer` overlap mechanism changed
  from a fixed `overlap = 2` sample indices to a world-distance
  derived value: `max(2, ceil(seamDepthBaseline / avgSampleSpacing))`
  where `seamDepthBaseline = halfWidth * 0.8` matches the maximum
  ramp seam depth (fraction = 1.0). Coarse-sampling tracks keep
  the existing 2-sample overlap; dense-sampling tracks scale up.

- **39.3** — probe wh00p assertion updated to check `footInsideL0Chunk`
  (= what the chunker fix actually changes) rather than `litAlpha > 0`
  (= what lamp coverage decides). 2/2 wh00p ramps pass.

## Surprising finding — the BLUE bug isn't (entirely) chunker

While verifying the 39.2 fix, the probe strip scan for ramp0 on
wh00p returned:

```
ramp0  strip(d:alpha): -10:0 +0:0 +10:0 +20:0 +30:0 +40:0 +50:0 +60:0 +70:0 +80:0
```

ALL alpha = 0 across the entire strip (from inside the ramp out
to +80 world units past its L=0 edge). If the chunker mask were
the problem, alpha would be 0 inside the chunk-extension region and
non-zero further out (or vice-versa). Instead, alpha is 0 everywhere
along the strip — meaning NO lamp halo reaches that XY at all.

Conclusion: the user-annotated "BLUE dark stripe at ramp foot" on
wh00p may stem from **lamp placement** (auto-placer leaving gaps near
ramp ends) rather than chunker mask. ramp1's strip, by contrast,
shows steady alpha ~34-39 across the entire strip (lamps reach
this region).

The chunker fix is architecturally correct (matches gameplay polygon
seamDepth math) and HAS been verified to extend chunk polygons past
the seam by the right world distance. But it does NOT visibly remove
wh00p's specific BLUE artifact, because that artifact's root cause is
lamp coverage at the ramp end, not chunker overshoot.

## Follow-up scope (not in E39)

- **Auto-placer / lamp spacing near ramps.** Investigate the
  `TrackStreetLamps` placement logic for tracks where the road
  curvature changes sharply at ramps. wh00p ramp0 has no lamps
  within halo-radius; the placer skipped that segment for some
  reason. Likely follow-up: a small "lamp at ramp transition"
  guarantee.

- **The RED bug (light leak in bridge shadow).** Not addressed in
  E38 or E39. The L=0 lit canvas inside the bridge crossing should
  be dark (L=1 chunk occludes L=1 lamps). User reported small
  visible light leaks. Investigate later if the visible artifacts
  remain after lamp placement improvements.

## Test fixtures

- `src/editor/__tests__/LayerChunker.test.ts` — new
  "E39.2 — world-distance overlap" describe block with a synthetic
  dense-sampling fixture (50 samples × 10 unit spacing).

## Open questions

- Does the world-distance overlap break any specific track
  geometry? P105 broke `Track.geoLayerSnap.test`; the new approach
  doesn't (verified). Other tracks should be probed if regressions
  surface.

- Should the chunker overlap be matched to the actual per-seam
  seamDepth (with override fraction applied) rather than
  seamDepthBaseline (= fraction=1.0)? Currently we use the maximum
  possible value, which is conservative but might overshoot ramps
  with fraction < 1. Defer until evidence shows overshoot is a
  problem.
