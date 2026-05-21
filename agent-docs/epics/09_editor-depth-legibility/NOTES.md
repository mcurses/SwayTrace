# Notes — Epic 09: editor-depth-legibility

## Why this epic exists

E07 shipped the runtime support for layered 2.5D tracks (per-node `layer`, `LayerTransition`, `TrackDecoration.aboveLayer`, `deepBackground`). E08 made the editor pleasant to use in 2D. E09 makes the **layer dimension visible** in the editor — today it isn't, and the user explicitly called this out: *"as a user i want to be able to keep track of the depth of any point at any time without rocket science"*.

## Architectural notes

- The single source-of-truth for layer→colour mapping moves to `src/editor/layerPalette.ts` (created in 9.2). Every other story imports from it. Keeps the editor visually coherent and avoids the palette drift typical of "n features, n palettes" growth.
- Layer membership at a world point (used by 9.3 / 9.4) is just `pointInPolygon` against the chunked ribbon polygons (already computed by `chunkByLayer`). Cache the chunker output per frame in the editor — it's cheap and 9.3 + 9.4 + the 8.5 preview all want it.
- The right-side panel from 9.1 is the editor's first persistent docked panel. Lay it out with simple absolute positioning + flex column; no new framework — match the existing toolbar's vanilla-DOM style in EditorUI.ts.
- The cross-section diagram (9.4) is the only piece that needs its own canvas. Render it manually (no chart library) — it's literally 5-6 rects per frame.

## What stays unchanged

- Runtime rendering (the layer-tinted strokes are editor-only — runtime still uses the dark-grey track look from 7.5).
- The data model — no new fields.
- Existing tools / toolbar / hotkeys (E08 owns those).

## Estimation

Minimum-viable: ~2 hours.
Polish-complete (panel feels native, cross-section is informative not toy-like): ~4-5 hours.
