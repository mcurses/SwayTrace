# E50 — Notes

## Design decisions

- **Remove the car's downward inter-layer projection.** Physically a solid SwayTrace bridge
  occludes the sun from the road below (that area is already in the bridge's own shadow), so
  a car on a bridge shouldn't add a shadow on layer 0. That projection was also the SOURCE of
  the reported "detached" shadow (large offset = `(carLayer-L)*50`). Replaced by an attached
  own-layer contact shadow. If the user later wants cars-on-open-structures to cast down,
  that's a separate, gated feature. Mountains/chunks keep projecting down (they're tall and
  the user wants their shadows on the roads below).
- **One contact-shadow component for flat + ramp + bridge.** The ramp already had a contact
  shadow (E48, height `CAR_HEIGHT+carZ`); the flat receiver pass now draws an equivalent on
  the car's own layer. Both use `CAR_SHADOW_HEIGHT`, so the transition road→ramp→bridge no
  longer changes the shadow's character.
- **`CAR_SHADOW_HEIGHT` sizing.** Old `CAR_HEIGHT=1.5` was wildly out of scale with the
  ~55u-long car sprite (real car height/length ≈ 0.3-0.4 → ~15-20u). Picking ~10 gives a
  visible drop shadow: offset = `height*(sin/elev)`; with P020's noon elevation 0.12-0.62,
  that's ~16u at midday to ~58u at low sun (sin≈0.7) — lengthens nicely with the day cycle.
  Tunable in `geometry.ts`.

## Behavior change for probe 29

E48's probe 29 control parked an OFF-ramp car on the hi layer and asserted it cast a
receiver shadow on a LOWER layer (the downward projection). Under E50 that projection is
gone, so the control is updated to assert the off-ramp car casts on its OWN layer only. The
probe's main assertion (on-ramp car casts no receiver shadow — E48.3) is unchanged and still
the point of the probe.

## Estimate (calibration)

Captured epoch start 1782681193 (2026-06-28). Gut "focused hours"; per the global rule this
likely lands at tens of minutes. Logging actual at close.
