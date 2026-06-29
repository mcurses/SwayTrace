# Shadow physics — the abstract model

Written 2026-05-24 after several lazy implementation attempts. The
goal here is to write down what shadows ACTUALLY are physically and
how that translates into our 2.5D layered top-down world, before
touching any code. Subagent reviews this file; only then does the
implementation get compared.

## 1. Real-world directional-light shadows

A directional light (the sun) is at infinity, so all light rays are
parallel. The light's vector `L = (Lx, Ly, Lz)` with `Lz > 0` points
DOWNWARD (light comes from above).

For any 3D point `P = (Px, Py, Pz)` above a horizontal receiving
plane at height `Pz = R`, the shadow of P on the receiver is at:

```
P' = (Px + (Pz - R) * (-Lx/Lz),
      Py + (Pz - R) * (-Ly/Lz))
```

`(-Lx/Lz, -Ly/Lz)` is the horizontal "throw" per unit of height
above the receiver. A point at height H above the receiver casts at
horizontal distance `H * sqrt(Lx² + Ly²) / Lz` = `H / tan(elevation)`
where elevation is the angle between the light ray and the horizon.

**Three properties to internalise:**

- **Per-height offset.** Shadow distance is proportional to
  `(height − receiver_height)`. Doubling the height doubles the
  offset. Halving the elevation doubles the offset.

- **Receiver-relative.** A shadow on the ground (`R = 0`) and a
  shadow on a roof (`R = 10`) are projected DIFFERENTLY — the
  roof shadow is shorter for the same caster because there's less
  vertical distance between caster and receiver.

- **Union, not sum.** A point is "lit" or "in shadow", binary. Two
  occluders covering the same point of ground don't darken it
  twice — light is either blocked or not. Ambient light can soften
  the shadow but the hard-shadow contribution is a binary union.

## 2. The 3D silhouette of a solid object

A 3D solid object (a mountain, a building, a car) casts a shadow on
a receiving plane equal to the SILHOUETTE of the object as seen from
the light direction, scaled by the offset math above.

For a cone or mountain-like shape:

- The base disk projects to itself when sitting on the receiver.
- The apex (peak point) projects to a single point at offset
  `H / tan(elevation)` in the light direction.
- The full shadow is the convex hull of the base disk and the apex
  projection — a teardrop / comet shape, NOT a circle.

For a vertical wall or block (e.g. a bridge):

- The top edge projects to a parallel edge offset by
  `H / tan(elevation)`.
- The shadow is a parallelogram extending from the wall base to the
  top edge's projection.

For a stack of horizontal disks (mountain rendered as concentric
rings):

- Each disk at height `h_i` projects to a disk at offset
  `h_i / tan(elevation)`.
- The full shadow on the ground = UNION of all these projected
  disks. For a tapering stack (rings shrink toward the peak) the
  union forms a teardrop pointing in the light direction.

**Crucially:** the union is NOT a sum. Overlapping projected disks
darken the ground EXACTLY ONCE, not many times.

## 3. The receiving surface

A shadow only exists where there's a physical surface to receive it.
On Earth, there's always ground, walls, etc — light always lands on
SOMETHING. A shadow "in empty air" is invisible because there's no
surface to scatter the light's absence into your eye.

In a game world we can choose what counts as a physical surface:

- "Anything visible" — solid ground, road, buildings, water,
  decorations. The most realistic option but expensive.
- "Only specific surface types" — e.g. only the road. The shadow
  cast on non-road areas is invisible (background is treated as
  visually-existing but not physically real for shadow purposes).
- "A universal ground plane" — every off-object pixel is treated
  as ground at h=0 and receives shadows.

Each choice has trade-offs. The game needs a clear pick.

## 4. Mapping to our 2.5D layered world

Our world is rendered top-down. There's no real Z axis; "height" is
encoded by integer LAYER numbers. Each layer L corresponds to a
height `h_L = L * HEIGHT_PER_LAYER`.

The light is parameterised by `(angle, elevation)` where:
- `angle ∈ [0, 360°)` — direction the light shines, in the screen XY
  plane (0° = shadow falls upward on screen, 90° = shadow falls
  right, etc).
- `elevation ∈ [0.1, 1]` — light height in normalised terms. The
  per-unit-height horizontal throw is `1 / elevation`.

Horizontal light direction unit-ish vector (with the elevation
divisor folded in):

```
sx = sin(angle) / elevation
sy = -cos(angle) / elevation
```

