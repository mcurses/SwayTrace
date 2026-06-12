# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E44: webgl-composite — 2026-06-11

- [x] **Decide v2 scope (full-GL main canvas vs other perf vectors).** Resolved 2026-06-12: user directed the next epic to editor feature work (E45 model-slicer-import, branch B-iv "editor polish/features"). The full-GL-main-canvas decision stays parked until the Safari glMs data lands (user follow-up below); the epic number E45 is now taken by model-slicer-import — a future full-GL epic gets its own number.
- [x] ~~Agent-side Safari glMs measurement + glTextureUploads audit~~ — not agent-executable (requires USB-attached iPhone). Moved to "User follow-ups" below (they were already mirrored there); kept verbatim so nothing is lost. (2026-06-12)

## User follow-ups (not agent-executable)

- [ ] **User real-device Safari run (E44.5 open question, CRITICAL).** Drive on target iPhone with ?debug=1, load autofig8 (multi-layer), 30s steady state, then in USB-connected Safari DevTools call `window.__SWAYTRACE_AGENT__.dumpCanvasMemory()` and capture compositeBreakdown. Compare `glMs` (chain ON, default) vs the `composite` field; repeat with `?glcomposite=0` to isolate GL chain cost. >20% win justifies a full-GL-main-canvas epic; negligible/worse → document and stay on the current path.
- [ ] **User real-device: audit compositeBreakdown.glTextureUploads churn.** Same session: watch glTextureUploads during a night-mode drive. Steady-state target 2–13 uploads/frame; >20/frame means texture-cache eviction or scratch re-paints are excessive → file a diagnostics story.
- [ ] **User gameplay verification.** E44 visual probes are all green, but load the track you use for day-mode racing (wh00p, custom) and confirm the composite visuals are clean: no pop/flicker on layer transitions, no lighting artifacts. The chain is pixel-parity (proven by probe 24), but your eyes validate the feel.
- [ ] **User gameplay verification (E41.6, deferred — carried forward).** Load wh00p. Drive the curved bridge sections near (5430, 2200) centroid and (5847, 3559) BLUE/ramp location. Confirm seam visuals are clean (no floating triangles, no popping, smooth transitions).
- [ ] **iPhone canvas-memory check (E43, carried forward).** Same drive session as the Safari glMs run: call `window.__SWAYTRACE_AGENT__.dumpCanvasMemory()` and compare against agent-docs/findings/canvas-memory.md (fixtures dropped from 635/915 MB to 159/250 MB locally).
