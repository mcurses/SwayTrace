# E48 — Notes

## Origin

User after E47: "shadows are still weird on ramps, too long, detached from car, inverted
when overlapping with other shadows, not coherent when coming from road->ramp->road."

## Diagnosis (probe 28 + instrumented headHeight)

Per-station headHeight on ramp-eval 0→2 ramp (instrumented the ramp car-shadow pass):

| station   | renderLayer | t_car | recvLayer(t_car) | headHeight |
|-----------|-------------|-------|------------------|-----------|
| flat-low  | 0           | -1.24 | -2.48            | **125.5** |
| entry     | 0.10        | 0.02  | 0.05             | 4.0       |
| mid       | 1.00        | 0.44  | 0.87             | 7.9       |
| exit      | 1.90        | 0.85  | 1.69             | 11.8      |
| flat-high | 2.00        | 2.11  | 4.22             | -109.7 (skipped) |

Root cause: `tFor`/`recvLayer` extrapolate beyond the ramp polygon → a flat-road car near
the ramp gets headHeight ~125 (giant detached streak across the ramp); the pass has no
"on this ramp" gate so it draws every car. On-ramp, renderLayer vs tFor mismatch leaves a
residual detach. The `(carLayer - recvLayer)` term is the whole bug; the car rides ON the
ramp so its shadow is just CAR_HEIGHT + carZ.

Isolation: a `__SWAYTRACE_NO_RAMP_SHADOW__` kill-switch confirmed the bad shadow is the
ramp pass (not the receiver pass — my first hypothesis, which was wrong). The receiver
pass's car projection onto layer 0 while on the ramp IS computed but is occluded by the
ramp surface (E46/E47 split at ramp-hi), so it's not visible.

## Process note

First hypothesis (suppress the receiver pass on ramps) was WRONG — verified by the
kill-switch (blob persisted with receiver suppressed, vanished with ramp pass killed).
The headHeight instrumentation then pinned the real cause. Visual screenshots across 5
stations are the primary evidence; the pixel-extent probe was initially vacuous (tested
on-ramp stations whose headHeight was only 8-12, not the 125 flat-road case) — fixed by
extracting the height/gate decision into a pure unit-tested helper.

## Implementation log (2026-06-13)

- S48.1 ✅ pure rampCarShadowSweep + 7 unit tests; wired into drawShadowsForOneRamp.
  Probe 28 (5 stations) clean post-fix. Lighting 11 / parity 24 / z-order 27 unchanged.
- S48.2 ✅ findings + docs + self-rate.

## Deviation

- Probe 28 ended up OBSERVATIONAL (screenshot generator), not a pixel gate — the across-
  parallax pixel sampling was unreliable and initially vacuous. The deterministic gate is
  the pure-helper unit test, which encodes the exact measured failure inputs. Honest
  split: unit test gates the logic, screenshots are the visual evidence.
