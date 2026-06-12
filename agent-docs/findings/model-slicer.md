# Model slicer (E45) — architecture + limitations

3D models (.glb/.gltf) import into the editor as **stacked mono-colored
layer features**: the model is sliced into N horizontal slabs, each slab
reduced to closed polygon contours + ONE representative color extracted
from its textures/vertex colors. Only the baked polygons + colors are
stored (`SlicedModelFeature` in the TrackBundle); mesh data and three.js
never enter the game bundle.

## Pipeline

```
.glb file ──▶ threeBackend (lazy webpack chunk: three.js + GLTFLoader)
               │  per slab: mask render + color render (offscreen WebGL,
               │  orthographic top-down, clip planes)
               ▼
            ModelSlicer (pure orchestration, fake-backend unit tests)
               │  mask → d3-contour → simplify → local-coord polygons
               │  color → average/dominant of covered pixels (+sat/light)
               ▼
            SliceResult ──▶ buildSlicedModelFeature ──▶ TrackBundle
                                                          │
            computeMountainBlobs (kind 'model' branch) ◀──┘
               │  placement transform (scale/yaw/translate) only —
               │  no metaball field; slices were baked at import
               ▼
            MountainBlob[] per layer → existing composite + shadow passes
```

Key property: **yaw and scale are 2D placement transforms** (top-down
ortho ⇒ rotating the model about its up axis ≡ rotating the slices), so
the Inspector edits them without re-slicing. Only up-axis / slice-count
/ detail / color params require the source file again ("Re-slice…").

## Mask modes

- **Cross-section (default):** clip everything above the slab-center cut
  height, render BACK faces only — backface-visible pixels mark solid
  interior (GPU capping). Exact for watertight meshes; preserves holes
  (torus) and undercuts (tree canopy wider than trunk — fine in the
  2.5D top-down view).
- **Silhouette:** render only geometry inside the slab band, both faces;
  optional "fill holes". Fallback for open/non-watertight meshes and
  alpha-card foliage, where capping misreads interior.

## Render cost model

Identical to mountains: slices become `MountainBlob`s at
`setTerrainFeatures` bake time (transform-only — cheaper than the
mountain metaball field march), drawn by the existing P054 fill loop
(AABB viewport cull + lazily cached Path2D, holes appended once at path
build). No new per-frame allocations. The import dialog warns above
~6000 stored contour vertices; the Detail slider (Douglas-Peucker
tolerance) is the budget control.

## Verification

- Unit: `slicerCore.test.ts` (17), `modelSlicer.test.ts` (5),
  `modelFeature.test.ts` (9), `modelEditorOps.test.ts` (10).
- End-to-end: `scripts/probes/25-model-slicer.mjs` drives the real UI
  headless (build mode → dialog → file input → live slice via the lazy
  three.js chunk → Place → save → play-mode composite pixel check) over
  generated fixtures (`scripts/gen-slicer-fixtures.mjs`: vertex-colored
  cone, torus, trunk+canopy tree). Asserts slice colors (green base →
  light tip), torus hole survival, undercut survival, and the rendered
  pixel matching the top slice color at noon.
- Parity: probe 24 (glcomposite) still green — mountains render
  byte-identical; model blobs ride the same chain.

## Known limitations (v1)

- Draco/KTX2-compressed glTF unsupported (no decoders bundled) — the
  dialog surfaces the loader error.
- Multi-material meshes use the FIRST material's map/color for the
  color pass (per-mesh, not per-primitive-group).
- Shadow anchor is a footprint ellipse (mountain-equivalent quality);
  blob-projection shadows are exact.
- Slice colors ignore scene lighting by design (unlit render) — the
  Saturation/Lightness dialog sliders are the compensation knobs.
- `simplePolygon` (ramp-shadow decimation target 64) is shared with
  mountains; very spiky slices may lose silhouette detail in ramp
  shadows only.
