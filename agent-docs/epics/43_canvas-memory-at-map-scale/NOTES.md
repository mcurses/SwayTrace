# E43 — Notes

## Origin

User-directed perf push (2026-06-11) targeting iPhone. Analysis findings:

- Default `mapSize` 5000×4000 (`src/editor/Serializer.ts:140`) → 80 MB per full-map canvas backing store.
- Track layer canvases: one per road layer at full mapSize (3 layers ≈ 240 MB).
- Trail TiledCanvas: 1024-px tiles but the **constructor eagerly allocates the whole grid**; an old comment in CompositeRenderer ("terrain-only layers each allocate ~280 MB of empty trail tiles") shows this bit before — the lazy accessor only deferred the object creation, not the grid.
- iOS Safari has a per-page canvas memory budget (historically ~256–384 MB depending on device/OS). Exceeding it does NOT always crash — it evicts backing stores, and re-rasterizing/re-uploading shows up as irregular frame spikes. Invisible on a 32 GB M4.
- P125 lesson (memory): verify with data before remediating → S43.1 (instrumentation + baseline capture) lands FIRST.
- P127 already caches per-layer chunk AABBs — reuse for content-sized allocation.

## Known sharp edges

- `ShadowRenderer` uses the layer surface canvas as a `source-in` mask at map origin; any origin change must be applied symmetrically there.
- Trail probes 02–07 + replay-flicker + mountain-brush + ramp-leak R3 + session-reload are **pre-existing failures** (verified identical with/without P127 — see PATCHES.md P127). Baseline = 8 pass / 9 fail.
- `RampTrailGL` sizes its GL canvas from mapSize; out of scope here unless it blocks (note if touched).

## Decisions

- Lighting bake already sizes to `lightingWorldRect` — audit it in S43.1, leave it alone otherwise.
- No DPR / main-canvas resolution changes in this epic.
