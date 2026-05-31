# Lighting verification harness — concept

**Date:** 2026-05-31
**Author:** Claude (for sub-agent gegencheck before promotion to epic)

## Problem

The street-lamp lighting system (E24 + E25) has been shipping with
visual ACs deferred to "user drive-test". Every iteration has produced
broken visuals (light on void, wrong lamp positions, dozens of shadows
at one spot, etc.). User has run out of patience for the
"screenshot → describe-the-bug → I-guess-fix → screenshot" loop.

The fix is to make the verification autonomous: build a test that
constructs a known scene, renders one frame, and asserts measurable
conditions on sampled pixels. Iterate the lighting code until every
assertion passes — without user intervention beyond the initial
"go".

## Goal

A new probe `scripts/probes/11-lighting-eval.mjs` that:

1. **Builds a canonical test track** via the existing AgentFacade
   (used by other probes already) — two perpendicular straight
   roads on layer 0 and layer 1, with lamps placed automatically by
   the existing centerline placer. No need for the editor.
2. **Sets night** (`agent.setTimeOfDay(0)`).
3. **Positions camera** at each interesting world point.
4. **Renders one frame** (`agent.renderOnce()`).
5. **Samples pixels** at known world coordinates via
   `agent.samplePixelComposite(wx, wy)` and saves a screenshot.
6. **Asserts a checklist** of must-pass conditions on the sampled
   pixel brightnesses. Exit code 0 = green; 1 = failure list per
   assertion.

## Checklist (the must-pass conditions)

For the canonical test scene:

| # | Assertion | How to measure |
|---|-----------|----------------|
| C1 | Time-invariance at noon: sampling N road pixels at `t=0.5` (noon) gives the same value as the same coords at `t=0.499` (a non-event time delta). The lit canvas contributes **zero** to the composite when nightStrength is ~0. | Same coords, two near-noon times of day. Per-pixel delta must be ≤ ±2 RGB. |
| C2 | At midnight (`t=0`), a pixel directly under a lamp is significantly brighter (>+30 sum-of-RGB) than the same pixel 400 units away (outside lit cone). | Two samples, compare. |
| C3 | At midnight, a pixel on the OFF-ROAD void (e.g. world (3000, 3000), well outside any road polygon) is the same RGB at noon and midnight. The road-mask must zero out off-road pixels. | Same coord, two times of day. |
| C4 | Lamps land on the kerb: for a tested lamp, the pixel AT lamp.xy is OFF-road (alpha=0 in the per-layer surface) or at the very edge; the pixel 30 units further toward centerline is ON-road. | Two samples on the per-layer surface canvas. |
| C5 | Bridge z-order: place player on layer 1 (top of bridge), focus camera on the intersection at (0,0). At midnight, sampling the screen center shows layer-1-lamp light. Now place player on layer 0 (underpass), same camera target, same sample — the layer-1 lamp should NO LONGER affect the underpass pixel, but the layer-0 lamp SHOULD. | Two `setLocalCarPose` configs + `samplePixelScreen` at canvas centre. |
| C6 | Car shadow exists — park the car between a lamp and a known road point. The pixel BETWEEN car and lamp is bright; the pixel on the SHADOW SIDE of the car (away from lamp) is significantly darker (>+20 sum-of-RGB drop). | Place car, two samples. |
| C7 | Car shadow rotates with car — rotate car 90°; the bright/dark pixel pair from C6 swaps roles. | Set angle, repeat. |
| C8 | No catastrophic overlap — at midnight, no sampled road pixel exceeds RGB 250 in all channels (would indicate dozens of lamps stacking into pure white). | Sample 20 points on road. |
| C9 | Distance falloff curve: from the lamp position, sample at 0, 100, 200, 400 units along a radial. Brightness must monotonically decrease (no step function, no plateau). Fail if any sample is BRIGHTER than the one closer to the lamp. | 4 samples on a radial. |

Threshold values are placeholders; the JSON output records both the
measured value and the threshold for every assertion so the first
run self-calibrates.

## Tech stack — no new dependencies needed

Everything required already exists:

- `scripts/visual-probe.mjs` — Playwright runner, spins up dev + game
  server, launches headless Chromium, loads fixture tracks, drives
  probes (see header docs).
