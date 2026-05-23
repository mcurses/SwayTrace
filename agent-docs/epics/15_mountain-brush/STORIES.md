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

## Story 15.5 — Multi-mountain select + bulk edit (follow-up 2026-05-24)

User ask: "selecting mountains still does not work. goal is to be able
to bulk-edit their stats (or individually on single select)". Marquee
currently only picks centerline nodes; mountains support single-select
only and have no stats editor.

- [x] `selectedTerrainFeatureIds: Set<string>` alongside the existing
  primary id. Single-click replaces; Shift+click toggles.
- [x] Marquee mouseup unions mountains whose center lies inside the rect
  into the selection (additive on Shift, replace otherwise). Selection
  may mix nodes + mountains; both kinds render highlighted.
- [x] Plain drag on any selected mountain moves the entire mountain
  selection by the same delta. Shift+drag scales each mountain around
  its own center (radius follows cursor distance from the *anchor*
  mountain center, then applied as a ratio to the rest).
- [x] Backspace in V tool deletes every selected mountain (in one
  history entry) — currently only deletes the single primary.
- [x] EditorUI shows a "Selected mountain(s)" panel whenever
  `selectedTerrainFeatureIds.size > 0`. Inputs: `Base layer`, `Peak
  layer`, `Base radius`, `Seed`. With a single selection, inputs show
  that mountain's values; with multi-select, an input shows the shared
  value or is left blank when values differ. Editing an input writes to
  every selected mountain and commits a single history entry.

## Story 15.6 — Ring spacing prop (follow-up 2026-05-24)

User ask: "I want mountains to range from −20 to +5 but I don't
really need 25 layers, just the size." Currently the mountain renders
one ring per layer between `baseLayer` and `peakLayer` — a `-20 → +5`
mountain emits 26 rings, which is expensive and visually dense
without adding much. Add a `layerSpacing` prop that controls *how
many layers between adjacent rings* so visual span and ring count
decouple.

- [ ] `TerrainFeature` grows `layerSpacing?: number` (integer ≥ 1,
  default `1` — preserves today's behavior). Example: `baseLayer=-20`,
  `peakLayer=5`, `layerSpacing=5` → rings at layers `-20, -15, -10,
  -5, 0, +5` (6 rings instead of 26).
- [ ] `expandMountainRings()` in `src/editor/mountainTerrain.ts`
  walks `baseLayer → peakLayer` stepping by `layerSpacing` (clamped
  to ≥ 1). Peak always rendered even if it doesn't land on the
  stride boundary.
- [ ] `mountainLayers()` (used by `getUsedRenderLayers`) returns the
  same stepped set so per-layer canvases match what gets rendered.
- [ ] React `MountainStatsPanel` adds a `NumberInput` for
  "Layer spacing", `[1, 20]`, step `1`. Bulk-edit aware like the
  other fields (blank when mixed across multi-select).
- [ ] `MountainBrushPanel` (placement settings) adds the same input
  so newly-placed mountains pick up the user's preferred spacing.
- [ ] Bundle save / load round-trips the field; missing → `1`.

## Out of scope (intentional MVP cuts)

- Collision: cars can still drive "through" a mountain visually. The road's existing walls keep cars on track; mountains are placed off-road by the user.
- Procedural noise heightmap: rings are concentric ellipses with mild radius wobble, not real terrain noise.
- Multi-shape brushes (cliffs, valleys, ridges): only `kind: 'mountain'` for now.
- Texturing / sprites: solid fill colors only.
- Editing a placed mountain after the fact: click another spot to add; Delete removes the closest. No drag-to-move yet.
- Per-mountain seed editor: seed is `Date.now()` at placement time; users get variety for free.
