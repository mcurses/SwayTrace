# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E26: lighting-verification — 2026-05-31

- [ ] Commit the probe output JSON (checklist.json) and screenshots (00-midnight.png, 01-noon.png) if not already in git. These are evidence of assertion passage and belong in version control.
- [ ] User visual confirmation (gameplay drive-test): drive a multi-layer track at night with bridges, verify lamps glow naturally, shadows under bridges are dark, car shadow appears when under a lamp. E26 probe validates the code invariants; user eyes validate UX feel.
- [ ] If user reports any visual discrepancies (lamp color, shadow intensity, occluder leaks), the probe can be extended with new assertions or C0–C9 tolerances can be relaxed based on user feedback.
- [ ] Consider E27 as either (A) deferred multi-player car shadows, (B) extended lighting probes (perf + multi-layer bridges), or (C) a different feature entirely. No blocking issues for next epic.
