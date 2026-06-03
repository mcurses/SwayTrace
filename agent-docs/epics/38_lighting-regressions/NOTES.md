# E38 — Notes

## Reverted patches that motivated this epic

- P105 (commit `0dbb269`, reverted in `e9d4260`)
- P106 (commit `b019a13`, reverted in `b912a79`)

Both attempted to snap LayerChunker's chunk polygons to the ramp's
`v0-v3` / `v1-v2` edges in the lighting bake. Both visually no-ops
on the user-reported artifacts and P106 introduced new ones.

## Files known to be relevant (not yet conclusively implicated)

- `src/editor/LayerChunker.ts` — emits chunk ribbons with `overlap = 2`
  sample-extent past each seam. `buildSeamPolygon` line ~209.
- `src/components/Playfield/TrackLightingBake.ts` — bake pipeline,
  builds occluders from `extraBoundariesForRender`, runs
  `maskBakedToRoad` to clip per-layer lit canvas alpha.
- `src/render/ShadowRenderer.ts` —
  - `drawShadowsForReceiver` (line 37): daytime / runtime per-layer
    shadow pass. Iterates `track.getExtraBoundariesForRender()` and
    projects layer>L chunks by `(cLayer - L) × HEIGHT_PER_LAYER`.
  - `applyCarShadowToLitCanvas` (line 350): runtime car shadow into
    lit canvas.
- `src/render/CompositeRenderer.ts:175` — `surface = layerCanvases.get(L)`
  is what `drawShadowsForReceiver` clips to via `destination-in`.
- `src/render/geometry.ts:13` — `HEIGHT_PER_LAYER = 50`.
- `src/lighting/DayCycle.ts:96` — `shadowStrengthForTime(t)` returns
  1.0 in daylight, 0.45..1.0 at night.
- `src/components/Playfield/Track.ts` — `getExtraBoundariesForRender`,
  `extraLayerForRender`, `getLightingCanvas(L)`, `getRampLitCanvas()`,
  `getLightingWorldRect()`.
- `scripts/probes/20-wh00p-lighting.mjs` — current wh00p probe.
  Includes the L=0 / L=1 / ramp overlay PNG generation.

## Daytime bridge shadow — the chain to verify

`Game.update → DayCycleManager.update → frameShadowStrength →
WorldRenderer.render → CompositeRenderer.compositeTrack → for each
road layer L: ShadowRenderer.drawShadowsForReceiver(L, surface) →
fill polygonsPath → destination-in surface → multiply at 0.45 *
strength back to the main ctx.`

Any link broken = no daylight bridge shadow. The overlays in 38.1
are how we identify which link.

## Things explicitly NOT to do

- Don't tune kill rectangles on the figure-8 hoping for visual
  improvement. That was P106; it failed because the figure-8 lobes
  cross at angles where the kill geometry hits unrelated chunks.
- Don't edit `maskBakedToRoad` and the occluder loop in the same
  commit. Bisect-friendly = one consumer at a time.
- Don't claim "fixed" based on probe-passing alone. The user-visible
  result on `litCanvas-L0.png` (compared against the 2026-06-03
  annotated baseline) is the source of truth.

## User-annotated baseline images

- 2026-06-03 baseline (BLUE + RED rectangles): user-shared via chat.
  If the image isn't already in the repo, ask the user to save it
  next to `agent-docs/visual-probes/wh00p-lighting/` so the
  investigation has an in-repo reference rather than a chat artifact.

## Tracker dates

- 2026-06-03: epic opened after P105/P106 reverted.
- 2026-06-03: 38.1 instrumentation shipped (commit `f7404b8`).
- 2026-06-03: 38.2 findings recorded below.
- 2026-06-03: 38.2 follow-up — surface-mask hypothesis was WRONG.
  Actual Bug B root cause: `ShadowRenderer` read
  `(track as unknown as { extraLayerForRender }).extraLayerForRender`,
  which silently became `undefined` after E34.2 (`5381609`) moved
  the field from Track to TrackLayerGeometry. Three call sites
  (lines 63, 219, 783) all read `undefined`, so every chunk was
  treated as L=0 and no projected silhouettes ever entered
  `polygonsPath`. Surface-mask notches are real but not load-
  bearing — they would have started mattering once shadows
  actually existed. 38.3 fix is the broken-cast repair; surface
  mask deferred unless a future probe shows visible artifacts at
  the notch boundary.

## 38.2 — Findings from the 38.1 overlays

### Bug B (daytime bridge shadow missing) — root cause CONFIRMED

Evidence in `agent-docs/visual-probes/wh00p-lighting/`:

- `surface-mask-L0.png` — the L=0 layer canvas (alpha-bearing region)
  has **two big white NOTCHES** exactly where the wh00p bridges sit.
  The L=0 ribbon does NOT extend under the bridge area at all on
  this canvas. So the L=0 "surface" mask is missing the under-bridge
  road.

