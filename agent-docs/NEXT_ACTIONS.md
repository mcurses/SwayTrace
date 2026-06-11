# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E43: canvas-memory-at-map-scale — 2026-06-11

- [x] **Audit remaining map-sized allocations.** Done 2026-06-11: `RampTrailGL` is constructed at VIEWPORT size (`RampRenderer.ts:56/68` — `canvasW/canvasH` from the main canvas), not mapSize — the E43 NOTES concern was unfounded. `dumpCanvasMemory` confirms glPass ≈ 11 MB total. No map-sized canvas allocations remain except content-AABB layer surfaces (documented in findings/canvas-memory.md).
- [x] **Decide next epic scope.** Decided by user 2026-06-11: E44 webgl-composite (queued via /queue-epics 43-44).

## User follow-ups (not agent-executable)

- [ ] **User drive-test with memory audit enabled (E43).** Launch with `?debug=1` on the iPhone, load a track, run `window.__SWAYTRACE_AGENT__.dumpCanvasMemory()` in the USB-attached Web Inspector console (or pull the `canvasMemory` live-debug event). Compare against agent-docs/findings/canvas-memory.md.
- [ ] **Measure frame feel on iPhone post-E43.** Drive a multi-layer track (wh00p, night). Expect fewer irregular spikes from canvas backing-store eviction now that fixtures sit at ~150–250 MB instead of 635–915 MB.

- [ ] **User gameplay verification (E41.6, deferred).** Load wh00p. Drive the curved bridge sections near (5430, 2200) centroid and (5847, 3559) BLUE/ramp location. Confirm seam visuals are clean (no floating triangles, no popping, smooth transitions). Probe validates geometry; your drive validates UX feel. (Kept out of the actionable list per E41 rules — user-deferred ACs don't block.)
