# E35 Notes

Source: plan-agent for WorldRenderer.ts. Depends on E34 (uses Track's
new lighting accessor).

## Order
Diagnostics first (easiest), then UI overlays, then geometry-heavy
modules last.

## Risk
- Shared scratch canvases (shadowCanvas, lampShadowScratch) need
  per-module ownership; pass canvas-resize signal in.
- `factorForLayer(L)` closure used by multiple methods — extract as
  a parameter or shared helper before splitting consumers.
- Per-frame perf stats coordination — keep single liveDebug.emit
  point.
