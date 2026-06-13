# E48 — Ramp Car Shadow

**Goal:** the local car's shadow on/around ramps should be a short, attached contact shadow
that stays coherent driving road→ramp→road in both directions. Fix the four reported
symptoms: (1) too long, (2) detached from the car, (3) inverted where it overlaps other
shadows, (4) incoherent across the road→ramp→road transition.

## Root cause (diagnosed via probe 28 + instrumented headHeight, 2026-06-13)

The per-ramp car-shadow pass (`ShadowRenderer.drawShadowsForOneRamp`, "── 3. Cars ──")
computes the car's projection height as:

```
headHeight = (carLayer - recvLayer(tFor(carPos))) * HEIGHT_PER_LAYER + CAR_HEIGHT + carZ
```

Two compounding faults (measured on ramp-eval's 0→2 ramp):

1. **`tFor` / `recvLayer` extrapolate linearly OUTSIDE the ramp polygon.** A car on the
   adjacent flat road near the ramp (e.g. `t_car = -1.24`) yields `recvLayer = -2.48`, so
   `headHeight = (0 - (-2.48)) * 50 ≈ 125` units — a giant detached streak cast across the
   ramp surface by a car that isn't even on the ramp. The pass also loops EVERY car with no
   "is this car on this ramp" gate.
2. **On-ramp, `renderLayer` (E47) and the shadow's own `tFor` use different t-projections**
   (e.g. mid-ramp renderLayer 1.0 vs `recvLayer(tFor)` 0.87), so `(carLayer - recvLayer)`
   never fully cancels → the shadow stays detached even mid-ramp.

The car rides ON the ramp surface, so its shadow there is just a contact shadow of height
`CAR_HEIGHT + jump(carZ)` — independent of the layer arithmetic. The `(carLayer - recvLayer)`
term is the whole bug. Symptoms 1/2 = the long/detached projection; 3 = that long shadow
multiply-overlapping the ramp's own edge/bridge shadows; 4 = `headHeight` swinging
125→8→12→negative across the transition.

## Approach

A pure helper `rampCarShadowSweep(tCar, carZ)` → `{ skip, height }`:
- `skip = true` when `tCar < -ε || tCar > 1+ε` (car not on this ramp → flat receiver pass
  owns it; kills the extrapolated giant streak).
- otherwise `height = CAR_HEIGHT + carZ` (contact shadow on the ramp surface).

`drawShadowsForOneRamp` calls it for the car loop. No other pass changes. Off-ramp cars are
unaffected (already handled by `drawShadowsForReceiver`); the receiver pass's own car
projection onto lower layers while on the ramp is occluded by the ramp surface (E46/E47
split) so it's not visible — left as-is.

## Findings Reference

- `src/render/ShadowRenderer.ts` — `drawShadowsForOneRamp` car loop (~830-888), `recvLayer`
  / `tFor` (~648-668), `tracePolygon` (~693-713), the `multiply` composite (~891).
- `scripts/probes/28-ramp-shadow-repro.mjs` — road→ramp→road station screenshots (the
  primary visual evidence) + light-direction shadow-extent sampling.
- `scripts/probes/27-ramp-car-zorder.mjs`, `11-lighting-eval.mjs`, `24-glcomposite-parity`
  — regression guards (must stay green).

## Non-Goals

- Static-caster (mountain/bridge/model) ramp shadows — out of scope; only the car.
- The receiver-pass car projection onto lower layers (occluded on ramps; cosmetic).
- The flat-road contact shadow (drawShadowsForReceiver) — unchanged.
- `recvLayer` extrapolation for static casters (latent, but no reported artifact).

## Stories

### S48.1 — Ramp car-shadow height + on-ramp gate

**ACs:**
- [x] Pure `rampCarShadowSweep(tCar, carZ, opts?)` in a testable module: returns
  `{ skip, height }`. Unit tests: `tCar` in [0,1] → `height = CAR_HEIGHT + carZ`, not
  skipped; `tCar = -1.24` (flat-road approach) → skipped; `tCar = 2.11` → skipped; boundary
  `tCar = 1.05` within tolerance not skipped, `1.2` skipped; `carZ` (jump) lengthens height.
- [x] `drawShadowsForOneRamp` uses it for the car: skip off-ramp cars, height = contact.
  The `(carLayer - recvLayer)` term is removed for the car.
- [x] Not-vacuous proof lives in the UNIT TEST (probe 28 became observational — across-
  parallax pixel sampling was unreliable). `rampCarShadow.test.ts` feeds the exact measured
  failure inputs (`tCar = -1.24`, `2.11`) and asserts `skip`, and on-ramp `tCar` →
  `CAR_HEIGHT + carZ` — so a regression to the old `(carLayer - recvLayer)` formula or a
  dropped gate fails the suite. Probe 28 supplies the visual evidence the unit test can't.
- [x] `build`/`typecheck`/`lint`/tests green; probes 27/11/24 unchanged.

### S48.2 — Verify coherence + docs + self-rate

**ACs:**
- [x] Probe 28 screenshots reviewed across all 5 stations (flat-low → entry → mid → exit →
  flat-high): short attached shadow throughout, no detached blob, no inversion.
- [x] `agent-docs/findings/ramp-car-shadow.md`; EPICS/PROGRESS updated; NOTES finalized.
- [x] `/self-rate` green (no dimension ≤ 2). User gameplay-verify item filed (drive the
  ramp both ways, confirm the shadow feel).
