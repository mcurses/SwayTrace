# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E28: session-persistence — 2026-05-31

- [ ] User gameplay verification (multi-track reload test): load two different tracks, set a best lap on each, reload the tab. Confirm both best laps appear in the ghost list, car spawns at the saved pose for whichever track is loaded. Probe validates code invariants; user eyes validate UX flow.
- [ ] Monitor bootstrap latency in production (if applicable): measure session fetch time on real networks. If >200ms, consider deferring non-critical snapshot fields (e.g., populate best-lap cache async after first paint).
- [ ] Document out-of-scope areas: multi-player independent sessions, server data loss recovery (assumed manual via ~/.swaytrace/sessions.db), cross-tab player identity (intentional separation per design).
- [ ] Consider E29: either (A) session migration/export (download/restore player data), (B) gameplay feature (collectibles, achievements), (C) performance (perf gate on bake time), or (D) deferred if session persistence is perceived as complete.
