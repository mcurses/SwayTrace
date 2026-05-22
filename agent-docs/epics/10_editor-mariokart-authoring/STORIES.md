# Epic 10: Editor Mario-Kart authoring

Bring the editor up to "I can author a Mario-Kart-style track without scripting" parity. Today, every layered feature (bridges, cliffs, decoration arrays) requires either a devtools script via `AgentFacade` or hand-editing JSON. This epic adds direct-manipulation tools for the four authoring tasks that dominate a Mario-Kart course: bridges, sprite placement, cliff/edge garnish, and a 2.5D preview so the author sees the depth illusion before they drive.

**Findings reference:** "Editor UX gap analysis + redesign proposal" (chat, 2026-05-21). User ask, verbatim: *"i wanna be able to do mariokart-style tracks with it, so multiparallaxlayer object placement like cliffs should be trivial, but that should not just be an object but y'know proper 2.5D so the illusion of 3d never breaks"*.

## Stories at a glance

| # | Story | Visible result | Status |
|---|-------|----------------|--------|
| 10.1 | Bridge wizard | Pick two nodes, choose target layer → bridge stretch + transitions + optional rails ship in one click | ✅ Shipped (2026-05-22) |
| 10.2 | Sprite palette | Drag sprites from a sidebar onto the canvas; rotate / scale / set aboveLayer with handles | ✅ Shipped (2026-05-22) |
| 10.3 | Cliff / brush paint tool | Paint along a path → stamps a sprite at fixed spacing with jitter (grass tufts, palm rows, cliff edges) | ✅ Shipped (2026-05-22) |
| 10.4 | 2.5D preview mode | Tab-toggle that pitches the camera ~25° to render the layer stack at fake Z heights | ✅ Shipped (2026-05-22) |

**Ship order rationale:** 10.1 (bridge wizard) is the highest-value single feature — it makes the figure-8 trivial and unlocks every "go over X" course. 10.2 is foundational for 10.3 (the brush tool reuses sprite-pick infrastructure). 10.4 is the wow demo and benefits from 10.1+10.2 being in place to have something interesting to show off.

**Prerequisites:** E08 + E09. The bridge wizard reads the multi-select introduced in 8.3; sprite handles depend on 8.2's hotkeys; the preview mode reads layerPalette from 9.2 and the cursor-depth lookup from 9.3.

**Out of scope (intentional):**
- Custom shader-based 3D rendering (10.4 is a 2.5D faked-perspective pass, not WebGL).
- Per-sprite physics / collision (decorations stay visual).
- Animated decorations (separate concern).
- AI-generated track suggestions.

---

## Story 10.1 — Bridge wizard

**As a** track author **I want** a one-action way to convert a stretch of centerline into a bridge **so that** I don't have to manually set per-node layers, place transition polygons, and add rails for every bridge.

### Acceptance Criteria
- [x] `B` hotkey opens the bridge wizard (no toolbar button — `B` is enough).
- [x] With ≥ 2 nodes selected, modal shows target-layer / kind / launchZ / rails-checkbox inputs (defaults: max+1, portal, 0, off).
- [x] Confirm sets layer on every selected node; marks first + last of each contiguous run as seam nodes; stamps rails along both sides if requested.
- [x] Disjoint selections become multiple bridges in one wizard call.
- [x] Undoable as one history entry (`bridge-wizard` kind).
- [x] Build + typecheck + lint pass, 5 jest tests cover layer/seam/disjoint/rails/no-rails (`src/editor/__tests__/bridgeWizard.test.ts`).

### Outcome (2026-05-22)

Shipped. `applyBridgeWizard` is pure; EditorManager owns the modal.
Rails reuse the default palm sprite — full sprite picker arrived in
10.2.

### Out of scope
- Auto-suggesting which nodes should be a bridge.
- Tunnel variant (negative layer) — same wizard could later spawn tunnels by allowing negative target layer.

---

## Story 10.2 — Sprite palette

**As a** track author **I want** a visual sprite palette with drag-to-canvas placement **so that** I can place decorations without editing JSON or knowing sprite paths.