For a caster at height H above receiver at height R, shadow offset
on the receiver = `((H − R) * HEIGHT_PER_LAYER * sx,
(H − R) * HEIGHT_PER_LAYER * sy)`.

## 5. Caster types in this game

### 5a. Mountains

**Ring radius formula (load-bearing — the implementation must match).**
The renderer tapers each ring from `baseRadius` at the base to 25% of
`baseRadius` at the peak, linearly:

```
let totalRings  = peakLayer - baseLayer + 1
let rankFromBase = i - baseLayer            // 0 at base, totalRings-1 at peak
let t            = rankFromBase / (totalRings - 1)  // 0..1
let shrink       = 1 - 0.75 * t              // 1.0 at base, 0.25 at peak
let radius_i     = baseRadius * shrink
```

This matches what `expandMountainRings` produces (modulo a small seed-
driven wobble that the shadow projection can ignore).

**Edge cases:**

- `peakLayer == baseLayer`: degenerate (zero height). Casts nothing.
- `peakLayer < baseLayer`: also degenerate; treat as the absolute
  range (`Math.abs(peakLayer - baseLayer)`) and walk in the sign
  direction. Cast height = the absolute range.
- `peakLayer ≤ R` for a given receiver R: the whole mountain is at or
  below the receiver; casts nothing on R.
- `baseLayer ≥ R` and `peakLayer > R`: the mountain extends from
  *inside the receiver upward*. Only rings at layers `> R` cast.
  The base disk itself, sitting exactly on the receiver (when
  `baseLayer == R`), casts no shadow (offset = 0, redundant fill).

A mountain is a `TerrainFeature` with `baseLayer`, `peakLayer`,
`baseRadius`. It's rendered as a stack of concentric rings, one per
integer layer in `[baseLayer, peakLayer]`, with radius tapering from
`baseRadius` (at base) to `~baseRadius * 0.25` (at peak).

**Physical interpretation of a mountain:** a SOLID 3D shape (like a
cone) whose footprint on the ground is the base disk and whose apex
is at `peakLayer`. The visible rings render the SILHOUETTE of this
solid from a top-down view.

**Shadow casting — strict physics (chosen 2026-05-24 after user
correction).** Layer is treated as ABSOLUTE world height. A ring at
layer `i` casts on a receiver at layer R if and only if `i > R`.
Rings at `i ≤ R` are "underground from the receiver's point of view"
(quoting the user) and contribute nothing.

For each contributing ring at layer `i`:
- Height above receiver = `(i − R) × HEIGHT_PER_LAYER`
- Offset = `(sx × height, sy × height)`
- Projected ring center = `(mountain.x + offset.x, mountain.y + offset.y)`
- Radius from §5a formula

**Frustum cross-section at the cut.** A cone whose top portion pokes
above the receiver is a FRUSTUM. The frustum's base disk sits ON the
receiver, at the mountain's `(x, y)`, with the cone's interpolated
radius at height `R` — i.e. `radius_at_cut = baseRadius * (1 − 0.75 *
tCut)` where `tCut = (R − baseLayer) / (peakLayer − baseLayer)`
clamped to `[0, 1]`.

This frustum-base disk MUST be included in the shadow path as an
additional ellipse at offset 0. Without it, the shadow only shows the
projected ring tips — detached from the mountain — and looks like
"floating ellipses near the mountain" rather than "shadow extending
from the mountain". With it, the union forms a teardrop anchored at
the mountain and extending in the light direction.

When the receiver is BELOW the mountain's baseLayer (`R < baseLayer`),
`tCut = 0` and the cut radius is the full `baseRadius` — the whole
mountain projects (the receiver sees the entire mountain above it).

**Implication the author should know:** A mountain whose `peakLayer`
is only slightly above the road's layer contributes a small frustum
(a small disk at the mountain center + a few small ring projections
in the light direction). The resulting shadow IS small — that's
physically correct. For dramatic shadows, raise the mountain's
`baseLayer` toward the road's layer (more of the mountain above
ground = bigger frustum = bigger shadow) or push `peakLayer` higher.

Edge cases:
- `peakLayer == baseLayer` → no height, casts nothing.
- `peakLayer ≤ R` → entire mountain at or below receiver, casts nothing.
- `peakLayer < baseLayer` → walk in negative direction; rings exist
  at layers between them; only those at layer `> R` cast.
- Ring exactly at `i == R` → height 0, contributes a zero-offset ring
  (effectively a self-overlap with the layer at R, no visible shadow).
  Skipped by `i > R` filter.

