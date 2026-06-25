# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 48_ramp-car-shadow — 2026-06-13

- [ ] **Gameplay verification (E48, ramp car shadow — CRITICAL).** Drive the ramp both directions (wh00p is ideal — multi-layer ramps in both directions accessible both ways). Park the car at various points on the ramp (entry, mid, exit, coming back down) and confirm the shadow is SHORT and ATTACHED (not a long detached streak, not inverted where it overlaps edge/bridge shadows). Cross-check with probe 28 screenshots if visual feel is uncertain. Probes prove pixels; your eyes validate feel.
- [x] **Decide next epic scope.** DECIDED 2026-06-25 (user): **E49 = unified-shadow-mask** —
  a recurring "negative/XOR shadow under bridges" bug (prop on a bridge casts a lighter cut
  into the already-dark under-bridge band) was traced to winding-rule cancellation in the
  daytime shadow-mask fill (shared `polygonsPath` mixes bridge chunks + d3-contour blobs).
  User chose the structural fix over a targeted patch: a `ShadowMask` accumulator with a
  monotonic-darken contract (per-caster `source-over` black) used by both daytime cast
  passes. See `epics/49_unified-shadow-mask/STORIES.md`. The other scope options (A–E) remain
  available as future epics.

## User follow-ups (not agent-executable)

- [ ] **Gameplay verification (E47, ramp-transition rendering — CRITICAL).** Load wh00p or a custom track with multi-layer ramps accessible in both directions. Drive up a 0→2 ramp and confirm the car stays ON the ramp (no flying above). Drive back down the 2→0 ramp and confirm the car stays ON the ramp (no clipping under — this was the original bug). Check the car shadow at both low and high renderLayer points (mid-ramp) — it should track the car height smoothly, not jump. Probes 24/26/27 all pass; your drive validates the feel.
- [ ] **User real-device Safari run (E44.5 open question, CRITICAL for v2 gate).** Drive on target iPhone with `?debug=1`. Load autofig8 (multi-layer), drive for 30s at steady state. Open Safari DevTools (USB-connected), call `window.__SWAYTRACE_AGENT__.dumpCanvasMemory()` in console. Capture compositeBreakdown object. Compare `glMs` (chain ON, default) vs `composite` field. Repeat with `?glcomposite=0` to isolate GL chain cost. If glMs win > 20% on Safari, v2 (full-GL main canvas) is justified.
- [ ] **User gameplay verification (E46, car occlusion + environment fade — carried forward).** Load wh00p or a custom track. Place a 3D model or bridge on layer 5+ with the car normally on layer 0. Drive under the structure. Confirm: car is occluded by higher layers (hidden), but shows through bridge fade (semi-transparent). No pop/flicker on transitions. Probes prove pixels; you validate feel.
- [ ] **User gameplay verification (E45, model-slicer placement — carried forward).** Load wh00p or a custom track. Place a sliced model feature via the import dialog. Drive near the feature. Confirm: no pop/flicker on layer transitions, proper shadow behavior with ramps, natural blending with mountains. E45 visual probes are green, but your gameplay eyes validate the feel.
- [ ] **User gameplay verification (E41.6, deferred — carried forward).** Load wh00p. Drive curved bridge sections near (5430, 2200) and (5847, 3559). Confirm seam visuals are clean (no floating triangles, no popping, smooth transitions).
- [ ] **iPhone canvas-memory check (E43, carried forward).** Same drive session as Safari glMs run: call `dumpCanvasMemory()` and compare against agent-docs/findings/canvas-memory.md (−75%/−72.7% reductions locally; verify on target device).
