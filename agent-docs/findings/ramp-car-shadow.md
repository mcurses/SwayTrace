# Ramp car shadow (E48)

## Symptoms (user, post-E47)

Car shadow on ramps was: too long, detached from the car, inverted where it overlapped
other shadows, and incoherent driving road→ramp→road (both directions).

## Root cause

`ShadowRenderer.drawShadowsForOneRamp` ("── 3. Cars ──") sized the car's shadow as:

```
headHeight = (carLayer - recvLayer(tFor(carPos))) * HEIGHT_PER_LAYER + CAR_HEIGHT + carZ
```

- `tFor` / `recvLayer` **extrapolate linearly outside the ramp polygon**. Measured on the
  0→2 ramp: a car on the flat road just before the ramp (`t_car = -1.24`) → `recvLayer =
  -2.48` → `headHeight ≈ 125` units. The pass also looped **every** car with no "is this
  car on this ramp" gate, so an approaching car cast a 125-unit detached streak across the
  ramp surface ahead of it.
- On-ramp, the E47 `renderLayer` and the shadow pass's own `tFor` use different
  t-projections (mid-ramp 1.0 vs 0.87), so `(carLayer - recvLayer)` never cancels → the
  shadow stays detached even mid-ramp.

All four symptoms trace to this one height term: the long/detached projection (1,2), that
long shadow multiply-overlapping the ramp's own edge shadows (3), and `headHeight` swinging
125→8→12→negative across the transition (4).

## Fix

The car rides ON the ramp surface, so its shadow there is just a contact shadow of height
`CAR_HEIGHT + jump(carZ)` — no layer arithmetic. Pure `rampCarShadowSweep(tCar, carZ,
carHeight)` in `src/render/rampCarShadow.ts` returns `{ skip, height }`:
- `skip` when `tCar` is outside `[-0.05, 1.05]` (car not on this ramp → the flat receiver
  pass owns its shadow; kills the extrapolated streak).
- else `height = carHeight + max(0, carZ)`.

`drawShadowsForOneRamp` uses it; the `(carLayer - recvLayer)` term is gone for the car.

## Scope / what was NOT touched

- Static casters (mountain/bridge/model) onto the ramp — unchanged. `recvLayer`
  extrapolation is latent there but produced no reported artifact.
- `drawShadowsForReceiver` (flat-road contact shadow + car-onto-lower-layer projection) —
  unchanged. While the car is on a ramp its receiver-pass projection onto layer 0 IS still
  computed but is occluded by the ramp surface (E46/E47 split at ramp-hi), so not visible.

## Verification

- Unit: `rampCarShadow.test.ts` (7 cases incl. the measured `-1.24` / `2.11` streak inputs
  → skip, and on-ramp → CAR_HEIGHT+carZ). This is the deterministic regression gate.
- Visual: `scripts/probes/28-ramp-shadow-repro.mjs` screenshots 5 road→ramp→road stations
  (observational) — short attached shadow throughout, no detached blob.
- Regression: lighting probe 11 (12/12), glcomposite parity 24 (meanΔ 0.001), ramp z-order
  27 — all unchanged.

## Debugging trail (for future shadow work)

First hypothesis — suppress the receiver pass on ramps — was WRONG; a
`__SWAYTRACE_NO_RAMP_SHADOW__` kill-switch showed the bad shadow vanished only when the
RAMP pass was disabled. Instrumenting `headHeight` per station then pinned the
extrapolation. The initial pixel-extent probe was vacuous (it sampled on-ramp stations
whose headHeight was only 8-12, missing the flat-approach 125 case) — replaced by the pure
unit test.

## E48.3 (reopen) — the receiver pass was a SECOND source

E48.1 fixed only `drawShadowsForOneRamp` (the ramp pass). The user reproduced the detached
shadow afterward — because `drawShadowsForReceiver` ALSO casts the on-ramp car: it projects
the car onto the flat layers below by its full ramp elevation
`(renderLayer - L) * HEIGHT_PER_LAYER`. Measured on the 0→2 ramp, heightUnits 21→51→81 as
the car climbs → 95→360px screen offset → a detached blob on visible lower-layer road. E48's
"Non-Goals" wrongly dismissed this as always-occluded; ramp-eval's top-down geometry clips
it off-road (hiding it from E48.1's probe), but the user's curved track shows it.

Fix: thread `layerTransitions` into `drawShadowsForReceiver`; skip a car's contribution
(both the dynamic-caster gate and the draw loop) when it's on a ramp
(`rampHiForPoint(carPos) !== null`). The ramp pass owns the on-ramp car's contact shadow.

**Process lesson:** the first attempt at this suppression silently no-op'd because the
`WorldRenderer.drawShadowsForReceiver` WRAPPER dropped the new `layerTransitions` param (it
delegates to `shadowRenderer.drawShadowsForReceiver`). Found it with a render-time `hasLT`
dump after the behavioral probe disagreed with a direct `rampHiForPoint` call. When adding a
param to a renderer method, check for a WorldRenderer wrapper that also forwards it.

Gate: `scripts/probes/29-ramp-car-shadow-source.mjs` (behavioral, via
`lastShadowStats.hasDynamicCaster`) — on-ramp car suppressed, off-ramp control present.