### 5b. Bridge / road chunks

Each road chunk is a polygon at some layer `C`. Physically a chunk is
a flat horizontal slab at height `C * HEIGHT_PER_LAYER`, with the
chunk's polygon as its top surface.

For a receiver at layer `R < C`: shadow = the chunk's polygon
translated by `(C − R) * HEIGHT_PER_LAYER * (sx, sy)`.

For a receiver at `R ≥ C`: no shadow (the chunk is at or below).

### 5c. Cars

A car has a small footprint and a defined visual height (~6 world
units, plus jump z). Shadow = an ellipse the car's size projected
in the light direction by `(carHeight + jumpZ) / elevation`.

The car shadow must be drawn inside the per-receiver shadow pass
(§7), NOT in `Car.render()`. Reasoning:

- The car renders inside its own layer's perspective transform. A
  shadow drawn there inherits the wrong parallax factor.
- The shadow must appear ON whatever receiver it lands on, with the
  receiver's correct transform applied.

For each receiver at layer R, each car at `car.layer ≥ R` (or at
`car.layer == R` with `car.z > 0`) contributes a silhouette
projection:
- `height = (car.layer − R) × HEIGHT_PER_LAYER + max(0, car.z)`
- `offset = (sx × height, sy × height)`
- Silhouette = car's bounding rectangle in world coords
  (`carType.dimensions.width × carType.dimensions.length`), rotated
  by `car.angle`, centred at `(car.x + offset.x, car.y + offset.y)`.

When `car.layer == R` and `car.z == 0`, height = 0 → no shadow
(the car is sitting on the receiver; no projected offset). Some
games still draw a contact-shadow ellipse for visual grounding —
this is an aesthetic choice, can be added behind a flag.

## 6. Receiver types in this game

The game can pick from §3 for what counts as a receiver. For
SwayTrace specifically:

- **Road layers (`Track.getRoadLayers()`)** are physical horizontal
  surfaces at known heights. These receive shadows from anything
  above them.
- **Background layers (E20)** are abstract scenery — paintings on a
  cyclorama, effectively at infinity. They do NOT receive shadows.
