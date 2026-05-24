# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E19: simple-shadows — 2026-05-24

- [ ] If E20 (parallax-bg-editor) ships and adds more per-track overridable settings, consider factoring lightStore pattern into a generic `settingStore` helper (angle, elevation, deepBgConfig, etc. all share the same localStorage + per-track-override + clamp pattern). Currently not urgent since light is the only setting so factored — but watch for duplication if E20 adds more.
- [ ] Monitor shadow performance on tracks with 100+ mountains + 50+ decorations in a single viewport — visible-rect culling should keep it under 2 ms/frame. Profile with chrome devtools if perf issues appear (unlikely given culling, but worth a quick check).
- [ ] Proceed to next epic when ready (gate clear, all stories complete, no blockers).
