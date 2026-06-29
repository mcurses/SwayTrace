# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 51_blob-shadow-receivers — 2026-06-29

## Agent-executable follow-ups

- [ ] **Consider E52: unify the night lamp-shadow path onto ShadowMask.**
  `applyCarShadowToLitCanvas` (`destination-out` carve of the lit canvas, P098/P100
  proportional-alpha workaround) is the one remaining shadow site NOT under the monotonic-darken
  contract.
- [ ] **Blob-receiver perf optimisation (only if a mountain-heavy track spikes
  `compositeBreakdown`).** E51 rebuilds the caster mask for both the road and blob passes per
  layer. Fold into a build-once/composite-twice (stash the unclipped mask from the road pass,
  re-clip for blobs) to halve the blob-layer cost.
- [ ] **Smoother car contact shadow (E50 optional polish).** The car shadow is a 6-step stamp
  sweep (slightly stair-stepped). Bump `CAR_STAMP_STEPS` or use a soft blob if desired.

## User gameplay verification (not agent-executable)

- [ ] **E51 mountains/props receive shadows (NEW).** Load a track with mountains at different
  heights (or props/models). In daylight, confirm a taller mountain/bridge casts a visible
  shadow ONTO a shorter mountain/prop, and a mountain self-shadows up its slope. The A/B probe
  proves the pixels darken (81-151 lum); your eyes confirm it looks right and the day-cycle
  motion feels good. Toggle off with `window.__SWAYTRACE_BLOB_SHADOWS__ = false` in DevTools if
  you want to compare.
- [ ] **E50.3 ramp car shadow.** Drive ramps (esp. tall/steep ones) — confirm the shadow stays
  attached to the car, no "snap to upper layer". (User already said "good enough"; re-confirm if
  you hit a track where it detaches and capture which ramp.)
- [ ] **E50 car contact shadow.** Daylight: the car has a visible attached shadow on flat /
  ramp / bridge that points away from the sun and lengthens toward dusk.
- [ ] **E49 unified-shadow-mask.** Prop on a bridge: under-bridge band has no lighter "negative
  shadow" cut.
- [ ] **E48 / E47 ramp behaviour, E46 occlusion, E45 model placement** — carried forward.
- [ ] **E44.5 Safari real-device run (CRITICAL for v2 gate)** + **E43 iPhone canvas-memory check**
  — carried forward; iPhone + `?debug=1`, `dumpCanvasMemory()`, compare glMs vs composite.