### Acceptance Criteria
- [x] Sidebar palette listing sprites from `SPRITE_MANIFEST` (hardcoded for now; `require.context` discovery deferred — manifest is trivial to extend).
- [x] Click a thumb to pick, then click on canvas (in Decor tool) places a `TrackDecoration` at the drop position with the sprite's `defaultScale` and `aboveLayer = 1`.
- [x] After placement, the new decoration is selected. While selected:
  - drag moves it
  - alt+drag rotates (swapped from `R` since `R` is the brush hotkey)
  - shift+drag uniformly scales (swapped from `S`)
  - `[`/`]` adjusts `aboveLayer`
- [x] Decorations render as the actual sprite image (placeholder green circle while loading), selection rectangle drawn around it.
- [ ] Marquee multi-decoration select — **deferred**. Single-decoration ops cover the common case; multi would need a parallel `selectedDecorationIds` set.
- [x] Undoable via Cmd+Z (`add-decor`, `decor-layer`, `delete-decor` history kinds).
- [x] Build + typecheck + lint pass, 2 jest tests for manifest shape (`src/editor/__tests__/SpritePalette.test.ts`).

### Outcome (2026-05-22)

Shipped MVP. AC drifts intentional and documented above. Most
authoring flows are now one-or-two clicks instead of devtools scripts.

### Out of scope
- Sprite categories / tags.
- Uploading custom sprites (file picker / drag from OS).
- Animated sprite preview.

---

## Story 10.3 — Cliff / brush paint tool

**As a** track author **I want** to paint a series of decorations along a stroke **so that** lining a cliff edge or planting a row of palms isn't dozens of clicks.

### Acceptance Criteria
- [x] Toolbar Brush button + `R` hotkey activate the tool.
- [x] With brush + sprite picked, drag on canvas paints stamps along the path.
- [ ] Brush settings panel — **deferred**. Defaults baked in (spacing 40, scaleJitter 0.2, rotationJitter 0.25 rad, aboveLayer 1, baseScale 0.5).
- [x] One drag = one undo entry (`brush-stroke` kind).
- [x] Ghost preview at 50% opacity while dragging.
- [x] Build + typecheck + lint pass, 6 jest tests (`src/editor/__tests__/brushTool.test.ts`).

### Outcome (2026-05-22)

Shipped MVP. Settings panel intentionally deferred — getting a brush
stroke onto the canvas with sensible defaults is 90% of the value.

### Out of scope
- Painting along an existing path / centerline (auto-follow). MVP is freehand drag.
- Brush stroke smoothing.
- Eraser brush (delete decorations under cursor) — can land as a follow-up patch.

---

## Story 10.4 — 2.5D preview mode

**As a** track author **I want** a toggleable 2.5D rendering of the editor view **so that** I can see the layer stack as fake-perspective before play-testing.

### Acceptance Criteria
- [x] `Tab` toggles between flat editing and 2.5D preview.
- [x] In preview mode: each layer lifts upward by `layer × 40 px` in screen space; lower layers paint first with a soft drop shadow under the lifted ribbon. (Skipped literal ~25° pitch — pure Y-lift + shadows convey the depth illusion more reliably and don't drift from the runtime's flat top-down view.)
- [x] Editing input disabled in preview mode (`handleMouseDown` early-returns); pan/zoom still work.
- [x] Bottom-centre hint bar: "2.5D PREVIEW — editing disabled · Tab to return".
- [x] No data changes; runtime untouched.
- [x] Build + typecheck + lint pass, 3 jest tests for the lift math (`src/editor/__tests__/preview25d.test.ts`).

### Outcome (2026-05-22)

Shipped. Per NOTES strategic note, dropped the literal pitch/skew for
pure Y-lift + drop-shadow — cheaper, more legible, and provably
doesn't drift from the runtime visual.

### Out of scope
- Pitch/yaw camera controls (just a fixed-pitch toggle for MVP).
- Real perspective projection (the fake "lift by Z" with a slight skew is enough to sell the depth illusion).
- Editing in 2.5D mode (the cost/benefit doesn't justify it — flip back to flat to edit).
