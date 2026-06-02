# E36 Notes

Source: plan-agent for Game.ts. Depends on E34 + E35 (Track + WorldRenderer interfaces stable).

## Risk
- Circular dep: TrackLoader holds refs to Track + PlayerManager + trackCtx; inject in constructor only.
- Spawn timing: `pendingSpawn` set by loadTrack, read by simStep — expose via getter/clear.
- HotkeyManager needs modeCoordinator + ghostController which are created later; either setter-injection or defer setup() call.
- DayCycleManager `tick(stepMs)` must respect `timeOfDayOverride` (pin pauses the advance).
