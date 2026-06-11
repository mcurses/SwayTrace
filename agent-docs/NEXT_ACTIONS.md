# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E44: webgl-composite — 2026-06-11

- [ ] **User real-device run: Safari glMs measurement (CRITICAL for v2 justification).** Load SwayTrace on iPhone with `?debug=1`. Open Safari DevTools (USB-connected). Load autofig8 (multi-layer), drive for 30 seconds at steady state. Open DevTools console, call `window.__SWAYTRACE_AGENT__.dumpCanvasMemory()` and capture compositeBreakdown object. Compare `glMs` (chain ON, default) vs `composite` field. Repeat with `?glcomposite=0` to isolate the GL chain cost. If glMs is measurably lower than 2D composite on Safari (target: >20% win), v2 (full-GL main canvas) is justified. If negligible/worse, document and defer to canvas-memory + other perf opportunities (bundle size, RampTrailGL, etc.).
- [ ] **Decide v2 scope (full-GL main canvas vs other perf vectors).** Conditional on real-device data: (A) If Safari glMs win > 20%, start E45: full-GL main canvas (cars, particles, backgrounds as GL sprites). (B) If glMs is not a win, pivot to (i) subrect texture uploads (fine-grain on E44), (ii) bundle size (36 MiB → <25 MiB), (iii) gameplay features (leaderboards, achievements, cosmetics), or (iv) editor polish.
- [ ] **Audit glTextureUploads counter for upload churn.** In live-debug, watch compositeBreakdown.glTextureUploads during a night-mode drive. Target: 2–13 uploads/frame (current measured steady-state). If it spikes (>20 uploads/frame), the texture cache eviction or scratch re-paints are excessive. Investigate with texture cache histogram (deferred to v2 diagnostics).

## User follow-ups (not agent-executable)

- [ ] **User real-device Safari run (E44.5 open question, CRITICAL).** See action items above. Drive on target iPhone with ?debug=1 and measure compositeBreakdown.glMs vs ?glcomposite=0. This data gates the v2 full-GL decision.
- [ ] **User gameplay verification.** E44 visual probes are all green, but load the track you use for day-mode racing (wh00p, custom) and confirm the composite visuals are clean: no pop/flicker on layer transitions, no lighting artifacts. The chain is pixel-parity (proven by probe 24), but your eyes validate the feel.
- [ ] **User gameplay verification (E41.6, deferred — carried forward).** Load wh00p. Drive the curved bridge sections near (5430, 2200) centroid and (5847, 3559) BLUE/ramp location. Confirm seam visuals are clean (no floating triangles, no popping, smooth transitions).
- [ ] **iPhone canvas-memory check (E43, carried forward).** Same drive session as the Safari glMs run: call `window.__SWAYTRACE_AGENT__.dumpCanvasMemory()` and compare against agent-docs/findings/canvas-memory.md (fixtures dropped from 635/915 MB to 159/250 MB locally).
