# E47 — Smooth Ramp Transition Rendering

**Goal:** driving a car up or down a ramp should be a **smooth, continuous visual
transition** between layers — the car stays on the ramp surface, grows/shrinks smoothly,
and its shadow tracks it continuously. No clipping under the ramp, no pop, no detached
shadow. Works in BOTH directions (the user drives the track both ways).

## Root cause

`car.layer` (integer) flips to the transition's DESTINATION the instant the car enters the
ramp polygon (`LayerTransitionController.apply` lines 110-117) — a discrete jump (e.g. 0→2).
`car.renderLayer` (fractional) lerps continuously fromLayer→toLayer along the ramp. The car
is drawn at `renderLayer` (smooth scale ✓), but two things still key off the discrete
`car.layer` and therefore jump/clip mid-ramp:

1. **Occlusion (E46 split).** The composite splits at `localPlayerLayer = car.layer`. Going
   DOWN, `car.layer` = the LOW destination, so the ramp surface (always drawn at the HIGH
   layer) is `> split` and paints OVER the car → **the car vanishes under the ramp**
   (reproduced: probe 27 `ramp-down.png`). Going UP, `car.layer` = HIGH, so the ramp is
   under the car — fine, but asymmetric.
2. **Shadow.** Both car-shadow passes compute height from `car.layer` (the destination,
   snapped at entry) while the car is drawn at `renderLayer`. Mid-ramp the shadow projects
   as if the car were already a full layer higher/lower → detached "weird shadow".

## Approach — everything visual follows `renderLayer`

- **Occlusion:** while the car is on a ramp, split the composite at the ramp's HIGH layer so
  the ramp surface (and anything ≤ it) stays under the car in both directions. Off-ramp,
  unchanged (= `car.layer`). New `LayerTransitionController.rampHiForPoint(x,y)`; the split
  layer is threaded separately from `localPlayerLayer` so the fade/decoration semantics are
  untouched.
- **Shadow:** the car-shadow passes use `car.renderLayer ?? car.layer` for height, so the
  shadow climbs continuously with the car instead of snapping at entry.
- **Scale:** already `renderLayer` — verified, no change.

## Findings Reference

- `src/race/LayerTransitionController.ts` — `apply` (renderLayer lerp + car.layer flip at
  entry), `loLayerForPoint` (template for the new `rampHiForPoint`).
- `src/render/CompositeRenderer.ts` — E46 overlay-injection split (`L > localPlayerLayer`,
  ~line 271). Add a separate `splitLayer` param.
- `src/render/WorldRenderer.ts` — `drawFrame` builds the overlay + passes `localPlayerLayer`;
  `drawCars` scale uses `renderLayer` (~line 839). `DrawFrameArgs`.
- `src/runtime/GameLoopDriver.ts` — `localPlayerLayer: localPlayer.car.layer ?? 0` (~318);
  compute the ramp-aware split layer here.
- `src/render/ShadowRenderer.ts` — car-shadow passes: receiver (~251-306, `heightUnits`),
  per-ramp (~822-863, `carLayer`/`headHeight`). Switch the car height to `renderLayer`.
- `scripts/probes/27-ramp-car-zorder.mjs` — repro/verify (down car currently invisible).
- `scripts/probes/10-ramp-eval.mjs`, fixture `ramp-eval` (0↔2 ramps) + `getRampDiagnostics`.

## Non-Goals

- Changing ramp surface GEOMETRY / the warp (E40/E41 territory).
- Physics of the jump (launchZVelocity / car.z) — visual z-order + shadow only.
- The discrete `car.layer` integer itself (collision/gameplay depends on it) — we leave it
  flipping at entry and drive RENDERING off `renderLayer` instead.

## Stories

### S47.1 — Occlusion follows the ramp (car stays on the ramp surface)

**ACs:**
- [ ] `LayerTransitionController.rampHiForPoint(x, y)`: `max(fromLayer, toLayer)` of the
  transition polygon containing the point, or `null` if none. Unit tests (point inside an
  up ramp, inside a down ramp — same polygon, both return hi; outside → null; same-layer
  transition skipped).
- [ ] `compositeTrack` takes a separate `splitLayer` param for the overlay injection
  (`L > splitLayer`); `localPlayerLayer` still drives the fade gate + `playerInOwnLayer`
  unchanged. `WorldRenderer.drawFrame` threads it; `GameLoopDriver` computes
  `splitLayer = layerTransitions.rampHiForPoint(carPos) ?? car.layer`.
- [ ] Probe 27: the DOWN-ramp car is no longer hidden (composite pixel at the car is the car,
  not road-grey); UP-ramp unchanged (still visible). Both directions: car sits ON the ramp.
- [ ] glcomposite parity (probe 24) unchanged; `build`/`typecheck`/`lint`/tests green.

### S47.2 — Shadow tracks the car continuously

**ACs:**
- [ ] Both car-shadow passes in `ShadowRenderer` compute the car's height from
  `car.renderLayer ?? car.layer` (continuous), not the snapped integer `car.layer`, so the
  shadow climbs smoothly across the ramp instead of jumping at entry.
- [ ] Off-ramp behavior identical (renderLayer == layer when not transitioning).
- [ ] Probe 27 (or an extension): the car shadow offset at mid-ramp is consistent with
  `renderLayer` (≈ halfway), not the destination layer; no detached shadow. Spot-checked
  via screenshot + sample.

### S47.3 — Smoothness verification + docs + self-rate

**ACs:**
- [ ] Probe drives the car across a ramp at several `t` (renderLayer 0→hi) and asserts the
  car is visible (not clipped) and the shadow offset grows monotonically — i.e. continuous,
  no discontinuity at the `car.layer` flip point.
- [ ] `agent-docs/findings/ramp-transition-rendering.md`; EPICS/PROGRESS updated; NOTES
  finalized.
- [ ] `/self-rate` green (no dimension ≤ 2).
