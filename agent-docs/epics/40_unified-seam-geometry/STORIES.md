# E40 — Unified seam geometry (no-overlap, single source of truth)

Synthesized from the 3-agent strategy comparison run 2026-06-03. Two
independent agents (clean-slate + read-the-code-and-decide) converged
on the same architectural insight, matching the user's mental model:

> "Imagine there's no ramps at all. Just L=0 → L=1 → L=0 segments.
> At each transition, CUT R/2 off each side, leaving a GAP of width R.
> CONNECT the boundaries of the cut-off L=0 road to the boundaries
> of the L=1 road. Smooth transition, NO overlap."

## The insight

The current code has **four consumers** of seam geometry, each using
a slightly different world-distance budget:

1. `LayerChunker` overlap (sample-count, E39-changed to world-distance
   = `seamDepthBaseline = halfWidth * 0.8`)
2. `buildSeamPolygon` `seamDepth = seamDepthBaseline * fraction`
   (fraction default 0.5 → `halfWidth * 0.4`)
3. `drawLayer` per-canvas ramp carve via `destination-out`, expanded
   asymmetrically by `renderExtension = sampleSpacing * 2.2`
4. `maskBakedToRoad` clips lit canvas to chunk polygons (which include
   the overlap)

These four budgets disagree. Their mismatch is the structural cause of:

- The "BLUE bug" — chunk lit alpha ends before ramp's near edge in
  some places (gap = dark stripe at ramp foot)
- The "floating L=1 triangle" the user saw after E39 — chunker overlap
  extends L=1 chunk into the L=0 footprint; no carve hides it at L=1
- The historical RED bug (light leak in bridge shadow) — likely a
  related mask-vs-occluder mismatch

**E40 collapses these four budgets into ONE shape**: the ramp polygon.
All consumers read it. Chunks end exactly at the ramp's seam edges.
No overlap. No carve. No `renderExtension`.

## Locked design choices

| Decision | Value |
|---|---|
| Single source of truth | The 4-vertex ramp polygon emitted by `buildSeamPolygon`. |
| Chunk-to-ramp relationship | Chunk's seam-end vertices ARE the ramp's `v0`/`v3` (low-side chunk) and `v1`/`v2` (high-side chunk). Literally shared XY. |
| Overlap | Removed entirely. Chunk runs end exactly at `seam_point ± rampLength/2`. |
| Carve | Removed entirely. No `destination-out` ramp carve in `drawLayer`. No `cloneAndCarveRamps` in the lighting bake. |
| Ramp length unit | World units (`rampLength: number`), not normalized fraction. Replaces `rampLengthFraction ∈ [0, 1]`. |
| Bundle migration | One-direction migration on load: `rampLength = halfWidth * 0.8 * rampLengthFraction` if the old field is present. |
| Authoring slider | Editor still presents a 0..1 slider (designer ergonomics); commits `rampLength = halfWidth * 0.8 * slider`. |
| Invariant test | No L=N chunk polygon vertex lies inside any ramp polygon. Written BEFORE the chunker rewrite (TDD). |

## Stories

### 40.1 — Remove `LayerChunker` overlap; chunks end exactly at the seam edges

ACs:
- [ ] `LayerChunker.chunkByLayer` removes the overlap loop entirely
  (`overlap = max(2, ceil(...))` from E39.2 deleted).
- [ ] Each chunk run ends exactly at the last sample BEFORE the
  layer-change seam (the first sample of the OTHER layer's run is
  excluded). The chunk's seam-end edge sits at `seam_point ± rampLength/2`
  in world coords — same XY as the ramp polygon's adjacent edge.
- [ ] `Track.geoLayerSnap.test` still passes (the L=1 chunk still
  contains its expected interior nodes; we removed extension, not
  the chunk itself).
- [ ] LayerChunker unit test for the world-distance overlap (E39.2)
  is removed or repurposed — there's no overlap any more, the test
  becomes "chunks meet the ramp polygon at the seam".

### 40.2 — Switch `rampLengthFraction` → `rampLength` (world units, bundle migration)

ACs:
- [ ] `EditorState.SeamOverride` schema: add `rampLength: number`
  (world units). Keep `rampLengthFraction` for one release as the
  legacy field; migrator translates on load.
- [ ] `LayerChunker.chunkByLayer` reads `seamOverride.rampLength ??
  defaultRampLength` (= `halfWidth * 0.8 * 0.5` = current default
  in world units). No more `fraction * seamDepthBaseline` math.
- [ ] On bundle load, if `seamOverride.rampLengthFraction` is set and
  `rampLength` is unset, compute `rampLength = halfWidth * 0.8 *
  rampLengthFraction` and clear the legacy field. Save round-trips
  the new field only.
