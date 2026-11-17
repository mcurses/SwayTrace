# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 61 first-five-minutes — 2026-11-17

- [ ] Type the props of `AppUI` in src/ui/AppUI.tsx so `roomController`, `getRaceView`, `localPlayerId` and `events` are declared fields; remove every `(props as any)` and `props.events as any` there. Done = no `as any` left in AppUI.tsx, typecheck clean.
- [ ] Give `LapGoal` (src/ui/components/LapGoal.tsx) a plain `events: { on(type: 'lap:finished', ...) }` prop matching the real event bus type, dropping the union and the inner cast.
- [ ] Replace `(t: any)` at src/ui/TrackManagerOverlay.tsx:194 with the track type, and `game as any` in src/runtime/__tests__/drivingFeel.golden.test.ts:111,169 with a typed test stub.
- [ ] Add a GameLoopDriver test that a finished lap emits `lap:finished` with the previous best while `net.connected` is false.
- [ ] Commit probe screenshots only when the probe's result changed, or keep them out of per-story commits.
