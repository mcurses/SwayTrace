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
