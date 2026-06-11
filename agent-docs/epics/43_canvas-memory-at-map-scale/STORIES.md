# E43 — Canvas Memory At Map Scale

**Goal:** stop allocating canvas backing stores at full `mapSize` resolution when content occupies a fraction of the map. Default map is 5000×4000 → **80 MB per full-map canvas**; with per-layer track canvases + trail tile grids + lighting bakes a multi-layer track plausibly exceeds iOS Safari's per-page canvas budget, causing silent backing-store eviction and re-upload stalls (felt as jank) even when it doesn't crash. Desktop M4 never notices; iPhone does.

**Why now:** P127 gave us cached per-layer chunk AABBs — the exact data needed to size layer canvases to content.

## Findings Reference

- `src/runtime/TrackLifecycle.ts` (`renderLayerCanvases`) — allocates one `mapSize`-sized canvas per road layer.
- `src/utils/TiledCanvas.ts` constructor — **eagerly allocates the full tile grid** covering `mapSize` (20 tiles × 4 MB at default map = 80 MB per trail layer, even if the car only ever drove through 3 tiles). The lazy `trailsForLayerOrNull` accessor (E13.x) only avoids creating the *TiledCanvas object* for untouched layers; once a single stamp lands, the whole grid materializes.
- `src/components/Playfield/Track.ts` / `TrackLayerGeometry.ts` — `getLayerChunkAABB(L)` (P127) returns the padded content AABB per layer.
- `src/components/Playfield/TrackLightingBake.ts` — bakes at `LIGHTING_BAKE_RES_FACTOR` (0.5) of the lighting world rect (already content-sized via `lightingWorldRect`; verify, don't change).
- `src/render/CompositeRenderer.ts` — `ctx.drawImage(surface, 0, 0)` assumes layer canvases are map-origin-aligned.
- `src/render/ShadowRenderer.ts` — uses the layer surface as a `source-in` road mask; same origin assumption.

## Non-Goals (this epic)

- WebGL composite (that's E44).
- Reducing the MAIN canvas resolution / DPR games.
- Changing lighting bake resolution or trail visual behavior.

## Stories

### S43.1 — Canvas memory audit instrumentation

**Findings Reference:** no existing way to see total canvas memory; P125 lesson says verify with data before remediating.

**ACs:**
- [x] New pure module `src/debug/canvasMemory.ts`: given a list of `{ category, width, height }` entries, returns per-category and total byte estimates (w × h × 4). Unit-tested. (5 tests; also supports precomputed `bytes` for sparse tile grids.)
- [x] `AgentFacade` (or `window.__SWAYTRACE_AGENT__`) gains `dumpCanvasMemory()` returning the categorized report for: main canvas, per-layer track canvases, track reference canvas, trail tiles (allocated count vs grid capacity), lighting bake canvases, minimap, shadow/lamp scratch canvases. (Plus RampTrailGL/rampLightGL as `glPass`.)
- [x] When `?debug=1`, a `canvasMemory` event is emitted to live-debug once after each track load (not per frame). (`TrackLifecycle.loadTrack` tail.)
- [x] Captured baseline numbers for fixture tracks (`autofig8`, `user-new-track`) recorded in `agent-docs/findings/canvas-memory.md` BEFORE S43.2/S43.3 land (the before/after evidence). (635.6 MB / 915.3 MB — probe `23-canvas-memory`.)

### S43.2 — TiledCanvas lazy tile allocation

**Findings Reference:** `TiledCanvas` constructor allocates every tile up front; trails only ever touch tiles the car drove through.

**ACs:**
- [x] Tiles are stored sparsely and a tile's backing canvas is created on first `paint()` touch; `drawTo` / `fadeOut` / `getContentBounds` iterate only allocated tiles. (Sparse `Map` keyed `tileY*tilesX+tileX`; `overlayImage` + `extractRegionAsCanvas` also sparse; new `forEachAllocatedTile` iterator; `AgentFacade.dumpTrailsCanvas` migrated off the dense array.)
- [x] Rendering behavior is byte-identical for painted regions (unit tests with a stubbed `document` assert: painting one corner allocates only the touched tiles; `drawTo` blits exactly the allocated tiles at the same offsets as before; un-painted regions draw nothing). (8 tests in `TiledCanvas.lazy.test.ts`.)
- [x] `dumpCanvasMemory()` reports allocated-tile count and capacity per trail layer. (Probe shows 2/32 and 2/56 allocated on fixtures → trails 115.4/210.3 MB → 8.4 MB.)
- [x] Existing trail unit tests + visual probe suite stay at baseline (trail probes 02–07 are pre-broken at the harness level — compare against the documented P127 baseline, not zero failures). (Baseline held; 14-ramp-leak R3 observed flaky pass/fail across runs, pre-existing either way.)

### S43.3 — Layer canvases sized to content AABB

**Findings Reference:** `TrackLifecycle.renderLayerCanvases` + `CompositeRenderer` origin assumption + `ShadowRenderer` mask usage.

**ACs:**
- [x] Per-layer track canvases allocate at the layer's padded chunk AABB (`track.getLayerChunkAABB(L)`, clamped to map bounds) instead of full `mapSize`; each carries its world origin. (`computeLayerCanvasRect` + `LayerSurface` type.)
- [x] Layer 0 with legacy primary bounds keeps correct sizing (AABB includes primary boundaries — P127 already merged them).
- [x] `CompositeRenderer.compositeTrack` draws each surface at its origin; `ShadowRenderer`'s road-mask `destination-in` pass and the lit-canvas pass produce identical output (probe-verified: 10/11/13/20/21 green).
- [x] `Track.drawLayer` (and any other writer into layer canvases) paints with the origin offset applied; a layer whose AABB equals the map keeps byte-identical behavior. (Offset via `setTransform` in `renderLayerCanvases`; `samplePixelLayer` maps world→local.)
- [x] Fallback: when a layer has no chunk AABB (null), allocate at `mapSize` as today (conservative). (4 unit tests on the rect helper.)
- [x] Full visual probe suite identical to the P127 baseline (8 pass / 9 pre-existing fails); lighting probes 11/13/20 must stay green. (Held; bonus: merged `trackRef` canvas retired to a 1×1 stub after consumer audit — write-only in practice.)

### S43.4 — Before/after verification + budget doc

**Findings Reference:** `agent-docs/findings/canvas-memory.md` (created in S43.1).

**ACs:**
- [x] `dumpCanvasMemory()` after-numbers recorded for the same fixtures; multi-layer fixture shows a ≥40% total canvas memory reduction (if the measured reduction is lower, document why and what dominates). (autofig8 −75.0%, user-new-track −72.7%.)
- [x] `agent-docs/findings/canvas-memory.md` documents: per-category before/after, the iOS Safari canvas-budget rationale, and what remains map-sized (and why). (Plus the probe-ordering caveat for trails detail.)
- [x] Jest suite + typecheck + build green at baseline.
