# E50 — Car contact shadow (own-layer attached drop shadow)

**Goal:** the car always casts a visible, attached daytime shadow on the surface it is
driving on — flat layer 0, ramp, or bridge — that lengthens with the sun like every other
shadow. Fix the reported bug: no shadow on flat layer 0, a detached shadow on the ramp, and
a shadow only when on a bridge.

## Reported symptom (2026-06-28)

Driving in daylight: no shadow on the flat base layer; on the ramp the shadow is thrown
detached ("as if already on layer 1"); on top of the bridge the shadow reappears; driving
back down, none again.

## Root cause (diagnosed in `findings/car-contact-shadow.md`)

There is no dedicated car contact shadow. The only daytime car shadow is the
receiver-projection in `drawShadowsForReceiver`, whose length scales with the car's height
ABOVE the receiver layer: `heightUnits = (carLayer - L) * HEIGHT_PER_LAYER + CAR_HEIGHT`,
with `HEIGHT_PER_LAYER = 50`, `CAR_HEIGHT = 1.5`. On the car's own layer that is just 1.5
(~3u offset → invisible); from a bridge it projects ~51.5 onto layer 0 (~100u → big, but
displaced); on the ramp the rising `renderLayer` (E47) projects a growing detached shadow
wherever the on-ramp suppression (E48) doesn't catch it.

## Approach

1. The car casts a contact shadow ONLY on its own render layer — an attached drop shadow
   offset in the sun direction. Remove the car's downward projection onto LOWER layers (a
   solid bridge occludes the sun from the road below, and the projection was the detached
   shadow). Tall static casters (mountains/chunks) still project down — only the car changes.
2. Replace the invisible `CAR_HEIGHT = 1.5` with a visible, sprite-proportional
   `CAR_SHADOW_HEIGHT` (in `geometry.ts`) used by BOTH the flat contact shadow and the ramp
   contact shadow (E48 path), so flat / ramp / bridge are one consistent component.
3. Pure helper `carContactShadow(carRenderLayer, receiverLayer, carZ)` → `{ cast, height }`
   so the "own layer only + visible height" decision is unit-tested and can't silently
   regress. All fills still go through `ShadowMask` (E49 monotonic-darken contract).

## Findings Reference

- `agent-docs/findings/car-contact-shadow.md` — full diagnosis.
- `src/render/ShadowRenderer.ts` — `drawShadowsForReceiver` car loop (~84-99 early-exit,
  ~308-327 draw) and `drawShadowsForOneRamp` car section (~866-913, `rampCarShadowSweep`).
- `src/render/geometry.ts` — `HEIGHT_PER_LAYER`; new `CAR_SHADOW_HEIGHT`.
- `src/render/rampCarShadow.ts` — E48 ramp contact-shadow helper (height param).
- `scripts/probes/29-ramp-car-shadow-source.mjs` — its CONTROL (off-ramp car casts on a
  lower layer) becomes invalid under "no downward car projection" and must be updated.

## Non-Goals

- Static caster (mountain/bridge/model) downward projection — unchanged.
- Night lamp-shadow path (candidate E50→ now E51).
- The E49 monotonic-darken work (done) — reused, not changed.

## Stories

### S50.1 — Own-layer car contact shadow + remove downward car projection

