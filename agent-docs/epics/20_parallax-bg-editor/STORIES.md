# E20 — Parallax background as editable per-track layers

User ask (2026-05-24, translated): "The old parallax background system
needs to be integrated into the editor. I imagine it like an image-
layer editor — I can insert whole layers, tiles, layer tiles, you
know what I mean? I can say 'Layer -10 has content, either solid
color (color picker) or pattern (file picker)', and then it tiles
with parallax like the current legacy background."

## Current state

Backgrounds today are hard-coded named presets (`'starField'`,
`'jungle'`) in `src/components/Playfield/BackgroundData.ts`. Each is a
fixed stack of three layers — image, parallax-z, scale — with no way
to author them from the editor. The legacy `deepBackground` field on
EditorState supports exactly ONE per-track sprite at one layer, not a
full stack.

## The concept

A track owns a list of background layers. Each entry has:

- `layer` (number, negative) — where in the depth stack it sits;
  drives the parallax factor via the existing perspective formula in
  `WorldRenderer` (matches how mountains / road layers work).
- `kind: 'solid' | 'pattern'`
- `color?: string` (when solid)
- `sprite?: string` + `tileSize?: number` (when pattern, tiled)
- Optional `parallaxScale: number` if we need a per-layer scale
  multiplier on top of the perspective formula.

Rendered by `WorldRenderer` in the same per-layer composite pass that
already handles road / mountain layers — they just become more layer
entries to walk.

## Draft stories (refine in `/epic-start`)

- 20.1 — `BackgroundLayer` data model on EditorState + TrackBundle;
  legacy `deepBackground` migrates into the new list (one entry with
  the existing sprite + layer + depth).
- 20.2 — Renderer integration: WorldRenderer reads
  `bundle.backgroundLayers` and paints each entry on its declared
  layer with the perspective parallax factor. Solid fills paint full-
  viewport; patterns tile via `ctx.createPattern`.
- 20.3 — Editor UI: new "Background layers" panel in the React
  Inspector (Track Settings group, collapsible). List view of the
  layers, with add / remove / reorder controls and an inline per-
  entry editor (layer number, kind toggle, color picker for solid,
  sprite/tile inputs for pattern).
- 20.4 — Migration: existing tracks load cleanly. The legacy
  `BACKGROUND_IMAGE_SOURCES` named presets stay as starter templates
  the user can "load preset → starField" then edit.
- 20.5 — Save/load round-trip preserves the layer list exactly.

## Out of scope

- Animated backgrounds (parallax scroll is enough motion for now).
- Procedural noise / generated backgrounds (file picker only).
- Per-layer alpha / blend modes — solid + pattern covers the ask.
- Replacing the `BackgroundData.starField()` / `jungle()` preset
  helpers — they survive as presets you can load and then edit.

## Findings reference

- `src/components/Playfield/BackgroundData.ts` — current hard-coded
  presets.
- `src/components/Playfield/Background.ts` — `ParallaxLayer` type +
  the per-frame tile-render loop.
- `src/editor/EditorState.ts` — `deepBackground` field is the closest
  precedent for per-track background config.
- `src/render/WorldRenderer.ts` — per-layer composite pass that needs
  the new layer entries woven in.