- [ ] Editor Inspector still shows a 0..1 slider for designer
  ergonomics; the slider's onChange writes `rampLength = halfWidth
  * 0.8 * sliderValue`.
- [ ] Existing tracks load and look identical (no visual regression).

### 40.3 — Delete `cloneAndCarveRamps`, simplify `maskBakedToRoad`

ACs:
- [ ] `TrackLightingBake.cloneAndCarveRamps` deleted. The
  `canvasesForFlat` map deleted — composite now uses `canvases`
  directly for the flat per-layer lit canvas.
- [ ] `maskBakedToRoad` continues to mask to chunk polygons only.
  After 40.1 the chunk polygon ends at the seam edge, so the mask
  naturally excludes the ramp area. No extra subtraction needed.
- [ ] `CompositeRenderer.compositeTrack` flat-lit-blit uses
  `Track.getLightingCanvas(L)` (the un-carved version). The P088
  screen-space evenodd ramp clip stays (defends against per-vertex
  parallax differences making the L=N canvas's edge poke past the
  ramp's low edge in screen space).
- [ ] Bake time unchanged or faster (`cloneAndCarveRamps` was one
  full canvas clone per receiver layer).
- [ ] All lighting probes (11, 13, 20) green.

### 40.4 — Delete per-layer ramp carve in `drawLayer`; ramps paint OVER

ACs:
- [ ] `TrackRenderState.drawLayer`'s ramp-carve loop (lines ~316-335
  in current code, `globalCompositeOperation = 'destination-out'`)
  deleted.
- [ ] After 40.1, chunks end at the seam edge so the chunk paint no
  longer extends into the ramp footprint. The carve is dead code.
- [ ] `drawRampSurfaces` continues to paint the tilted ramp warp on
  top of the (untouched) per-layer canvases. Where the chunks end
  at the ramp edges, the ramp warp fills the gap.
- [ ] Visually verified on wh00p: no "floating L=N triangle" over
  the adjacent layer. Both BLUE and RED artifacts re-evaluated
  (screenshot side-by-side with the post-E39 baseline).
- [ ] Stroked road edges at the chunk's seam-end: switch `lineCap`
  from `'round'` to `'butt'` at the chunk-end points, OR accept the
  ~10px round-cap halo as a small residual.

### 40.5 — "Shared-vertex" invariant test

ACs:
- [ ] New unit test `LayerChunker.seamInvariant.test.ts`:
  > For every authored layer-change seam, the chunker's emitted
  > chunk polygons and ramp polygon share exactly four world-space
  > vertices: the chunk-end of the low-side chunk = ramp's `v0` and
  > `v3` (within 0.5 unit tolerance), the chunk-end of the
  > high-side chunk = ramp's `v1` and `v2`.
- [ ] Test is written and FAILS against the current pre-E40 chunker
  output (chunks extend past the seam → vertices don't match).
- [ ] After 40.1 ships, the test passes.
- [ ] Test runs as part of the regular `npm test` suite. Future
  regressions trip immediately.

### 40.6 — Verify on wh00p + close the loop

ACs:
- [ ] Re-run the screen-space + click-coord probe (built BEFORE E40
  per user instruction) at the BLUE rectangle location: no sharp
  cutoff at the polygon edge.
- [ ] Re-run the same probe at the floating-triangle location: no
  L=N triangle over L=N-1.
- [ ] RED rectangle (light leak in bridge shadow): inspect with the
  new probe. If still present, file as a separate epic (it's likely
  a PointLightGL occluder selection bug, not a seam-geometry bug).
- [ ] Probe `20-wh00p-lighting` re-runs with passing assertions.
  Tests at baseline 3 Score failures.
- [ ] PATCHES.md P105 / P106 tombstones updated again to point at
  E40 as the proper structural resolution.
- [ ] User gameplay verification: visible drive on wh00p at night
  matches the screenshot expectation. No more dark stripe at ramp
  foot, no floating triangle.

## Implementation order (NOT story numbering — that follows the user's list)

Recommended TDD-friendly order:

1. **40.5 first** — write the shared-vertex invariant test. It will
   fail against current code, locking down the desired end state.
2. **40.2 next** — bundle migration is mechanical; doing it early
   means the data model is right before the geometry change lands.
3. **40.1** — chunker rewrite. Makes 40.5 pass.
4. **40.4** — remove the now-dead carve. Visual check on wh00p.
5. **40.3** — remove the now-dead lighting bake carve. Re-run probes.
6. **40.6** — verify + close.

## Out of scope

- The RED bug (light leak in bridge shadow) — likely a PointLightGL
  occluder filter / lamp Z bug, separate from seam geometry. File as
  a follow-up epic if it persists after E40 lands.
- Lamp placement near ramps (filed as a note in E39 NOTES).
- Migration of any OTHER ramp-related authoring (we keep `kind`,
  `launchZVelocity` etc. unchanged).
- Per-pixel anti-aliasing of the seam — polish.

## Risks

- **Bundle compatibility.** Older bundles with `rampLengthFraction`
  must round-trip cleanly. 40.2's migration is one-direction (read
  legacy, write new). Tested via probe loading wh00p (a pre-E40
  bundle).
- **Hidden consumer using overlap.** If any code path beyond the four
  consumers above silently relied on chunk overlap, removing it could
  regress that path. Mitigation: `npm test` covers collision +
  geo-layer snap; visual probes cover render + lighting. Anything
  not covered is a finding to file.
- **The shared-vertex invariant breaks at coarse sampling.** If
  centerline samples are sparser than `rampLength/2`, the chunk's
  seam-end sample may not land at the exact seam edge. Mitigation:
  the chunker can extrapolate the seam-end point by walking the
  centerline by `rampLength/2` world distance from the layer-change
  sample, instead of using the nearest sample's XY.

## Critical files

- `src/editor/LayerChunker.ts:209` (`buildSeamPolygon`), `:280-312`
  (overlap), `:355-398` (transition emission).
- `src/components/Playfield/TrackRenderState.ts:244-336` (`drawLayer`,
  including the ramp carve loop).
- `src/components/Playfield/TrackLightingBake.ts:202`
  (`cloneAndCarveRamps`), `:259-304` (`maskBakedToRoad`).
- `src/render/CompositeRenderer.ts:432-518` (flat lit blit + ramp
  surface dispatch).
- `src/editor/EditorState.ts` (`SeamOverride` schema for
  `rampLength`).
- `src/components/Playfield/__tests__/Track.geoLayerSnap.test.ts`
  (regression watcher).
