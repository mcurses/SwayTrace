# Ramp tilt — abstract design

Goal: make ramp road chunks visually TILT so they read as a sloped
surface rising from a low layer to a high layer, not as a flat
polygon snapped to one parallax factor. Same physical truth as the
car-scale lerp (18.1) but for the ramp surface itself.

## 1. What "tilt" means visually

Look reference: CSS `transform: perspective(N) rotateX(θ)` on a flat
rectangle. The far edge looks smaller and shifted on screen, near
edge looks larger and closer to camera. We want the same effect on
the ramp polygon, with:

- The **low-layer edge** (`fromLayer`) at the parallax factor of
  `fromLayer` (smaller, "farther").
- The **high-layer edge** (`toLayer`) at the parallax factor of
  `toLayer` (larger, "closer").
- The interior of the ramp interpolated linearly between the two.

This is exactly the perspective formula `factor = H / (H − L)` with
`H = 20` applied to the corners, with the interior linearly tweened
in screen space.

## 2. Why Canvas2D makes this annoying

Canvas2D `setTransform(a, b, c, d, e, f)` is affine only — it can
translate, scale, rotate, skew. It CANNOT do a projective (4-point
perspective) transform. So a true non-parallelogram quad warp needs
either:

- **Tessellation into triangles**, each with its own affine transform
  computed to map the source sub-rect onto the warped triangle. The
  union of the triangles approximates the projective transform. Used
  by every Canvas2D engine that fakes perspective.
- **WebGL**, which supports projective transforms natively. Overkill
  for one ramp surface.

We pick tessellation.

## 3. The ramp polygon today

`buildSeamPolygon` (LayerChunker) emits a 4-vertex rectangle:

```
[
  prev+n,   // v0: fromLayer side, +normal
  next+n,   // v1: toLayer side, +normal
  next-n,   // v2: toLayer side, -normal
  prev-n,   // v3: fromLayer side, -normal
]
```

Long axis = midpoint(v0, v3) → midpoint(v1, v2) — the tangent
direction along the road. Short axis = ±normal (road width).

Currently this polygon is part of an `extraBoundariesForRender`
entry at the ramp's "primary" layer (the chunker assigns it to
either `fromLayer` or `toLayer` based on its run-merging logic). It
gets painted as part of that layer's per-layer canvas at the
canvas's single parallax factor.

For tilt we need to STOP painting it as a flat chunk on one canvas
and INSTEAD render it directly in the composite pass with per-edge
parallax.

## 4. The design

### 4.1 Identify the ramp chunks

The chunker already knows which polygons are ramps. We mark each
ramp polygon explicitly in `Track`'s render-side metadata so the
composite pass can isolate them. Two ways:

- (a) Add a `chunkIsRamp: boolean[]` parallel array to
  `extraBoundariesForRender` and `extraLayerForRender`. Easy.
- (b) Walk `LayerTransitionController.transitions` directly — those
  ARE the ramp polygons, no extra metadata needed.

(b) is cleaner because the data already exists; the ramp polygons
live in `LayerTransition[]` independently of the road chunks. The
`extraBoundariesForRender` polygons are the FILLED ROAD sections —
they go up to the seam, but the actual ramp transition zone is the
separate `LayerTransition.polygon`.

Wait — but visually we want the section BETWEEN the two layers to
tilt. That's not the LayerTransition polygon (which is a thin band
spanning the seam); it's the surface itself.

Actually re-reading: `LayerTransition.polygon` IS a thin rectangle
straddling the seam. Its width along the road is the seam depth
(`seamDepthBaseline * rampLengthFraction`). It's the area where the
car's `renderLayer` lerps. THAT is what we want to tilt — the band
where the car transitions.

So (b) works perfectly: walk `transitions[]`, render each polygon
as a tilted trapezoid in the composite pass.

### 4.2 Compute warped corner positions

For each `LayerTransition` polygon:

- `v0, v3` are on the `fromLayer` side. Their on-screen position
  should be computed using `fromLayer`'s parallax factor.
- `v1, v2` are on the `toLayer` side. Theirs use `toLayer`'s factor.

Concretely, for any layer L the camera transform converts world
(wx, wy) → screen (sx, sy) via:

```
factor_L = H / (H - L)         // same as the layer composite uses
k_L     = worldScale * factor_L
sx      = canvasCenterX + (wx - pivotX) * k_L
sy      = canvasCenterY + (wy - pivotY) * k_L
```

So:
- `(s_v0, s_v3)` = transform of `(v0, v3)` at `factor_fromLayer`.
- `(s_v1, s_v2)` = transform of `(v1, v2)` at `factor_toLayer`.

If `fromLayer < toLayer` (going up), `factor_toLayer > factor_fromLayer`,
so `v1/v2` end up further from the screen center than `v0/v3` —
that's the "high side feels closer" perspective.

### 4.3 Render the trapezoid

Two-triangle tessellation:

```
Triangle A: s_v0, s_v1, s_v2
Triangle B: s_v0, s_v2, s_v3
```

For each triangle, we render the road COLOR + grain across its
screen-space area. Source content options:

- (i) **Solid fill** at the road's grey colour `rgb(60,60,60)`. No
  texture mapping needed. Cheapest. Loses the road grain (E17) on
  the ramp surface but probably acceptable for a short band.