- **Decorations** are flat sprites on the ground. They COULD receive
  shadows but for MVP we skip this (they're a 2D surface element).

So shadows are visible only where they fall on a road layer.

A consequence: a mountain in the middle of nowhere (no road nearby)
casts no visible shadow. This MIGHT feel wrong. Alternatives:

- (A) Add an implicit "ground plane" everywhere off-road and
  shadow it too. Means picking a colour + composing it correctly.
- (B) Accept it: shadows only on roads. Users who want visible
  mountain shadows must place mountains near roads.

For MVP, B is acceptable and simpler.

## 7. The required behaviour for the renderer

For each receiver (road layer at height `R`):

1. Establish a clip mask = the road's footprint at this layer
   (already exists as the road's per-layer canvas alpha).
2. For each caster:
   - Mountain `m` with `baseLayer < peakLayer`:
     - For each integer layer `i ∈ (R, peakLayer]`, project the
       ring at layer `i` (or the radius at layer `i` if the ring
       grid is sparse) by `(i − R) * HEIGHT_PER_LAYER * (sx, sy)`.
   - Bridge chunk with `chunkLayer > R`: project the polygon by
     `(chunkLayer − R) * HEIGHT_PER_LAYER * (sx, sy)`.
   - Car at this car's effective height above R.
3. Union all these silhouettes. The union is the "in-shadow" mask
   on this receiver.
4. Clip the union to the receiver's road mask.
5. Multiply-darken the result onto the rendered road.

### Why my prior attempts kept failing

| Symptom | Root cause |
|--|--|
| Shadows on empty background | Used `groundLayer = min(renderLayers)` instead of iterating road layers |
| Double-darken | Per-caster fills stacked alpha; needed one union |
| Tiny mountain shadows even on big mountains | Caster height was the **absolute** ring layer, not its height above the receiver, AND only the peak ring contributed in practice |
| Shadow on screen but missing | Drew the road MASK at identity transform on a screen-sized canvas, but the mask is map-sized in world coords — only top-left fragment was sampled |
| Car shadow floats far from car | Car shadow uses car-layer's transform, applies offset for car height, but the shadow should be on the GROUND beneath the car (different parallax factor → different on-screen pixel) |

### What the implementation needs to do

- For each road layer R:
  - Allocate / reuse a per-frame off-screen shadow canvas
  - Apply the road's per-layer transform
  - Stamp the road shape (so subsequent fills clip via source-in)
  - Build ONE Path2D containing all silhouettes (mountain ring
    projections + bridge polygon projections + car shadow
    projection, each offset by their `(layer − R)` height)
  - Single `fill()` — that's the union
  - Composite onto main ctx with `multiply` + `globalAlpha = α`
  - α is a global "shadow darkness" tuning parameter

- For the CAR shadow specifically:
  - Draw it as part of the road-layer shadow pass, NOT in
    `Car.render()`. The car contributes a silhouette projection at
    offset `carHeightAboveRoad / elevation` from its world position.
  - The car silhouette is its rotated rectangle in world coords.

- For BACKGROUND layers: do nothing (no shadow pass for them).

- For HEIGHT_PER_LAYER tuning: needs to be high enough that long
  shadows at elevation=0.1 actually look long, AND consistent with
  how big mountains look on screen. Currently `4` world units per
  layer. A mountain spanning 25 layers = 100 world units tall.
  Shadow at elevation=0.1 = 1000 world units long. That's farther
  than most mountains' base radius (~240). A long thin teardrop.
  Should be visually striking. If it's not, either HEIGHT_PER_LAYER
  is too small or something else is broken.

## 8. Concrete formulas summary

```
// Pre-computed once per frame:
const lightAngleRad = light.angle * Math.PI / 180;
const lightElev    = max(0.1, min(1, light.elevation));
const sx           = sin(lightAngleRad) / lightElev;   // x throw per unit height
const sy          = -cos(lightAngleRad) / lightElev;   // y throw per unit height

// For each road layer R:
//   For each mountain m (strict receiver-relative):
//     totalRings = |m.peakLayer - m.baseLayer| + 1
//     for each ring at layer i ∈ (R, peakLayer]:
//       rankFromBase = i - baseLayer    // (handles base > peak via sign)
//       height       = (i - R) * HEIGHT_PER_LAYER
//       t            = rankFromBase / (totalRings - 1)
//       radius       = m.baseRadius * (1 - 0.75 * t)
//       cx           = m.x + sx * height
//       cy           = m.y + sy * height
//       addEllipse(cx, cy, radius, radius * 0.7)
//   For each bridge chunk c with c.layer > R (receiver-relative):
//     offsetX = (c.layer - R) * HEIGHT_PER_LAYER * sx
//     offsetY = (c.layer - R) * HEIGHT_PER_LAYER * sy
//     addPolygon(c.polygon translated by (offsetX, offsetY))
//   For each car k with k.layer > R, or k.layer == R but k.z > 0:
//     h = (k.layer - R) * HEIGHT_PER_LAYER + max(0, k.z)
//     offsetX = h * sx
//     offsetY = h * sy
//     addEllipse(k.x + offsetX, k.y + offsetY, k.width/2, k.length/2) rotated by k.angle
//   union via single fill into off-screen canvas (source-in clipped to road)
//   composite onto main ctx with multiply, globalAlpha = SHADOW_STRENGTH
```

`SHADOW_STRENGTH` ≈ 0.45 (tunable).

## 9. Self-check questions for the implementation

Before writing code, the implementer (me) must answer:

1. Does the shadow pass run for EVERY road layer, not just one?
2. Are caster heights computed RELATIVE TO THE RECEIVER's layer?
3. ~~Are all silhouettes added to ONE path so the union is automatic?~~
   **SUPERSEDED by E49 (§10): batching DISTINCT casters into one path and
   filling with a winding rule is the ROOT CAUSE of the recurring "negative
   shadow". Each caster now gets its OWN source-over fill.**
4. Is the road's surface canvas drawn under the receiver's perspective
   transform on the shadow canvas (so the alpha mask aligns
   correctly with the visible road in screen coords)?
5. Is the car shadow part of this pass, NOT a separate ellipse in
   Car.render()?
6. Is the shadow alpha applied as a SINGLE globalAlpha during the
   final drawImage, not per-fill?
7. Is the receiver's transform correctly restored so subsequent
   rendering (rings, trails) draws at the right factor / alpha?

If any answer is "no", the implementation is wrong.

## 10. The monotonic-darken contract (E49, 2026-06-25)

**Invariant:** a shadow can only ever DARKEN. Two overlapping shadows are no
lighter than either alone. Nothing a shadow does may ever LIGHTEN a pixel.

**Why it was needed.** The recurring "negative shadow under bridges" (a prop
on a bridge casting a *lighter* cut into the already-dark under-bridge band)
was caused by §9-item-3: distinct casters (d3-contour mountain/model blobs,
chunker bridge rings, car sweeps) were accumulated into one shared `Path2D`
and filled with a winding rule (nonzero in the receiver pass, also nonzero in
the ramp pass). Those casters do NOT share a winding convention, so an
opposite-wound overlap summed to winding 0 → an unfilled HOLE → "negative
shadow". A decade of band-aids (P027 combine, P031 split-into-3, P040 anchor,
P098 lamp proportional alpha, E48 receiver/ramp suppression) were all this
same root cause, fought by hand-partitioning which casters may share a fill.

**The fix (`src/render/ShadowMask.ts`).** Every caster silhouette is
rasterised INDEPENDENTLY as opaque black via `source-over`. source-over(black
over black) is idempotent and source-over(black over transparent) is just
black → overlaps can never cancel and never exceed full black, REGARDLESS of
winding. Winding still applies WITHIN one caster (a d3-contour donut's outer
ring + its own holes) — that's the legitimate use. The accumulated mask is
clipped to the road (`destination-in`) and composited ONCE with `multiply`.

**Both daytime passes use it:** `drawShadowsForReceiver` (flat layers) and
`drawShadowsForOneRamp` (tilted warp). The ramp pass also switched from a
direct per-path fill on the main ctx to a mask + single multiply composite,
so overlaps neither cancel (source-over) nor double-darken (one composite).

**Updated self-checks** (replace §9-item-3): *Is every distinct caster filled
on its own (source-over black), never batched with another caster into a
winding-sensitive fill? Is the union composited exactly once (multiply)?*

**Not yet unified (candidate E51):** the NIGHT lamp-shadow path
(`applyCarShadowToLitCanvas`, `destination-out` carve of the lit canvas,
P098/P100) is a different model (subtracting light, not adding darkness) and
keeps its own proportional-alpha workaround.

## 12. Mountains & props as shadow RECEIVERS (E51, 2026-06-29)

Blobs (mountains + sliced-model props) receive shadows, not just cast them. After the
per-layer blob fill, the composite re-runs `drawShadowsForReceiver` with a `blobClipPath`
(the union of that layer's blob silhouettes): the SAME caster mask (casters strictly above L)
is clipped to the blobs via `ShadowMask.clipToPath` (one `destination-in` fill) instead of
the road, then multiplied. So a taller mountain/bridge darkens a shorter blob, and a
mountain's own higher blobs self-shadow its lower slope (casters strictly above L). Props are
covered automatically (sliced models bake into the blob pipeline, E45).

Gated by `PerfFlags.blobShadowReceiversEnabled()` — on unless low-perf mobile;
`window.__SWAYTRACE_BLOB_SHADOWS__` is a runtime A/B override (escape hatch + probe toggle).

**GL gotcha (load-bearing):** the road pass and the blob pass both run per layer. The GL
composite chain keys its texture cache by source canvas, so the two passes MUST use DISTINCT
canvases (`shadowCanvas` vs `shadowCanvasBlob`) — sharing one made the blob pass's upload
alias the road quad's texture and the blob shadow vanished in GL (the default path). The 2D
path composites by `drawImage` and was unaffected, so parity probe 24 (autofig8/ramp-eval,
which have no mountains) never caught it. Verified via probe 33's A/B toggle on both paths.

## 11. Car contact shadow (E50, 2026-06-29)

The car's daytime shadow is a CONTACT shadow on its OWN layer, not a projection
onto lower layers. `carContactShadow(carRenderLayer, receiverLayer, carZ)` casts
only when the receiver is the car's own (rounded) render layer, at height
`CAR_SHADOW_HEIGHT (=25) + jump`; `drawShadowsForReceiver` and the ramp contact
pass both use it so flat / ramp / bridge are one consistent component. Cars do
NOT project down onto lower layers (a solid bridge occludes the sun from the road
below; that projection used to be the only car shadow and read as
absent-on-flat / detached-on-ramp / present-only-on-bridge). Tall static casters
(mountains/chunks) still project down. All fills go through `ShadowMask` (§10).

**Guard:** probe 30 (`30-shadow-monotonic`) reproduces the winding-cancel
hole on a real canvas (batched-nonzero α=0) and proves per-caster source-over
stays solid (α=255); `ShadowMask.test.ts` locks "one source-over fill per
caster". A live prop-on-bridge scene assertion was attempted but
full-composite sampling is confounded by the prop body + lamps + road-clip —
deferred to a user visual check (see E49 NOTES).