- `AgentFacade` (`window.__SWAYTRACE_AGENT__`) — programmatic control
  including `addNode`, `setNodeLayer`, `saveAndPlay`, `setTimeOfDay`,
  `setLocalCarPose`, `setCameraTarget`, `renderOnce`,
  `samplePixelComposite`, `samplePixelCompositeForLayer`. The methods
  needed for this probe are all already there.
- `agent-docs/visual-probes/` — output folder for screenshots + JSON
  per probe run.

No new browser-automation framework, no headless-gl, no Jest+jsdom
hacks needed. Just one new probe file + maybe one or two thin
AgentFacade additions if a sample I need isn't already there.

## Test-track construction

In the probe (runs inside the headless browser context):

```js
const agent = window.__SWAYTRACE_AGENT__;
agent.enterBuildMode();
agent.clearCenterline();
// Layer-0 horizontal road (y ≈ 0):
const a = agent.addNode({ x: -500, y: 0, layer: 0 });
const b = agent.addNode({ x:  500, y: 0, layer: 0 });
// Layer-1 vertical road (x ≈ 0):
const c = agent.addNode({ x: 0, y: -500, layer: 1 });
const d = agent.addNode({ x: 0, y:  500, layer: 1 });
agent.setDefaultWidth(60);
agent.setTrackName('lighting-eval');
agent.setFinishLine({ x: -400, y: 0 }, { x: -400, y: 60 });
const id = agent.saveAndPlay();
```

(Exact API mirrors what the existing probes do — see
`scripts/probes/09-mountain-brush.mjs` for shape.)

This produces a deterministic two-road scene: layer 0 horizontal,
layer 1 vertical, crossing at (0, 0). Lamps placed by the existing
centerline placer on each road's kerb. The intersection is a
natural bridge case.

**Bridge-case sanity (subagent flag)**: after saveAndPlay, the
probe asserts the lamp set actually contains lamps on BOTH layer 0
AND layer 1 (via a new `agent.getStreetLamps()` accessor if needed
— trivial to add). If the placer fails to put a lamp on layer 1,
C5 would always fail for the wrong reason; better to surface that
as its own assertion (C0: "fixture produced lamps on every road
layer") before running C1–C9.

## Probe flow

```
1. Build fixture track (above).
2. Set timeOfDay = 0 (midnight). Call renderOnce().
3. Capture: full screenshot + samples list.
4. For each criterion C1..C8, record measured value + pass/fail.
5. Output:
   - agent-docs/visual-probes/lighting-eval/00-midnight.png
   - agent-docs/visual-probes/lighting-eval/01-noon.png
   - agent-docs/visual-probes/lighting-eval/00-checklist.json
6. Set process.exit code based on pass/fail.
```

## Workflow integration

- Run via `node scripts/visual-probe.mjs lighting-eval`.
- After each lighting-code change, re-run the probe. Green = ship.
- Per the user's directive, iterate on lighting until every
  assertion passes — autonomous loop, no per-screenshot questions.

## Promotion to epic

If a gegencheck-subagent confirms the approach is sound (or suggests
minor tweaks), this concept becomes **E26: lighting verification
harness + iteration loop**:

- 26.1: New probe `11-lighting-eval.mjs` with C1–C8 assertions
- 26.2: Iterate on Track lighting bake + WorldRenderer composite
  until every assertion passes; commit per-iteration with the probe
  JSON as evidence

26.2 is open-ended; the loop terminates when probe exit code = 0.

## Open questions for the gegencheck

1. **Is this the simplest viable approach?** Or is there a lighter
   path (e.g. unit tests on the pure math without rendering)?
2. **Do C1–C8 fully describe "real lighting"?** Missing assertions
   the user implied but didn't enumerate?
3. **Is the test track shape (two perpendicular roads) sufficient?**
   Or do I need a more elaborate fixture (an actual bridge with
   real ramps, mountains as occluders, etc.)?
4. **Threshold calibration approach** — start with placeholder
   thresholds and let the first run print actual deltas, then
   commit calibrated values. Reasonable, or use a different
   strategy (e.g. golden screenshots + pixel-diff tolerance)?

If the gegencheck flags any of these, I update the concept, then
promote to epic, then implement.