- (ii) **Affine texture mapping** of the existing road grain sprite
  onto each triangle. Per triangle, compute an affine that maps a
  reference triangle in source coords (e.g. a unit triangle in the
  road's local UV space) to the screen-space triangle. Use
  `ctx.setTransform` then drawImage of the road tile.
- (iii) Tessellate the trapezoid into N strips along the ramp axis,
  each strip filled with a solid road color and ONE row of E17
  perpendicular ticks at the appropriate density.

(i) is simplest. (iii) is the visual quality option. (ii) is overkill
for what we have. **Recommended: start with (i) for MVP, iterate to
(iii) if it looks flat.**

### 4.4 Where in the render order

Currently the per-layer composite loop processes layers in order
(low → high). Each road layer's per-layer canvas is drawn, then
mountain rings at that layer, then trails. Bridges are part of
their respective layers.

The ramp polygon spans TWO layers. Painting it during the LOW
layer's pass would put it under the HIGH layer's content. Painting
it during the HIGH layer's pass would put it on top.

Pragmatic choice: paint the ramp surface DURING THE HIGH LAYER'S
PASS, after the high layer's per-layer canvas is drawn but before
its mountains. This way the ramp tilts FROM low TO high, with the
high end of the ramp "coming up" out of the high-layer road and the
low end "going down" to the low-layer road.

The ramp polygon's low-side edge (`v0/v3` at `fromLayer`) will
visually MEET the low-layer road's edge at the seam, and the
high-side edge (`v1/v2` at `toLayer`) will meet the high-layer road
at the seam.

### 4.5 What stops painting where it used to

We need to STOP painting the ramp area as part of the regular
per-layer canvas, otherwise we double-render (flat version under
the tilted version, with z-fight-style artifacts).

Implementation: when building per-layer canvases (`drawLayer`), CLIP
OUT the ramp polygons from the layer's fill. Equivalently: subtract
the ramp polygons from the road fill before painting. Or simpler:
mask the ramp area with `globalCompositeOperation = 'destination-out'`
after the road fill but before the wall strokes.

### 4.6 Walls at the ramp edges

The ramp polygon's long edges (v0→v1 and v2→v3) are road walls in
the chunker's mental model. They get the standard black wall stroke.
For the tilted ramp these should also tilt — i.e. v0→v1 stroked in
screen space using the warped positions, not in world coords at one
layer's transform.

Likely cheap: just `ctx.beginPath() → moveTo(s_v0) → lineTo(s_v1) →
stroke()` in identity transform after the trapezoid fill.

## 5. User-editable corner offsets (out of scope for first cut)

The user's original ask mentioned "four corner points individually."
The auto-derived approach in 4.2 covers 90% of the value without
any new editor UI. If after seeing it the user wants further tweaks
(asymmetric ramp, banking, etc.), we add `SeamOverride.rampCornerWarp:
{ tl, tr, bl, br }` later — each a `{dx, dy}` world-unit offset
from the auto-derived position. Default `{0, 0, 0, 0}` reproduces
the auto-derived look.

## 6. Edge cases

- **Same-layer "ramp"**: should never happen (chunker only emits
  transitions where layers differ). Skip if `fromLayer === toLayer`.
- **Very short ramp** (`rampLengthFraction → 0`): polygon collapses
  to zero area; skip the render.
- **Backward camera traversal**: doesn't matter — the polygon is
  symmetric and the perspective math doesn't care which direction
  the car is moving.
- **Local player on the ramp**: the existing fade gate (E14.6)
  suppresses certain layer fades when the car is in a ramp polygon.
  Tilted render shouldn't break this — the fade gate reads from
  `LayerTransitionController.distanceToNearestTransitionInvolving`,
  which is independent of how the ramp is RENDERED.

## 7. Self-check before implementation

1. Does the renderer iterate `LayerTransitions[]` separately from
   the road chunks, OR are ramps detected within the per-layer
   loop? → Either is fine; (b) from 4.1 keeps the data flow clean.
2. Are the corner-screen-positions computed using the SAME pivot
   point the rest of the per-layer composite uses? → Yes, must
   match, else the ramp won't meet the road at the seam.
3. Does the ramp area get SUBTRACTED from the underlying per-layer
   canvas so we don't double-paint? → Required, or pixels at the
   seam ghost.
4. Is the wall stroke drawn at the WARPED positions, not at one
   layer's transform? → Required for the walls to follow the tilt.
5. Does the order of operations preserve mountain/trail occlusion
   correctly? → Paint ramp during high-layer pass, after high-layer
   road fill, before high-layer mountains.

## 8. Concrete summary

For each `LayerTransition` polygon, on every frame:

```
const fromL = transition.fromLayer
const toL   = transition.toLayer
if (fromL === toL) skip
const fLow  = factorForLayer(fromL)
const fHigh = factorForLayer(toL)
const v0_s  = worldToScreenAtFactor(transition.polygon[0], fLow)
const v1_s  = worldToScreenAtFactor(transition.polygon[1], fHigh)
const v2_s  = worldToScreenAtFactor(transition.polygon[2], fHigh)
const v3_s  = worldToScreenAtFactor(transition.polygon[3], fLow)
fillTrapezoid(v0_s, v1_s, v2_s, v3_s, ROAD_COLOR)
strokeEdge(v0_s, v1_s, WALL_COLOR)     // long edge +n
strokeEdge(v2_s, v3_s, WALL_COLOR)     // long edge -n
```

And subtract the same world polygon from `fromLayer`'s and
`toLayer`'s per-layer canvases at build time so we don't double-paint
the ramp area.

That's the design.
