# E13 Notes

## Why now

E11.1 introduced per-layer canvases for the surface composite. The trails
wash still uses a single trackCanvas baked across all layers, so the
per-frame bridge alpha is gradually undone by the trails overpaint
building up opaque bridge content in the trails layer.

The user is protective of the existing "trails fade out uniformly over
time" feel — it's part of core gameplay. The fix has to preserve that
within each layer.

## Key files

- `src/utils/TiledCanvas.ts` — current single canvas, has `overlayImage(src, alpha)`
- `src/components/Trail/Trail.ts` — Trail rendering / stamp emission
- `src/trails/TrailEmitter.ts` / `src/trails/TrailConfig.ts` — emission config
- `src/Game.ts` — owns `this.trails`, drives the 200-frame wash counter
- `src/render/WorldRenderer.ts` — `drawFrame` calls `trails.drawTo(...)`

## Design

Each layer gets a separate TiledCanvas with the same dimensions. Trail
stamps know their layer (story 13.1) so the emitter writes to the
matching canvas. The wash and the per-frame composite both iterate
layers.

The wash mechanic per layer is identical to today's: `overlayImage(
trackLayerCanvas[L], 0.1)`. Uniform within the layer because the source
is the entire layer surface — same shape per pixel as before, just
scoped to one layer.

## Render order (compositeTrack rewrite)

For each layer L (ascending):
1. Draw layer L's surface canvas with computed alpha (per E11.1 rules).
2. Draw layer L's trails canvas at full alpha.

After all layers, the cars / popups / etc render on top.

## Risk

- Per-layer canvases may add memory pressure (TiledCanvas chunks). For
  small layer counts (2–3) this is fine; revisit if we ever push to
  many layers.
- Make sure the wash counter doesn't fire AT the same time for all
  layers in a way that visibly stutters — should be fine because each
  overlayImage call is fast, and they're per layer not per car.
