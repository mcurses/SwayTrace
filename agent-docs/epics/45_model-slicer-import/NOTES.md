# E45 — Notes

## Pre-epic research (2026-06-12)

User goal: paste complex shapes onto maps by slicing real textured 3D models into the
existing mono-colored layer system ("jede nth Scheibe, medium color pro Slice").

Survey result: stacked-slice geometry tools exist (Kiri:Moto laser mode, Snapmaker Luban,
Slicer for Fusion 360, trimesh `section_multiplane`) but none extract per-slice colors from
textures, and none emit anything our editor can ingest. Decision: build a render-based
importer in the editor — render slabs top-down orthographically, mask → marching squares →
polygons, covered pixels → average color. Sidesteps non-watertight-mesh geometry problems
AND makes color extraction trivial (it's pixel averaging).

## Key architecture facts (read 2026-06-12)

- `MountainBlob` (P037) is the perfect output target: `{ layer, polygon, simplePolygon,
  aabb, fillCss, strokeCss, path? }`, baked at `setTerrainFeatures` time, drawn by
  `CompositeRenderer` with P054 AABB cull + lazy Path2D. Sliced models emit pre-baked
  blobs — no metaball field, no new per-frame render path.
- Blobs are outer-ring-only today ("each polygon's outer ring becomes one MountainBlob",
  mountainMetaball.ts:256). Holes (torus, arches) need an optional `holes` field +
  evenodd Path2D at the one fill site.
- `TerrainFeature` is mountain-only but `expandMountainRings` already guards on `kind`,
  and `TrackBundle.terrainFeatures` serializes the array — union extension is cheap.
- ShadowRenderer has three `getTerrainFeatures()` loops (57, 162, 712) reading
  mountain-specific fields — must guard.
- `d3-contour` + `polygon-clipping` already deps (mountainMetaball uses d3-contour).
  three.js is NOT a dep yet; must be a lazy editor-only chunk (game bundle is 36 MiB,
  bundle size is a live E44 follow-up concern).
- Mountains are placed via brush tool (E15) and edited via React Inspector (E16).

## Mask-mode reasoning

- **Cross-section (backface capping):** clip above cut height, render back faces only;
  backface-visible pixels = solid interior. Exact for watertight meshes; preserves real
  holes (torus) and undercuts (tree canopy wider than trunk — undercuts are fine in the
  2.5D top-down view, layers just stack).
- **Silhouette (slab band):** hollow shells viewed top-down show only wall rings (e.g. a
  sphere shell's equator slab = thin annulus, not a disk) → needs a fill-holes toggle.
  Kept as fallback for open meshes / alpha-card foliage where capping is wrong.
- Yaw rotation after import is a pure 2D polygon rotation (top-down ortho ⇒ rotating the
  model about the up axis ≡ rotating the slices) — so yaw lives in the Inspector and
  never re-slices. Up-axis / slice-count / detail / color changes DO require re-slice.

## Open questions (resolve during implementation)

- three.js version pin + GLTFLoader import path under webpack/ts config.
- Offscreen render resolution default (start 512², revisit if contours look chunky).
- Whether `simplePolygon` decimation target (64) is OK for sliced shadows or needs the
  full detail polygon.
- Fixture generation: hand-write minimal glTF JSON (vertex colors, no textures needed for
  cone/torus) vs. three GLTFExporter in node.

## Epic-start source read (Step 3, 2026-06-12)

- **Editor preview shares the bake**: `EditorRenderPipeline` calls `computeMountainBlobs`
  directly (line ~143, cache keyed on `EditorState.updatedAt`). Extending that ONE
  function to `kind: 'model'` covers game + editor preview. Its inline blob path build
  (~line 279) must learn holes alongside `getOrBuildBlobPath`.
- **Shadows are mostly free**: both shadow passes project from `getAllMountainBlobs()`
  generically. Only the static-caster early-exit (~57) and the two anchor-ellipse
  feature loops (~162 receiver, ~712 ramp) are kind-gated.
- **Build blocker found**: tsconfig `module: commonjs` → dynamic import() compiles to
  require() → no code splitting. Fix: module es2020 + ts-jest override (commonjs) +
  tsconfig "ts-node" block (commonjs) for `npx ts-node server.ts` + webpack chunkFilename.
- **Chrome wiring pattern**: `EditorUICallbacks` (editorChromeTypes.ts) + `IEditorChrome`
  push interface + `EditorChromeAdapter` state + ops class (`EditorMountainOps` model,
  ~160 lines, takes EditorManager as `any`). History via `commitHistory(kind)` per edit.
- **Serializer.validateBundle** doesn't inspect terrainFeatures shape — new kind
  round-trips without validator changes (still add the round-trip test).
- **jest**: ts-jest + moduleNameMapper for d3-contour/d3-array ESM→UMD. three.js in
  tests: avoid importing real three in jest (ESM); keep ModelSlicer's GL core behind an
  injected backend interface so unit tests never load three.
- `EditorState` has add/remove/clearTerrainFeature but no update — Inspector edits mutate
  the feature object + markDirty + commitHistory (the EditorMountainOps pattern).
