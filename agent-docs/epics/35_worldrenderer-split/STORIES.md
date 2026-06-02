# E35 — WorldRenderer.ts split

Status: 🟡 Partial (2026-06-02) — 3 of 6 modules shipped (diagnostic wins: JitterDiagnostics, PopupRenderer, PerfProfiler). StreetLamp / Shadow / Ramp renderers deferred — they're more coupled to compositeTrack's per-layer closures and need their own focused pass.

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

## S35.4 — StreetLampRenderer (deferred)

Extract lamp + lamp-shadow rendering → `src/render/StreetLampRenderer.ts`.

- [ ] Deferred — drawStreetLampsAtLayer / drawStreetLampShadowsAtLayer
      are called inline from compositeTrack with closures over light /
      nightStrength / streetLamps. Needs its own focused commit.

## S35.5 — ShadowRenderer (deferred)

Extract `drawShadowsForReceiver`, `applyCarShadowToLitCanvas`, P098 proportional alpha → `src/render/ShadowRenderer.ts`.

- [ ] Deferred — the per-frame shadow stats coordination + the
      factorForLayer closure are entangled with compositeTrack.
      Biggest single LOC win but also the riskiest.

## S35.6 — RampRenderer (deferred)

Extract `drawRampSurfaces` + RampTrailGL / RampLightGL ownership → `src/render/RampRenderer.ts`.

- [ ] Deferred — WebGL context lifecycle + canvas-size handling are
      tangled with WorldRenderer's resize signal. Lowest priority
      since ramp code is rarely touched.

## S35.7 — Verify

- [ ] WorldRenderer under 1000 LOC. (Partial — 2983 → 2785, ~7% shed.
      Diagnostics out; the big render modules deferred.)
- [x] Build + typecheck clean.
- [x] No regressions (tests stable at 368/371).
