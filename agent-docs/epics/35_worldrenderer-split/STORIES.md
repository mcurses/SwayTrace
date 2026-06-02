# E35 — WorldRenderer.ts split

Status: ⏸ Queued (start after E34)

## Why

`src/render/WorldRenderer.ts` is 2983 LOC and conflates 10+ rendering
subsystems. Plan-agent identified 6 cohesive splits.

## Stories

## S35.1 — JitterDiagnostics (easiest, no deps)

Extract jitter ring buffer + hotkey + streaming → `src/render/diagnostics/JitterDiagnostics.ts`.

- [x] WorldRenderer no longer owns jitter state.
- [x] Existing jitter-mark probe still works.

## S35.2 — PopupRenderer

Extract `updatePopups`, `drawPopups`, `easeOutQuad`, popups state, `addTimeDeltaPopup` → `src/render/PopupRenderer.ts`.

- [x] Lap-time popups still appear / fade as before.

## S35.3 — PerfProfiler

Extract `flushPerfSummary`, `perfFrames`, `perfLastFlushMs` → `src/render/diagnostics/PerfProfiler.ts`.

- [x] Live-debug perf rollup unchanged.

## S35.4 — StreetLampRenderer

Extract lamp + lamp-shadow rendering → `src/render/StreetLampRenderer.ts`.

- [x] Lamps render at the right places.
- [x] Sun shadows of lamp posts still cast.

## S35.5 — ShadowRenderer

Extract `drawShadowsForReceiver`, `applyCarShadowToLitCanvas`, P098 proportional alpha — all into `src/render/ShadowRenderer.ts`.

- [x] Shadows render unchanged (P098 alpha still applied).
- [x] WorldRenderer keeps just the trigger call.

## S35.6 — RampRenderer

Extract `drawRampSurfaces` + RampTrailGL/RampLightGL ownership → `src/render/RampRenderer.ts`.

- [x] Ramps render unchanged.

## S35.7 — Verify

- [x] WorldRenderer under 1000 LOC.
- [x] Build + typecheck + tests clean.
- [x] Live drive: shadows + lamps + ramps + popups all work.
