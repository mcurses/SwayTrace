# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E27: lamp-feel — 2026-05-31

- [ ] User visual confirmation (gameplay drive-test): drive a multi-layer track at night with lamps, verify pools are tight and focused, shadows attach cleanly to car body, lamp sprites are clearly recognizable as streetlights. Probe validates code invariants; user eyes validate UX feel.
- [ ] If user reports multi-player shadow issues (overlap, clutter), add probe scenario with two cars and measure shadow overlap area / visibility.
- [ ] If user feedback suggests radius is still wrong (too wide, too narrow, or layer-dependent), adjust DEFAULT_RADIUS_FACTOR and MIN_RADIUS, re-run probe to confirm C11 still holds.
- [ ] Consider E28: either (A) true crossing fixture for C5 bridge z-order (requires curved-track author + ramp bridge in same fixture), (B) a different feature (perf, gameplay, editor), or (C) deferred if lighting is perceived as complete by user feedback.