- `composite-noon-bridge.png` + `overlay-day-bridge-shadow.png` —
  at noon (`lightState = { angle: 270, elevation: 0.62,
  shadowStrength: 1 }`), the bridge silhouette projects ~80 world
  units west (`projSx = -1.613, projSy = 0`). The overlay draws the
  projected silhouette in red. The composite underneath shows
  **no darkening** inside that silhouette.

- `report.json → dayBridgeMeta.sampleAtBridgeShadow` vs
  `sampleAtRoad`: both pixels are `(60, 60, 60, 255)` —
  **identical**. Quantitative proof the shadow pass produces zero
  darkening at the expected shadow location.

#### Code path that fails

`ShadowRenderer.drawShadowsForReceiver` (`src/render/ShadowRenderer.ts:37`)
does:

```
1. fill polygonsPath into off-screen shadow canvas    (works — polygon exists)
2. sctx.globalCompositeOperation = 'destination-in'
3. sctx.drawImage(surface, 0, 0)                      ← KILLS THE SHADOW
4. ctx.drawImage(shadowCanvas, 0, 0) with 'multiply'  (no-op if shadow is empty)
```

`surface` = `WorldRenderer.layerCanvases.get(0)` =
`src/render/CompositeRenderer.ts:175`. Built per-frame by the
per-layer paint pass that paints L=0 chunks onto an offscreen
canvas. The under-bridge region is **not painted there** because
when L=1 bridge chunks cover that XY, the L=0 chunk geometry is
cut to avoid double-paint at the seam. The "cut" leaves alpha=0
in the surface canvas at exactly the area the bridge would shadow.

#### Why this is a regression of unknown vintage

The "cut L=0 under bridge" behaviour was added when the layer
compositing system moved to per-layer offscreen canvases. The
shadow code's `destination-in surface` clip assumes the surface
covers all the road that should receive shadows, but it actually
only covers the road that's "exposed" (visible) at that layer.
For daytime shadows from above, the receiver area should be the
road regardless of whether a higher-layer chunk currently covers
it visually — because the shadow falls on the road, not on the
bridge.

#### Candidate fixes (38.3)

1. **Build a separate "road footprint" mask per layer that ignores
   higher-layer cutouts** and use it as the destination-in clip in
   the shadow pass. The layer canvas keeps its current shape (used
   for visible road painting); a new "shadow receiver mask" is the
   union of all road chunks at that layer including the cut areas.
2. **Skip the destination-in clip entirely on receiver layers.** The
   shadow gets multiplied into the main ctx anyway, which is already
   painted with the surface canvas; pixels outside the road will be
   black/bg-colored, and `multiply` with black is black — no visible
   damage. *But this means bridge shadows could darken the BG sky
   pixels — not desired.* So a dedicated receiver-road mask is the
   cleaner fix.
3. **Carve the bridge area OUT of the projected polygonsPath instead
   of out of the surface mask.** The bridge above projects shadow
   PAST its own footprint (offset by 80 units); the area UNDER the
   bridge itself is already visually covered by the bridge, so no
   shadow is needed on the L=0 surface there anyway. Only the
   shadow offset region needs to clip to the "road that's actually
   visible at L=0 + the road under the bridge".

Recommended approach: **#1**. Track exposes a new
`getRoadShadowReceiverMask(L)` that paints all L=0 chunks
(uncut) into a canvas the shadow pass uses for `destination-in`.
The layer canvas stays as-is for visible composition.

### Bug A (night L=0 chunk-seam artifacts) — partial findings

`overlay-night-shadows.png` shows the bake-time projected silhouettes
of L=1 occluders. Visually I can see:

- The lit canvas shows lamp halos under both bridges (lamps placed
  on the L=0 road, lit at the L=0 receiver Z).
- The projected silhouettes I drew (purple + green large tear-drops)
  overlay correctly — they show *projection rays*, not the actual
  shadow region. PointLightGL computes the shadow as the
  caster-polygon's union intersected with the light cone; my overlay
  just shows the projection of each caster vertex.

What's still needed for Bug A (defer to a follow-up sub-story or
return after 38.3 lands):
- The exact BLUE / RED rectangle coordinates from the user's
  annotated screenshot. Without those, "is there a leak HERE" is
  guesswork.
- A bake-time dump of PointLightGL's per-lamp shadow region (the
  intermediate canvas BEFORE the lamp halo is composited). That
  would show exactly which areas the shadow code believes are
  in-shadow at L=0 for each lamp.

Visual eyeball comparison of `litCanvas-L0.png` vs the user's
2026-06-03 baseline does suggest:
- The dark "bridge crossing" rectangles in the lit canvas are
  mostly uniform; if the RED gap exists it's small.
- The "BLUE dark stripe at ramp foot" is visible as a sharp seam
  between the dark ramp/bridge area and the surrounding lit road.
  This is the seam-overshoot the chunker's `overlap = 2` produces,
  unchanged by reverting P105/P106 (those didn't help, but they
  also didn't *cause* this — it was already there).

The cleanest Bug A fix probably requires changing the chunker's
seam overlap from sample-count to a world-distance overlap matched
to the ramp's `seamDepth`. That's a deeper change than P105's bake-
private snap. Plan for 38.4 — confirm via a per-lamp shadow region
dump first.