**ACs:**
- [x] `CAR_SHADOW_HEIGHT` added to `geometry.ts` (visible, sprite-proportional; tunable).
- [x] Pure `carContactShadow(carRenderLayer, receiverLayer, carZ)` → `{ cast, height }`:
  `cast` only when the receiver IS the car's own (rounded) render layer; `height =
  CAR_SHADOW_HEIGHT + max(0, carZ)`. Unit tests: own layer → cast + visible height; a layer
  BELOW the car → NOT cast (no downward projection — the key guard vs the old behavior); a
  layer ABOVE → not cast; jump (carZ) lengthens; height ≫ the old 1.5.
- [x] `drawShadowsForReceiver` uses it: off-ramp car casts a contact shadow on its own layer
  only (on-ramp cars still skipped — owned by the ramp pass). Early-exit `hasDynamicCaster`
  updated to match. Fills still via `ShadowMask`.
- [x] `drawShadowsForOneRamp` / `rampCarShadowSweep` use `CAR_SHADOW_HEIGHT` so the ramp
  contact shadow matches the flat one.
- [x] Probe 29 control updated: an off-ramp car now casts on its OWN layer only, not a lower
  layer. Its main assertion (on-ramp car casts no receiver shadow) still holds.
- [x] `build` / `typecheck` / `lint` / tests green (559 pass / 3 Score baseline; 0 lint errors).

### S50.3 — Ramp car-shadow anchored to the car's parallax (reopened 2026-06-29)

User report after E50 shipped: on ramps the shadow's casting origin "snaps to the upper
layer" and detaches from the car.

**Root cause (hypothesis):** the ramp car-shadow was placed via `warpScreen` — a LINEAR
bilinear blend of the ramp's lo/hi screen corners — while the car is drawn with the NONLINEAR
per-layer parallax `factorForLayer(renderLayer)`. The two diverge across the ramp, so the
warp-projected shadow doesn't track the car's actual screen position.

**Fix:** `drawShadowsForOneRamp` traces the car stamp-sweep at the car's EXACT render transform
(`worldScale * factorForLayer(car.renderLayer)` + the same centre/pivot `WorldRenderer` uses),
not `warpScreen`. Base anchored to the car by construction; the warp ctx-clip keeps the short
contact shadow on the ramp; at the ramp foot (renderLayer ≈ lo) it matches the flat E50
contact shadow, so road→ramp is seamless.

**ACs:**
- [x] Ramp car-shadow uses the car's renderLayer parallax (not `warpScreen`).
- [x] Probe 32 (`32-ramp-shadow-attached`): direction-agnostic neighbourhood scan asserts the
  contact shadow exists and its nearest pixel TOUCHES the car (≤26px) — attached, not detached
  up-ramp. Green on rampeval (0→2) and rampsteep (0→5) at ramp centre and top.
- [x] No regression: 24 parity (incl. ramp-eval-midnight) / 27 / 28 / 29 / 31 green; jest baseline.
- [~] **Honest verification gap:** could NOT numerically reproduce a *detached* state on the
  test ramps — probe 32 reads "attached" both with and without the fix even on the steep 0→5
  ramp at the top (the warpScreen↔parallax divergence is small for a car sitting on the warp
  per E47; the user's case likely shows only while *driving* / on their track). Screenshots
  showed a subtle improvement. The change is more-correct and regression-clean; **user
  confirmed "ramp is good enough"** on their track (2026-06-29) — the acceptance signal. A
  drive-time base-vs-car delta diagnostic is the tool if it recurs.

### S50.2 — Verify visible + attached at flat/ramp/bridge; docs; self-rate

**ACs:**
- [x] Probe 31 (`31-car-contact-shadow`): car on flat layer 0 under a low sun — shadow is
  74 lum darker than the opposite lit side at 25u toward the sun (scans multiple distances;
  lit reference confirmed road, so not vacuous). `frame.png` shows the attached drop shadow.
  Stable across re-runs (an earlier `drop=0` was a transient pre-recompile read).
- [x] No regression: 11/14/24/27/28/29/30/31 all green individually (parity 24 incl.
  ramp-eval-midnight unchanged); full jest 559 pass / 3 Score baseline. (13 not re-run — it's
  the known E45.5 off-canvas flake, unrelated.)
- [x] `findings/car-contact-shadow.md` marked FIXED with the final design; `shadow-physics.md`
  §11 documents the car contact-shadow component.
- [x] Self-rate appended (4.4 overall, all dims ≥ 3; gate clear). SELF_RATINGS + EPICS + PROGRESS + NEXT_ACTIONS finalized.
