# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 52_netcode-hardening — 2026-07-06

## Agent-executable follow-ups

- [x] **Refresh stale docs before E53 epic-start.** Verified done (the self-rate audit itself
  committed the fixes in 350a69a): PROGRESS.md E52 row = 5/5 Complete (2026-07-06), last
  synced 2026-07-06; EPICS.md E52 = ✅ Complete.
- [x] **Consider future type-safety refactor.** Adopted as an E53 working rule (E53 touches
  NetworkController/Game.ts): new code adds no `as any`; assertions adjacent to touched lines
  get cleaned opportunistically. The full sweep stays a backlog candidate, not a story.

## User gameplay verification (not agent-executable)

- [ ] **E51 mountains/props receive shadows (NEW).** Load a track with mountains at different heights (or props/models). In daylight, confirm a taller mountain/bridge casts a visible shadow ONTO a shorter mountain/prop, and a mountain self-shadows up its slope. The A/B probe proves the pixels darken (81-151 lum); your eyes confirm it looks right and the day-cycle motion feels good. Toggle off with `window.__SWAYTRACE_BLOB_SHADOWS__ = false` in DevTools if you want to compare.
- [ ] **E50.3 ramp car shadow.** Drive ramps (esp. tall/steep ones) — confirm the shadow stays attached to the car, no "snap to upper layer". (User already said "good enough"; re-confirm if you hit a track where it detaches and capture which ramp.)
- [ ] **E50 car contact shadow.** Daylight: the car has a visible attached shadow on flat / ramp / bridge that points away from the sun and lengthens toward dusk.
- [ ] **E49 unified-shadow-mask.** Prop on a bridge: under-bridge band has no lighter "negative shadow" cut.
- [ ] **E48 / E47 ramp behaviour, E46 occlusion, E45 model placement** — carried forward.
- [ ] **E44.5 Safari real-device run (CRITICAL for v2 gate)** + **E43 iPhone canvas-memory check** — carried forward; iPhone + `?debug=1`, `dumpCanvasMemory()`, compare glMs vs composite.
