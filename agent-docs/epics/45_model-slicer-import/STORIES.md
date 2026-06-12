# E45 — Model Slicer Import (render-based 3D → stacked layers)

**Goal:** let the user drop a textured 3D model (.glb/.gltf) into the editor and get back a
stacked mono-colored layer feature — the model sliced into N horizontal slabs, each slab
reduced to closed polygon contours plus ONE representative color extracted from the model's
textures/vertex colors. The result is placed on the map and rendered by the existing 2.5D
terrain pipeline, exactly like mountains. The 3D model itself never enters the game bundle
or the TrackBundle — only the baked polygons + colors are stored.

**Approach (render-based, decided after research 2026-06-12):** no geometric mesh slicing.
The importer renders the model slab-by-slab with an orthographic top-down camera into an
offscreen WebGL canvas (three.js, lazily imported — editor-only chunk):

- **Mask pass** per slice → binary coverage mask → marching squares (`d3-contour`, already a
  dep) → polygon rings with holes → Douglas-Peucker simplify → normalized local coords.
  Two mask modes:
  - `cross-section` (default): clip everything above the cut height, render **back faces
    only** — visible backfaces mark solid interior (standard GPU capping trick). Exact filled
    cross-sections for closed meshes; a torus keeps its hole, a tree keeps a wide canopy
    over a thin trunk.
  - `silhouette`: render only geometry inside the slab band, both faces, mask = covered
    pixels, optional "fill holes" toggle. Fallback for open/non-watertight meshes and
    alpha-card foliage where capping breaks.
- **Color pass** per slice → render the slab band textured & unlit → average (or dominant)
  color of covered pixels = the slice's mono color, with optional saturation/lightness
  adjustment because texture averages tend to go muddy.

**Why this lands cheaply:** `MountainBlob` (P037, `src/editor/mountainMetaball.ts`) is already
"arbitrary closed polygon on a layer + one fill color + cached Path2D + AABB cull", baked at
`Track.setTerrainFeatures` time and drawn by `CompositeRenderer`. The sliced feature emits
pre-baked polygons into that exact pipeline — near-zero new per-frame render code, and the
runtime cost model is identical to mountains.

## Findings Reference

- `src/editor/mountainMetaball.ts` — `MountainBlob` shape + `computeMountainBlobs()` bake;
  the slicer's output must flow into this per-layer blob map. Note: blobs are currently
  outer-ring-only (holes dropped) — E45 adds hole rings (evenodd Path2D at the single
  lazy-fill site in `CompositeRenderer`).
- `src/components/Playfield/TrackTerrainFeatures.ts` — feature → ringsByLayer/blobsByLayer
  caches; `getUsedLayers()` must include sliced-feature layers so mountain-only-layer
  composite passes work.
- `src/render/CompositeRenderer.ts:472-500` — P054 blob fill loop (AABB cull + lazy Path2D).
- `src/render/ShadowRenderer.ts:57,162,712` — three `getTerrainFeatures()` loops that assume
  `kind === 'mountain'` fields (baseRadius etc.); must guard / handle the new kind.
- `src/editor/EditorState.ts:79-115` — `TerrainFeature` (currently mountain-only); becomes a
  discriminated union. `TrackBundle.terrainFeatures` already serializes the array.
- `src/editor/mountainTerrain.ts` — `expandMountainRings` guards `kind !== 'mountain'`
  already; pattern for per-kind expansion.
- `src/editor/Serializer.ts` — bundle validation; new kind must round-trip.
- `src/editor/react/` — Mantine editor panels (`Inspector.tsx`, `inspectorWidgets.tsx`,
  `LayerPanelReact.tsx`) to host import dialog + post-placement editing.
- `scripts/visual-probe.mjs` + `scripts/probes/` — headless probe infra for GL-path
  verification (jest/jsdom has no WebGL).
- `agent-docs/findings/state-contract.md` — update when the bundle gains the new feature kind.
- Deps: `d3-contour` + `polygon-clipping` already present; **three.js must be added** and
  loaded via dynamic `import()` so it lands in a lazy editor-only webpack chunk (bundle size
  is a live concern — 36 MiB, see E44 follow-ups).

## Non-Goals (this epic)

- Collision from slices — sliced features are visual-only, exactly like mountains.
- Animation/skinning, Draco- or KTX2-compressed glTF (needs extra decoders), .obj/.fbx.
- Storing mesh data in the TrackBundle or shipping three.js in the game bundle.
- Per-slice textures/patterns — mono-color per slice is the point of the aesthetic.
- Geometric (mesh-math) slicing of any kind.
- Reusing slices as gameplay layers/transitions (no ramps onto a sliced model).

