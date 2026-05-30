# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E24: street-lamps — 2026-05-30

- [ ] User visual verification (E24.4): drive a track with bridge at night, confirm lamps on bridge cast warm light on underpass with bridge shadow correctly cut out (not just a halo). Confirm Rebake button works and bake time updates.
- [ ] If bake time exceeds 200ms on any test track, measure lamps + occluders and consider resolution reduction or streaming bake.
- [ ] Monitor lamp render cost (perf frame composite). If per-layer screen-blend drawImage shows up in profiles, consider batching or atlas.
- [ ] Proceed to next epic when ready (gate clear, all stories complete, user visual confirmation complete).
