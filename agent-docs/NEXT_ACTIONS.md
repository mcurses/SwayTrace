# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 46_car-layer-occlusion — 2026-06-13

- [ ] **Check all E46 STORIES.md ACs before epic-start E47.** S46.1, S46.2, S46.3 implementation is complete (proven by code + tests + probes), but STORIES.md file was not updated to mark ACs checked. Manually verify each AC in STORIES.md and check [ ] → [x]. This is a doc-sync task, not code work. **CRITICAL for next audit chain.**
- [ ] **Gameplay verification: car occlusion + environment fade (E46, user-deferred).** Load wh00p or a custom track with a placed bridge/model on a higher layer (layer 5+) with the car on layer 0. Drive under the structure. Confirm: (a) the car is visually occluded (hidden by the solid model, visible through the faded bridge), (b) no layer-transition pop/flicker when entering/exiting the occluding zone, (c) ramp shadows still render correctly under the model. Probes 24/26 are green (pixel-level validation), but your eyes validate UX feel.
- [ ] **Decide next epic scope.** E46 completes car-layer-occlusion. Options:
  - (A) **E47: finish E34/35/36/37 refactoring** (track/worldrenderer/game/editormanager split, deferred since 2026-06-02; partial → complete).
  - (B) **E47: full-GL main canvas** (if user Safari glMs data from E44 shows >20% win; otherwise defer).
  - (C) **E47: gameplay features** (leaderboards, achievements, cosmetics, track stats).
  - (D) **E47: editor polish** (undo/redo improvements, lighting preview, better copy/paste).
  - (E) **E47: bug hunt** (RED light-leak post-E40 if still visible, other probe flakes).
  - Current recommendation: pair (A) refactoring + user gameplay verification in parallel.

## User follow-ups (not agent-executable)

- [ ] **Gameplay verification (E46, car occlusion + environment fade).** Load wh00p or a custom track. Place a 3D model or bridge on layer 5+ with the car normally on layer 0. Drive under the structure. Confirm: car is occluded by higher layers (hidden), but shows through bridge fade (semi-transparent). No pop/flicker on transitions. Probes prove pixels; you validate feel.
- [ ] **User real-device Safari run (E44.5 open question, CRITICAL for v2 gate).** Drive on target iPhone with `?debug=1`. Load autofig8 (multi-layer), drive for 30s at steady state. Open Safari DevTools (USB-connected), call `window.__SWAYTRACE_AGENT__.dumpCanvasMemory()` in console. Capture compositeBreakdown object. Compare `glMs` (chain ON, default) vs `composite` field. Repeat with `?glcomposite=0` to isolate GL chain cost. If glMs win > 20% on Safari, v2 (full-GL main canvas) is justified.
- [ ] **User gameplay verification (E45, model-slicer placement — carried forward).** Load wh00p or a custom track. Place a sliced model feature via the import dialog. Drive near the feature. Confirm: no pop/flicker on layer transitions, proper shadow behavior with ramps, natural blending with mountains. E45 visual probes are green, but your gameplay eyes validate the feel.
- [ ] **User gameplay verification (E41.6, deferred — carried forward).** Load wh00p. Drive curved bridge sections near (5430, 2200) and (5847, 3559). Confirm seam visuals are clean (no floating triangles, no popping, smooth transitions).
- [ ] **iPhone canvas-memory check (E43, carried forward).** Same drive session as Safari glMs run: call `dumpCanvasMemory()` and compare against agent-docs/findings/canvas-memory.md (−75%/−72.7% reductions locally; verify on target device).
