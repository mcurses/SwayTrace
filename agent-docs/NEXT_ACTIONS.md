# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 45_model-slicer-import — 2026-06-12

- [ ] **Collect real-device data on Safari glMs (E44 gate, still pending).** E45 completed successfully; E44's critical blocker (Safari real-device run with `?debug=1` on autofig8, compare glMs chain-on vs ?glcomposite=0) remains user-executable. E45 landing creates space for user drive-test.
- [ ] **Validate gameplay with sliced features.** Probe 25 is green (import + place + pixel-match), but gameplay verification is user-deferred: load wh00p or a custom track with placed sliced features and confirm visuals are clean (no layer-transition pops, no lighting artifacts, proper ramp-shadow behavior). User eyes validate what pixels alone cannot.
- [ ] **Decide scope of next epic.** Options:
  - (A) **E46: finish E34/35/36/37 refactoring** (track/worldrenderer/game/editormanager split, deferred since 2026-06-02).
  - (B) **E46: full-GL main canvas** (if Safari glMs data shows >20% win; otherwise defer to E47+).
  - (C) **E46: gameplay features** (leaderboards, achievements, cosmetics, track stats, practice mode).
  - (D) **E46: editor polish** (undo/redo improvements, better copy/paste, lighting preview).
  - Current recommendation: prioritize user glMs data collection; decision gates on that result.

## User follow-ups (not agent-executable)

- [ ] **User real-device Safari run (E44.5 open question, CRITICAL for v2 gate).** Drive on target iPhone with `?debug=1`. Load autofig8 (multi-layer), drive for 30s at steady state. Open Safari DevTools (USB-connected), call `window.__SWAYTRACE_AGENT__.dumpCanvasMemory()` in console. Capture compositeBreakdown object. Compare `glMs` (chain ON, default) vs `composite` field. Repeat with `?glcomposite=0` to isolate GL chain cost. If glMs win > 20% on Safari, v2 (full-GL main canvas) is justified.
- [ ] **User gameplay verification (E45, model-slicer placement).** Load wh00p or a custom track. Place a sliced model feature via the import dialog. Drive near the feature. Confirm: no pop/flicker on layer transitions, proper shadow behavior with ramps, natural blending with mountains. E45 visual probes are green, but your gameplay eyes validate the feel.
- [ ] **User gameplay verification (E41.6, deferred — carried forward).** Load wh00p. Drive curved bridge sections near (5430, 2200) and (5847, 3559). Confirm seam visuals are clean (no floating triangles, no popping, smooth transitions).
- [ ] **iPhone canvas-memory check (E43, carried forward).** Same drive session as Safari glMs run: call `dumpCanvasMemory()` and compare against agent-docs/findings/canvas-memory.md (−75%/−72.7% reductions locally; verify on target device).
