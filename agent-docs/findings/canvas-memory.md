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

## AFTER

_(to be filled by S43.4 after S43.2 + S43.3 land)_
