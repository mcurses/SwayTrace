# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 49_unified-shadow-mask — 2026-06-25

## Agent-executable follow-ups

- [ ] **Close the E49 end-to-end guard (optional, recommended).** Add a small testability
  hook (e.g. `AgentFacade.dumpReceiverShadowMask(layer)` returning the isolated layer-0
  shadow mask canvas) and a probe that places a prop on a bridge and asserts the mask has no
  hole where the prop blob overlaps the bridge chunk. This is the robust end-to-end
  regression guard that probe 30 (mechanism-level) + unit tests don't fully cover, without
  the full-composite confounds (prop body / lamps / road-clip) that defeated the first attempt.
- [ ] **Consider E50: unify the night lamp-shadow path.** `applyCarShadowToLitCanvas`
  (`destination-out` carve of the lit canvas, P098/P100 proportional-alpha workaround) is the
  one remaining shadow site NOT under the ShadowMask monotonic-darken contract. Different
  model (subtracting light, not adding darkness) — scope it deliberately.

## User gameplay verification (not agent-executable)

- [ ] **E49 unified-shadow-mask (NEW, the reported bug).** Load the track from the bug report
  (a multi-layer track with a prop/mountain sitting ON a bridge). Drive under that bridge.
  Confirm the under-bridge shadow band is uniformly dark — **NO lighter cut where the prop's
  silhouette overlaps the already-dark band**. The "negative shadow" should be gone. Probe 30
  proves the pixels are monotonic; your eyes confirm the gap closure on the real scene.
- [ ] **E48 ramp car shadow (CRITICAL).** Drive the ramp both directions (wh00p ideal). Park
  at entry/mid/exit/coming-back-down. Confirm the shadow is SHORT and ATTACHED (no long
  detached streak, no inversion where it overlaps edge/bridge shadows). Cross-check probe 28
  screenshots if unsure.
- [ ] **E47 ramp-transition rendering (CRITICAL).** Multi-layer ramp track, both directions.
  Drive up a 0→2 ramp (car stays ON the ramp, no flying above) and back down 2→0 (no clipping
  under). Check the shadow tracks the car height smoothly mid-ramp.
- [ ] **E46 car occlusion + environment fade.** Place a model/bridge on layer 5+ with the car
  on layer 0. Drive under. Confirm: car occluded (hidden) but shows through bridge fade
  (semi-transparent); no pop/flicker on transitions.
- [ ] **E45 model-slicer placement.** Place a sliced model via the import dialog. Drive near
  it. Confirm: no pop/flicker on layer transitions, proper shadow behavior with ramps, natural
  blending with mountains.
- [ ] **E44.5 Safari real-device run (CRITICAL for v2 gate).** Drive on target iPhone with
  `?debug=1`. Load autofig8, drive 30s steady state. Safari DevTools (USB) →
  `window.__SWAYTRACE_AGENT__.dumpCanvasMemory()`. Compare `glMs` (GL ON, default) vs
  `composite`; repeat with `?glcomposite=0`. If glMs win > 20%, v2 (full-GL main canvas) is
  justified.
- [ ] **E43 iPhone canvas-memory check.** Same session: `dumpCanvasMemory()` vs
  `agent-docs/findings/canvas-memory.md` (−75%/−72.7% locally; verify on device).
