# E15 — Mountain brush (terrain feature)

User ask (2026-05-23, verbatim translation): "Mountains Brush. I just
set the height — e.g. layer 2 — and a brush makes a mountain out of
multiple parallax layers automatically. You'd probably want to set the
minimum layer too, so the topmost layer is small and the lower layers
get bigger. Goal: drive a road between two mountains."

MVP: visual-only terrain that uses the existing 2.5D per-layer composite
to fake elevation. A mountain is a stack of filled rings — biggest at
`baseLayer`, smallest at `peakLayer`. No collision; cars still ride
the road's own walls. Bundle-saveable so saved tracks survive reload.

## Story 15.1 — TerrainFeature data model

- [x] `TerrainFeature` interface in `EditorState.ts`: `{ id, kind: 'mountain', x, y, baseLayer, peakLayer, baseRadius, seed }`.
- [x] `TrackBundle.terrainFeatures?: TerrainFeature[]` optional field (legacy bundles round-trip with the field undefined / cleared).
- [x] EditorState carries `terrainFeatures: TerrainFeature[]` with `add / remove / clear / set` helpers + `markDirty`.
- [x] `toBundle` / `fromBundle` preserve them.

## Story 15.2 — Mountain rendering

- [x] `mountainTerrain.ts` exports `expandMountainRings(feature, layer) → { x, y, radius, fillCss, strokeCss }[]` — pure, no DOM. Caller paints one ring at a time per layer.
- [x] Each ring's fill lightens as `layer` approaches `peakLayer` (snow-cap effect); base ring is darkest. Slight per-ring radius wobble seeded by `feature.seed` so concentric circles look organic, not stamped.
- [x] `Track.setTerrainFeatures(features)` + `Track.getUsedRenderLayers` returns the union of road chunk layers AND every layer touched by a terrain feature (so empty layers above the road still get a canvas).
- [x] `Track.drawLayer(ctx, layer)` paints any mountain ring whose ring-layer matches the target layer, on top of the road chunks.

## Story 15.3 — Mountain brush in the editor

- [x] New tool `'mountain'` (hotkey `M`) added to `EditorTool` union + toolbar.
- [x] Settings panel in the collapsible Track settings (or its own collapsible): `Base layer`, `Peak layer`, `Base radius`, `Spacing` (for drag-brush stamps).
- [x] Click places a single mountain at the cursor. Drag paints multiple mountains along the path at `spacing` apart. One undo entry per stroke.
- [x] Toast confirms placement count.
- [x] Hotkey help modal lists `M` under Tools.

## Story 15.4 — Runtime + verify

- [x] `Game.applyExtraRegions(name)` forwards `bundle.terrainFeatures` to `Track.setTerrainFeatures`, then `rerenderTrack()` so the layer canvases include the mountains.
- [x] Visual probe places two mountains on a flat track, drives a virtual car between them, samples composite pixels at the mountain centers — expects non-grey terrain fill at the peaks, road grey between them.
- [x] `npm run probe` stays at 6/6 + the new mountain probe.
- [x] Build + typecheck + jest match baseline.

## Out of scope (intentional MVP cuts)

- Collision: cars can still drive "through" a mountain visually. The road's existing walls keep cars on track; mountains are placed off-road by the user.
- Procedural noise heightmap: rings are concentric ellipses with mild radius wobble, not real terrain noise.
- Multi-shape brushes (cliffs, valleys, ridges): only `kind: 'mountain'` for now.
- Texturing / sprites: solid fill colors only.
- Editing a placed mountain after the fact: click another spot to add; Delete removes the closest. No drag-to-move yet.
- Per-mountain seed editor: seed is `Date.now()` at placement time; users get variety for free.
