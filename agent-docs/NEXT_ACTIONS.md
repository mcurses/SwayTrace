# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 52_netcode-hardening — 2026-07-06

## Agent-executable follow-ups

- [ ] **Refresh stale docs before E53 epic-start:**
  - Update PROGRESS.md: change E52 row from "0/5 In Progress (2026-07-04)" to "5/5 Complete (2026-07-06)". Change last-synced date to 2026-07-06.
  - Update EPICS.md: change E52 status from "Not Started" to "✅ Complete (2026-07-06)".
  - (This NEXT_ACTIONS.md itself is already updated.)
- [ ] **Consider future type-safety refactor.** High `: any` count (98) + `as` assertion count (521) are pre-existing and not regressions, but fragile. If next epic touches ServerMessageTranslator, NetworkController, or Game.ts, audit the `as` assertions and replace `as any` with proper union narrowing. Medium-term investment; not blocking gate.

## User gameplay verification (not agent-executable)

- [ ] **E51 mountains/props receive shadows (NEW).** Load a track with mountains at different heights (or props/models). In daylight, confirm a taller mountain/bridge casts a visible shadow ONTO a shorter mountain/prop, and a mountain self-shadows up its slope. The A/B probe proves the pixels darken (81-151 lum); your eyes confirm it looks right and the day-cycle motion feels good. Toggle off with `window.__SWAYTRACE_BLOB_SHADOWS__ = false` in DevTools if you want to compare.
- [ ] **E50.3 ramp car shadow.** Drive ramps (esp. tall/steep ones) — confirm the shadow stays attached to the car, no "snap to upper layer". (User already said "good enough"; re-confirm if you hit a track where it detaches and capture which ramp.)
- [ ] **E50 car contact shadow.** Daylight: the car has a visible attached shadow on flat / ramp / bridge that points away from the sun and lengthens toward dusk.
- [ ] **E49 unified-shadow-mask.** Prop on a bridge: under-bridge band has no lighter "negative shadow" cut.
- [ ] **E48 / E47 ramp behaviour, E46 occlusion, E45 model placement** — carried forward.
- [ ] **E44.5 Safari real-device run (CRITICAL for v2 gate)** + **E43 iPhone canvas-memory check** — carried forward; iPhone + `?debug=1`, `dumpCanvasMemory()`, compare glMs vs composite.
