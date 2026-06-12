# Smooth ramp transition rendering (E47)

## Problem

Driving up/down a ramp was not a smooth layer transition: going DOWN the car clipped under
the ramp surface (vanished), going UP it cast a detached "weird shadow". Root cause:
`car.layer` (integer) flips to the ramp's DESTINATION the instant the car enters the ramp
polygon (`LayerTransitionController.apply`), a discrete jump (e.g. 0→2), while `renderLayer`
(fractional) lerps continuously. The car is *drawn* at `renderLayer` (smooth scale), but two
things still keyed off the snapped `car.layer`:

1. **Occlusion** — the E46 composite split used `car.layer`. Descending, `car.layer` = the
   LOW destination, so the ramp surface (always drawn at the HIGH layer) was `> split` and
   painted over the car. The car disappeared under the ramp.
2. **Shadow** — all three car-shadow height computations used `car.layer`, so mid-ramp the
   shadow projected as if the car were already a full layer higher/lower than it looked.

## Fix — drive all car rendering off `renderLayer`

- **Occlusion** (`S47.1`): new `LayerTransitionController.rampHiForPoint(x,y)` returns
  `max(from,to)` of the containing ramp. `GameLoopDriver` passes
  `carOcclusionLayer = rampHiForPoint(carPos) ?? car.layer` as a SEPARATE split point
  (threaded through `DrawFrameArgs.carOcclusionLayer` → `compositeTrack(splitLayer)`). The
  fade gate + decoration occlusion keep `localPlayerLayer = car.layer` untouched. Off-ramp,
  `carOcclusionLayer == car.layer` (E46 behavior). On a ramp, the split is the ramp's HIGH
  layer, so the ramp surface stays UNDER the car in both directions — the car sits ON the
  ramp.
- **Shadow** (`S47.2`): the three car-shadow height sites use `car.renderLayer ?? car.layer`,
  so the shadow climbs continuously with the car. Off-ramp identical. The lamp-shadow
  integer layer-equality gate (`carLayer !== receiverLayer`) is left on `car.layer`.
- **Scale**: already `renderLayer` — no change.

## Why `ceil(renderLayer)` is wrong for the split

For a multi-layer ramp (0→2), `renderLayer` 0.5 → `ceil` 1 ≠ the ramp's high layer (2). The
ramp surface is drawn at the *transition's* high layer, so the split must be that exact
value — `rampHiForPoint`, not a function of the fractional renderLayer.

## What's still discrete (by design)

`car.layer` stays the gameplay/collision layer and still flips at entry — only RENDERING
follows `renderLayer`. Occlusion is inherently binary (the car is on the ramp surface or
not); the smooth feel comes from the continuous scale + shadow + the ramp warp itself.

## Verification

- Unit: `LayerTransitionController.test.ts` — `rampHiForPoint` (6 cases).
- Visual: `scripts/probes/27-ramp-car-zorder.mjs` — parks the car at the ramp centre and
  sweeps `renderLayer` lo→hi in both directions; asserts the composite pixel at the car is
  the car (not road-grey) at every step — i.e. no clip anywhere. Before E47 the down case
  was road-grey (car hidden).
- Parity: probe 24 (GL vs 2D) meanΔ 0.001 unchanged; lighting probe 11 still 12/12.

## Known limitation

Occlusion is the LOCAL player's ramp. Remote cars on a ramp get the same approximate
treatment as E46's local-player-centric occlusion.
