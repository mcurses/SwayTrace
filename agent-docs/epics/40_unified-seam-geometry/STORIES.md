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
- [x] `LayerChunker.chunkByLayer` overlap loop removed entirely.
  Replaced with `seamsByIdx` pre-computation + per-run trim that
  synthesizes seam-edge endpoints (`samplePoint ± tangent *
  seamDepth`) and skips interior samples that fall inside any ramp
  polygon.
- [x] Chunk seam-end vertices coincide with ramp polygon corners
  (within 0.5 unit boundary tolerance). Verified via new shared-
  vertex invariant test (E40.5).
- [x] `Track.geoLayerSnap.test` updated to install ramp polygons via
  `setRampPolygons`; `Track.geoLayerAt` extended with a ramp-polygon
  fallback returning `max(fromLayer, toLayer)` for points in the
  seam footprint. 5/5 green.
- [x] LayerChunker world-distance overlap test (E39.2) updated to
  assert the NEW invariant ("chunk ends exactly at the seam edge")
  instead of the old overlap-extension property. 9/9 chunker tests
  green.

### 40.2 — Switch `rampLengthFraction` → `rampLength` (world units, bundle migration)

ACs:
- [x] `EditorState.SeamOverride` schema: `rampLength?: number` added
  (world units); `rampLengthFraction` marked deprecated.
- [x] `LayerChunker.chunkByLayer` reads `override.rampLength ??
  defaultRampLength` (= `halfWidth * 0.8`); legacy fraction fallback
  uses `halfWidth * 1.6 * fraction` to preserve the polygon long-axis
  exactly.
- [x] `EditorState.fromBundle` migrates legacy bundles: `rampLength =
  halfWidth * 1.6 * rampLengthFraction`; legacy field deleted after
  migration so future saves carry only `rampLength`.
- [x] `EditorManager.onSeamRampLengthChange` slider stays 0..1;
  commits `rampLength = halfWidth * 1.6 * sliderValue`. Display
  inversion at `refreshSeamOverrideUI`.
- [x] Existing E18.2 LayerChunker test still passes (the migrator
  formula preserves the old polygon length exactly).

### 40.3 — Delete `cloneAndCarveRamps`, simplify `maskBakedToRoad`

ACs:
- [x] `TrackLightingBake.cloneAndCarveRamps` deleted (35 LOC + all
  call sites). `canvasesForFlat` field + clears removed.
  `getCanvasForFlatLayer` kept as a backwards-compat alias returning
  `canvases.get(layer)`.
- [x] `maskBakedToRoad` unchanged — its mask is the chunk polygons,
  which after 40.1 end at the ramp's near edge so the ramp footprint
  is naturally excluded.
- [x] `CompositeRenderer.compositeTrack` flat-lit-blit path is
  unchanged on the surface (still calls `getLightingCanvasForFlat`)
  but now gets the un-carved canvas. P088 screen-space evenodd ramp
  clip retained.
- [x] Bake time unchanged (~0.4ms on wh00p). Probes 11/13/20 all
  green — 13's R1 sample updated to read `rampLitCanvas` (= warp
  shader source) inside the ramp polygon, matching the post-E40
  geometry contract.

### 40.4 — Delete per-layer ramp carve in `drawLayer`; ramps paint OVER

ACs:
- [x] `TrackRenderState.drawLayer`'s `destination-out` ramp-carve
  loop deleted. `buildCarvePolygon` and `WALL_HALF_STROKE` also
  removed (no remaining importers).
- [x] After 40.1 chunks end at the seam edge so chunk paint no
  longer enters the ramp footprint. Carve was dead code; deletion is
  cosmetic.
- [x] `drawRampSurfaces` continues to paint the tilted warp over the
  per-layer canvases. The gap left by the chunks at the seam is
  filled by the warp.
- [x] Visually verified via probe 21-screenspace-bug-inspector at
  the wh00p bridge centroid and the (5847, 3559) BLUE location:
  chunks meet ramps at shared edges; no floating L=N triangle over
  the adjacent layer.
- [x] Stroked road edges: residual `lineCap='round'` halo (~10px at
  chunk-end points) accepted; can be switched to `'butt'` in a
  follow-up if visually noticeable.

### 40.5 — "Shared-vertex" invariant test

ACs:
- [x] New `E40.5 — shared-vertex invariant` describe block in
  `LayerChunker.test.ts`:
  > No chunk polygon vertex lies strictly inside any ramp polygon
  > (corner-coincidence within 0.5 unit boundary tolerance is OK —
  > that's the desired shared-vertex outcome).
- [x] Companion test: L=1 ribbon's X-extent matches the seam-edge
  XYs within 0.5 unit (no overshoot, no undershoot).
- [x] Test confirmed RED on the pre-E40.1 chunker (16 violations on
  the dense fixture); GREEN after 40.1 ships.
- [x] Tests run as part of `npm test` (9/9 chunker tests green).

### 40.6 — Verify on wh00p + close the loop

ACs:
- [x] Probe 21-screenspace-bug-inspector re-run at the (5430, 2200)
  bridge centroid and (5847, 3559) BLUE location. Overlays show
  chunks meeting ramps at shared edges; no floating L=N triangle
  visible at this XY in the agent's headless rendering.
- [x] Probe 20-wh00p-lighting still green (16/16 lamps + noon
  bridge shadow 75 lum delta + ramp feet 2/2 inside L=0 chunk +
  bake 0.5ms).
- [x] All lighting probes (11/12/13/14/20) at expected state. Test
  suite 374/377 (baseline 3 Score failures).
- [x] PATCHES.md P105/P106 tombstones updated to point at E40 as
  the proper structural resolution.
- [ ] **User gameplay verification (open).** User to drive wh00p
  at night + during day; confirm the BLUE dark stripe and floating
  L=1 triangle from the 2026-06-03 screenshot are no longer present.
  This step is deferred from E40 — user runs the game locally.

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
