# Canvas Memory — E43 findings

Canvas backing stores cost `width × height × 4` bytes. iOS Safari enforces a
per-page canvas memory budget (order of 256–384 MB depending on device/OS);
exceeding it triggers silent backing-store eviction → re-rasterization stalls
felt as irregular jank. A 32 GB M4 never feels this; an iPhone does.

Measured via `__SWAYTRACE_AGENT__.dumpCanvasMemory()` (S43.1), captured by
probe `23-canvas-memory` (drives a short trail burst so trail tiles
materialize, then dumps). Raw reports:
`agent-docs/visual-probes/canvas-memory/report.json`.

## BEFORE (2026-06-11, pre-S43.2/S43.3) — commit at S43.1

| Fixture | Total | layerSurface | trackRef | trails | lighting | scratch+gl+main+minimap |
|---|---|---|---|---|---|---|
| autofig8 (world ≈ 5.5k×2.9k) | **635.6 MB** | 346.3 MB × 3 layers | 115.4 MB | 115.4 MB (1 layer, full grid) | 36.3 MB × 4 | ~22 MB |
| user-new-track (world ≈ 7.4k×6.1k) | **915.3 MB** | 420.6 MB × 2 layers | 210.3 MB | 210.3 MB (1 layer, full grid) | 39.1 MB × 3 | ~35 MB |

Observations:

1. **Every road layer costs a full-map canvas** (`TrackLifecycle.renderLayerCanvases`)
   — 115–210 MB each — regardless of how little of the map the layer's chunks
   cover. This dominates everything. → S43.3 (size to chunk AABB).
2. **One trail layer = a full eager tile grid** (115–210 MB) even though the
   probe's 20-stamp drive touched ~1–2 tiles. → S43.2 (lazy tiles).
3. **`trackRef` (the legacy full-map reference canvas, `Game.trackCanvas`) is
   another full-map canvas** kept alive alongside the per-layer canvases that
   superseded it. Candidate for retirement or content-sizing — filed as an
   S43.3 sub-check (audit its consumers before touching).
4. Lighting bakes are content-rect-sized at 0.5× already (~36–39 MB total) —
   acceptable, leave alone (as scoped).
5. Single-canvas categories (main, minimap, scratch, GL passes) are small.

## AFTER (2026-06-11, S43.2 + S43.3 shipped)

| Fixture | Total | Δ | layerSurface | trackRef | trails | lighting | rest |
|---|---|---|---|---|---|---|---|
| autofig8 | **158.7 MB** | **−75.0%** | 92.4 MB × 3 | 0.0 MB (1×1 stub) | 8.0 MB (2/32 tiles) | 36.3 MB × 4 | ~22 MB |
| user-new-track | **249.5 MB** | **−72.7%** | 180.3 MB × 2 | 0.0 MB (1×1 stub) | 8.0 MB (2/56 tiles) | 39.1 MB × 3 | ~27 MB |

What landed:

- **S43.2** — TiledCanvas tiles allocate lazily on first `paint()` touch
  (sparse `Map`); trails dropped 115/210 MB → 8 MB on the fixtures. Trails now
  scale with *where the cars actually drove*, not with map area.
- **S43.3** — per-layer track canvases allocate at the layer's padded chunk
  AABB (`computeLayerCanvasRect`); each `LayerSurface` carries its world
  origin, applied at the composite blit, the shadow `destination-in` road
  mask, and `samplePixelLayer`. The merged `trackRef` canvas is retired to a
  1×1 stub (write-only in practice; see commit 0584d20).

What remains map-scale and why:

- **layerSurface** is now content-bounded, but a track whose layer-0 ribbon
  spans the whole map keeps a near-map AABB (user-new-track layer 0 ≈ 90 MB).
  Shrinking further means tiling the road surface like trails — deliberately
  out of scope here; becomes natural as a texture-region scheme in E44.
- **lighting** bakes were already content-rect-sized at 0.5× (~36–39 MB).
- Scratch / GL / main / minimap are viewport- or constant-sized (small).

iOS context: both fixtures previously exceeded any plausible per-page canvas
budget (635/915 MB); they now sit at 159/250 MB. Real-device verification
still requires a drive with `?debug=1` and reading the `canvasMemory`
live-debug event (the instrumentation works on any client).

Probe-suite note: trails detail in `report.json` is reliable when probe 23
runs in isolation (`node scripts/visual-probe.mjs 23-canvas-memory`); in a
full-suite run the preceding multiplayer probes (16/19) can leave the local
player in a state where the trail-stamp drive lands on no player, so the
trails category may legitimately read empty. Structural assertions are
unaffected.
