# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 50_car-contact-shadow — 2026-06-29

## Agent-executable follow-ups

- [ ] **Consider E51: unify the night lamp-shadow path onto ShadowMask.**
  `applyCarShadowToLitCanvas` (`destination-out` carve of the lit canvas, P098/P100
  proportional-alpha workaround) is the one remaining shadow site NOT under the
  monotonic-darken contract. Different model (subtracting light, not adding darkness) —
  scope deliberately.
- [ ] **Close the E49 end-to-end shadow-mask guard (optional).** A `dumpReceiverShadowMask(layer)`
  hook + an isolated-mask probe would catch a re-batching regression end-to-end without the
  full-composite confounds (prop body / lamps / road-clip).
- [ ] **Smoother car contact shadow (optional polish).** The E50 shadow is a 6-step stamp
  sweep (slightly stair-stepped in frame.png). Bump `CAR_STAMP_STEPS` or switch to a soft
  blob if the user wants a cleaner edge. `CAR_SHADOW_HEIGHT` (geometry.ts, =25) is the
  length tunable.

## User gameplay verification (not agent-executable)

- [ ] **E50 car contact shadow (NEW, the reported bug).** Drive in daylight. Confirm the car
  now has a visible, attached shadow on the surface it's on — on flat layer 0, on the ramp,
  AND on the bridge — that points away from the sun and lengthens toward dusk. It should NOT
  detach on the ramp or vanish on flat ground. (Probe 31 + frame.png prove the pixels; your
  eyes confirm the feel and that the length/character feels right across the day cycle.)
- [ ] **E49 unified-shadow-mask (the prior reported bug).** Load a track with a prop/mountain
  sitting ON a bridge; drive under that bridge. Confirm the under-bridge shadow band has NO
  lighter cut where the prop silhouette overlaps (no "negative shadow").
- [ ] **E48 ramp car shadow.** Drive the ramp both directions (wh00p ideal). Confirm the
  shadow is short/attached at entry/mid/exit/coming-down (no long detached streak).
- [ ] **E47 ramp-transition rendering.** Multi-layer ramp track, both directions: car stays ON
  the ramp (no flying above / clipping under); shadow tracks the car smoothly mid-ramp.
- [ ] **E46 car occlusion + environment fade.** Model/bridge on layer 5+, car on layer 0:
  drive under → car occluded but shows through bridge fade; no pop/flicker.
- [ ] **E45 model-slicer placement.** Place a sliced model; drive near it → no pop/flicker on
  transitions, proper shadow, natural blending with mountains.
- [ ] **E44.5 Safari real-device run (CRITICAL for v2 gate).** iPhone + `?debug=1`, autofig8,
  30s steady state. Safari DevTools (USB) → `window.__SWAYTRACE_AGENT__.dumpCanvasMemory()`.
  Compare `glMs` (GL on) vs `composite`; repeat `?glcomposite=0`. If glMs win > 20%, v2 is
  justified.
- [ ] **E43 iPhone canvas-memory check.** Same session: `dumpCanvasMemory()` vs
  `agent-docs/findings/canvas-memory.md`.
