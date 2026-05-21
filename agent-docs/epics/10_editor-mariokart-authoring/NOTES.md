# Notes — Epic 10: editor-mariokart-authoring

## Why this epic exists

E07 made layered 2.5D possible at the data + runtime level. E08 made the editor pleasant in 2D. E09 made the layer dimension visible. E10 makes layered authoring *trivial* — turning the moves that today require devtools scripts (build a fig-8, place a bridge, lay a row of palms) into one-click or one-drag actions.

## Architectural notes

- The **bridge wizard (10.1)** is the highest-leverage feature in this epic. Reuses 8.3's multi-select to define the bridge stretch and the existing `SeamOverride` mechanism (from E07.6) to mark the seam ends. Side rails are just templated decoration stamps along the chunk's outer polyline offset further out.
- The **sprite palette (10.2)** introduces the first persistent left-side panel. Sprite discovery: scan `src/assets/decor/` at editor mount via webpack's `require.context` (already used elsewhere in the codebase). Drag-and-drop is plain HTML5 drag events.
- The **brush tool (10.3)** reuses the same `TrackDecoration` data model — no schema change. Stamp spacing is computed in world units along the drag polyline. Jitter is per-stamp scale/rotation noise applied at place time (not at render time) so the result is deterministic.
- The **2.5D preview (10.4)** is the only piece that touches rendering math. Use the existing editor canvas; apply a CSS 3D transform on the canvas element or do the projection per-shape in JS (probably the latter — clearer and fits the existing render loop). Z = layer × 40 px in screen-space is a fake projection: lift each layer's strokes/fills by Z, draw shadow at Z=0. No real perspective foreshortening — the depth illusion comes from the lift + shadow, not from frustum projection.

## Strategic note on 10.4

10.4 is the most "wow" story but also the most likely to feel half-done. Two failure modes to watch for:
1. **Looks toy / cartoonish**: a fixed 25° pitch with no shadow softening can look flat. Drop shadows at layer × 8 px alpha-blurred salvage this cheaply.
2. **Drifts from runtime visual**: the runtime renders top-down flat (no pitch). If the preview lies about what driving will look like, it's worse than no preview. Solution: mark the mode "Preview only — runtime is flat" in the hint bar, and keep it strictly opt-in.

If 10.4 starts feeling too risky mid-epic, defer it to a follow-up patch and ship 10.1–10.3 as a complete "authoring tools" epic. That bar (bridges + sprite palette + brush) already addresses 90% of the user's "Mario-Kart parity" ask.

## What stays unchanged

- Runtime — no changes to physics, collision, rendering of the game itself.
- `TrackBundle` schema — only the wizard sets fields that already exist (`layer`, `SeamOverride`, `decorations`).
- The existing `AgentFacade` scripting path stays available; the wizard just makes it unnecessary for common cases.

## Estimation

Minimum-viable for 10.1-10.3 (skip 10.4): ~3-4 hours.
Polish-complete with 10.4: ~6-8 hours.
