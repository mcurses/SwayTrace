# E17 — Road grain (subtle directional texture)

User ask (2026-05-24, translated): "Roads are pretty much solid grey
and I like to drive with Checkpoint Debug on because the lines are
visually pleasing. But the debug style is ugly — the center marker
box, the thin white lines, all wrong. What I want is direction and a
bit of texture, because the road is what you look at most, and a wide
road right now has no visual anchor. Imagine generating hundreds of
thousands of checkpoints and making the lines softer, with a really
subtle pattern at very low opacity, or a color almost identical to
the road grey."

Follow-up: dashed (medium-long dashes), with a symmetric brightness
gradient — bright in the centre, fading toward the edges.

## Story 17.1 — Perpendicular dashed cross-ticks with center-bright gradient

Render dense perpendicular ticks on the road surface so wide roads
gain a visual sense of direction. The ticks are painted on the same
per-layer canvas as the road fill, so they get the same parallax /
clip / fade behaviour as the road itself.

- [x] `Track` stores the centerline's `halfWidth` (world units) and
  per-sample width-multiplier series alongside the existing
  `centerlineSamples` / `centerlineAnnotations`. New method
  `setCenterlineWidths(halfWidthWorld: number, widthSeries: number[])`.
- [x] `Game.applyExtraRegions` populates them at the same time it
  populates the centerline annotations (halfWidth = bundle defaultWidth/2,
  scaled to world units).
- [x] `Track.drawLayer` paints grain on top of the road fill, before
  the wall strokes. Walks centerlineSamples filtered by
  `annotations[i].layer === targetLayer`, and at every `STRIDE`-th
  sample emits a perpendicular dashed segment spanning the full road
  width.
- [x] Each tick uses:
  - `setLineDash([12, 7])` — medium-long dashes.
  - A symmetric `CanvasGradient` along the tick: alpha 0 at both
    edges, alpha 0.22 at the centre, against a slightly lighter
    `rgb(110,110,110)` than the road's `rgb(60,60,60)`.
  - `lineWidth: 1.5`.
  - No center marker, no white, no debug numbering.
- [x] Constants `GRAIN_STRIDE = 4`, `GRAIN_DASH = [12, 7]`,
  `GRAIN_CENTER_ALPHA = 0.22`, `GRAIN_RGB = '110,110,110'`,
  defined at the top of Track.ts so tuning is one place.
- [x] Code-move-style test exception: this is render-only with no
  testable invariant beyond "still builds, still renders without
  crashing." Jest baseline stays green.
- [x] Build + typecheck + jest all green; user verification needed for
  the actual look.

## Out of scope (intentional cuts for the MVP)

- Longitudinal grain (lines parallel to the road direction). Could be
  a follow-up if perpendicular alone isn't enough anchor.
- A user toggle to disable the grain. Add later if anyone wants the
  pure flat-grey look back.
- Per-layer color tuning (grain stays the same colour on every layer
  — the per-layer canvases will tint them via the existing alpha /
  fade pipeline if needed).
- Procedural noise / asphalt texture from a sprite — pure vector
  ticks are good enough for the directional-anchor goal.