## UX design (affordances the stories implement)

1. **Entry points:** "Import 3D model…" button in the editor sidebar + drag-and-drop of a
   .glb file anywhere onto the editor canvas opens the import dialog.
2. **Import dialog (Mantine modal):**
   - File picker / drop zone; shows model stats after load (tri count, bbox, source name).
   - **Live stacked preview** rendered through the real blob pipeline (what you see is what
     the game draws), re-sliced ~150 ms debounced on any param change. Shows per-slice
     swatch strip + total vertex count, with a soft warning when the simplified vertex
     budget is exceeded.
   - Params: slice count, up-axis (Y default / Z for Blender exports, flip toggle), mask
     mode (cross-section / silhouette + fill-holes), detail (simplify tolerance), min-area
     speck cull, color mode (average / dominant), saturation & lightness adjust.
   - Last-used params remembered (localStorage) for the next import.
3. **Placement:** "Place" closes the dialog and drops the feature at the viewport center,
   selected, ready to drag — same interaction grammar as mountains.
4. **Post-placement editing (Inspector):** position (drag), footprint scale, yaw rotation
   (cheap 2D transform — top-down ortho means yaw never needs a re-slice), baseLayer,
   layerGap, and **per-slice color swatches** (click → color picker, overrides extracted
   color). "Re-slice…" reopens the dialog with stored import params (file must be re-picked;
   browsers can't retain it). Delete + undo/redo via existing history.
5. **Reproducibility:** the feature stores `sourceName` + full `importParams` as metadata so
   a re-import with tweaked settings starts from the previous configuration.

## Stories

### S45.1 — Slice geometry + color core (pure, no GL)

New pure modules under `src/editor/slicer/`:

**ACs:**
- [x] `maskToSlicePolygons(mask, w, h, opts)`: binary mask → polygon rings **with holes**
  via `d3-contour`, Douglas-Peucker simplification with configurable tolerance, min-area
  cull, and pixel→normalized-local-coords mapping (footprint centered at origin, unit
  scale). Unit tests: filled disk → 1 ring no holes; annulus → ring + hole (kept in
  cross-section mode, droppable via fillHoles); two disjoint blobs → 2 polygons; speck
  below min-area culled; simplify tolerance monotonically reduces vertex count; a known
  square mask maps to expected coords.
- [x] `extractSliceColor(rgba, opts)`: average and dominant (coarse histogram) modes over
  covered pixels only, plus saturation/lightness adjustment; deterministic unit tests on
  synthetic buffers (solid color → itself; half red/half blue → average vs dominant
  differ as expected; empty coverage → null so caller can fall back to nearest non-empty
  slice).
- [x] Slice plan math as pure functions: N slice heights from a bbox + axis/flip choice,
  per-slice slab bounds, ortho frustum extents, world-pixel mapping — unit-tested.
- [x] `npm run build`, `typecheck`, `lint`, full suite green (no baseline regressions).

### S45.2 — ModelSlicer (three.js offscreen renderer, lazy chunk)

**Refined (epic-start analysis):** `tsconfig.json` has `"module": "commonjs"`, which
compiles dynamic `import()` to `require()` and defeats webpack code-splitting. Enabling
change: `"module": "es2020"` for the build, with a `ts-jest` tsconfig override
(`module: commonjs`) in jest.config.js and a `"ts-node": { "compilerOptions": { "module":
"commonjs" } }` block so `npx ts-node server.ts` keeps working. webpack `output` gains an
explicit `chunkFilename`. This is NOT a tsconfig-flag loosening (no checks weakened).

**ACs:**
- [x] Build plumbing: tsconfig `module: es2020` + ts-jest/ts-node commonjs overrides;
  webpack `chunkFilename`; `npm run build`, `typecheck`, `npm test`, and a `ts-node`
  server smoke all green after the change (committed separately as its own chore).
- [x] `three` added as a dependency; all editor code reaches it only through dynamic
  `import()` — webpack emits a separate async chunk; the game-entry asset (`bundle.js`)
  size is unchanged within noise (compare webpack asset output before/after).
- [x] `ModelSlicer.slice(file, params): Promise<SlicePlan>` — loads .glb/.gltf via
  GLTFLoader, normalizes (bbox-center, unit footprint), renders per-slice mask pass
  (cross-section backface-capping mode AND silhouette slab mode) and color pass (unlit,
  textures/vertex-colors intact) at fixed offscreen resolution, feeds S45.1 cores, returns
  slices (polygons+holes+fillCss) + model stats. Empty slabs are skipped with layer
  indices preserved.
- [x] Renderer/context lifecycle: one shared WebGL context, disposed on dialog close;
  re-slicing reuses it; load/parse errors surface as user-readable messages (bad file,
  unsupported compression) — never an unhandled rejection.
- [x] Pure parts (param plumbing, slice loop ordering, fallback color chaining) unit-tested
  with an injected fake render backend; real-GL correctness is covered by the S45.5 probe
  (jsdom has no WebGL — exception noted per workflow).

### S45.3 — `SlicedModelFeature` in the bundle + runtime rendering

**ACs:**
- [x] `TerrainFeature` becomes a discriminated union: existing mountain shape (unchanged
  serialization) + `kind: 'model'` carrying `x, y, scale, yawDeg, baseLayer, layerGap?,
  slices: { polygon, holes?, fillCss }[]` in normalized local coords, plus `sourceName?` /
  `importParams?` metadata. Existing tracks load byte-identical.
- [x] Blob bake handles the new kind **inside `computeMountainBlobs`** (slices transform
  scale/yaw/translate into world-space `MountainBlob`s on `baseLayer + i * layerGap`, no
  metaball field) — this single seam covers BOTH the game (`TrackTerrainFeatures.
  setFeatures`) and the editor preview (`EditorRenderPipeline` line ~143) automatically.
  `aabb` + `simplePolygon` populated; bake is pure and unit-tested (transform correctness,
  layer assignment, holes carried through).
- [x] `MountainBlob` gains optional `holes`; BOTH path-build sites render them evenodd —
  the lazy `getOrBuildBlobPath` (game) and `EditorRenderPipeline`'s inline path build
  (~line 279). Mountains (no holes) render byte-identical (probe baseline holds).
- [x] `TrackTerrainFeatures.getUsedLayers()` includes sliced-feature layers. Shadows: the
  blob-projection loops (`getAllMountainBlobs`) pick up model blobs with zero changes;
  the work is (a) the static-caster early-exit (`ShadowRenderer` ~line 57) recognizes
  model features via their top layer, (b) the two per-feature anchor-ellipse loops
  (~162, ~712) emit an equivalent footprint-radius ellipse for model features (prevents
  the P040 high-layer speck artifact), unit-tested at the pure-math level where possible.
- [x] Serializer round-trip test (bundle with a sliced feature survives export → import);
  `agent-docs/findings/state-contract.md` updated.

### S45.4 — Editor: import dialog, placement, post-placement editing

**ACs:**
- [x] Import dialog per UX design above: file pick + dialog drop zone (canvas drag-drop is
  optional polish), param controls, debounced live stacked preview through the real blob
  bake, per-slice swatch strip, vertex-budget warning, last-used params persisted.
  Wiring follows the established chrome pattern: new `EditorUICallbacks` entries +
  `EditorChromeAdapter` state, modal hosted by `EditorChrome`.
- [x] "Place" inserts the feature at viewport center via `EditorState.addTerrainFeature`
  + `commitHistory` (undoable); feature is selectable (`selectedTerrainFeatureIds` set —
  hit test extended for model footprints), draggable, deletable like a mountain. Edit ops
  live in a new `EditorModelOps` mirroring `EditorMountainOps`.
- [x] Inspector gains a model-feature panel (pattern: `MountainStatsPanel`): x/y, scale,
  yaw, baseLayer, layerGap, per-slice color swatches with picker override (mutates
  `slices[i].fillCss`), "Re-slice…" reopening the dialog seeded from stored
  `importParams`.
- [x] Editor preview canvas renders sliced features through the same blob path as the game
  (no editor-only divergence).
- [x] State changes go through EditorState/history (undo/redo covered by a test at the
  state level); UI smoke-level tests where the existing panel test patterns allow.

### S45.5 — Fixture, end-to-end probe, perf + docs

**ACs:**
- [x] Committed test fixtures: small generated .glb files (vertex-colored cone; torus for
  holes; a "tree" — narrow trunk + wide canopy — for the undercut case) + the generator
  script under `scripts/`.
- [x] New probe `scripts/probes/25-model-slicer.mjs`: drives the editor headless, imports
  the fixtures, asserts slice count / hole presence / extracted colors within tolerance,
  places the feature, screenshots editor + game render, and verifies the mountain
  baseline probes still pass (blob path untouched for mountains).
- [x] Perf sanity: bake time for a placed feature and per-frame composite cost recorded in
  NOTES; per-frame cost must be mountain-equivalent (no new per-frame allocations in the
  fill loop).
- [x] Docs: findings file `agent-docs/findings/model-slicer.md` (architecture, mask-mode
  tradeoffs, known limitations), EPICS/PROGRESS updated, NOTES finalized.
