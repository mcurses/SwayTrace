# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E22: trails-on-ramps — 2026-05-25

- [ ] Commit the pending LapCounter.ts hot-path console.log removals (or roll them into a patch row in PATCHES.md).
- [ ] User visual verification: drive up a ramp and confirm tire marks visibly follow the warp tilt (completes story 22.3's deferred AC).
- [ ] Triage the unstaged `agent-docs/visual-probes/ramp-eval/` outputs and `agent-docs/visual-probes/last-run.json`: either commit them or add to .gitignore.
- [ ] If `rampTrailGLMs` ever exceeds 1ms in the live-debug log, switch `RampTrailGL.setSourceFromCanvas` from `texImage2D` to a pre-sized texture + `texSubImage2D`.
- [ ] If multi-ramp tracks ship, replace the first-N cap in `drawRampSurfaces` with a nearest-N sort by player distance.
