# E47 — Notes

## Origin

User after E46: "now the ramps, the car should drive up the ramp, so continuous transition
between layers. currently on the way up it flying above the ramp casting a weird shadow and
on the way down it clips under the ramp (or the other way, i drive the track both directions)."
Then clarified: "not just split, smooth transition" — wants the holistic smooth feel, not
only the binary z-order fix.

## Reproduced (probe 27, ramp-eval 0↔2 ramp, car parked mid-ramp)

- UP (car.layer=2=hi, renderLayer=1): car visible on the road. pix greenish.
- DOWN (car.layer=0=lo, renderLayer=1): **car completely hidden under the ramp surface**.
  pix=road-grey {60,60,60}. This is the E46 down-clip regression.

## Root cause

`car.layer` flips to the DESTINATION at ramp entry (instant, discrete); `renderLayer` lerps
continuously. The car is drawn at renderLayer (scale ✓) but occlusion-split and shadow key
off car.layer → jump/clip. Fix: drive all car RENDERING off renderLayer.
- Occlusion: split at the ramp's HIGH layer while on a ramp (rampHiForPoint), so the ramp
  surface (drawn at hi) is under the car both ways. Threaded separately from
  localPlayerLayer so fade/decoration semantics stay put.
- Shadow: height from renderLayer, not car.layer.

## Design notes

- `ceil(renderLayer)` is NOT the ramp hi for multi-layer ramps (0→2: renderLayer 0.5 →
  ceil 1 ≠ hi 2). Must use the actual transition's max(from,to) → `rampHiForPoint`.
- Keep `localPlayerLayer = car.layer` for the fade gate + decorations (changing it to hi
  globally would break decoration occlusion at the ramp bottom). Only the occlusion SPLIT
  uses rampHi.
- car.layer stays the discrete gameplay/collision layer; only rendering follows renderLayer.

## Implementation log (2026-06-13)

- S47.1 ✅ rampHiForPoint + carOcclusionLayer split (6 unit tests). Probe 27: down car
  visible (was road-grey/hidden). Parity 24 + occlusion 26 unchanged.
- S47.2 ✅ shadow height → renderLayer (3 sites; lamp gate left integer). Lighting 11 still
  12/12. Screenshot: up-ramp shadow tucked against the car (was detached blob).
- S47.3 ✅ probe 27 made gating: sweeps renderLayer 0.2/0.5/0.8 × both directions, asserts
  car never clips. PASS.

## Deviation

- Kept the occlusion split SEPARATE from localPlayerLayer (new carOcclusionLayer / splitLayer
  param) rather than changing localPlayerLayer globally — changing it to ramp-hi would break
  decoration occlusion at the ramp bottom and perturb the fade gate. Surgical.
