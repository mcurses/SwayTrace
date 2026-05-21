# Epic 10: Editor Mario-Kart authoring

Bring the editor up to "I can author a Mario-Kart-style track without scripting" parity. Today, every layered feature (bridges, cliffs, decoration arrays) requires either a devtools script via `AgentFacade` or hand-editing JSON. This epic adds direct-manipulation tools for the four authoring tasks that dominate a Mario-Kart course: bridges, sprite placement, cliff/edge garnish, and a 2.5D preview so the author sees the depth illusion before they drive.

**Findings reference:** "Editor UX gap analysis + redesign proposal" (chat, 2026-05-21). User ask, verbatim: *"i wanna be able to do mariokart-style tracks with it, so multiparallaxlayer object placement like cliffs should be trivial, but that should not just be an object but y'know proper 2.5D so the illusion of 3d never breaks"*.

## Stories at a glance

| # | Story | Visible result | Status |
|---|-------|----------------|--------|
| 10.1 | Bridge wizard | Pick two nodes, choose target layer → bridge stretch + transitions + optional rails ship in one click | Not Started |
| 10.2 | Sprite palette | Drag sprites from a sidebar onto the canvas; rotate / scale / set aboveLayer with handles | Not Started |
| 10.3 | Cliff / brush paint tool | Paint along a path → stamps a sprite at fixed spacing with jitter (grass tufts, palm rows, cliff edges) | Not Started |
| 10.4 | 2.5D preview mode | Tab-toggle that pitches the camera ~25° to render the layer stack at fake Z heights | Not Started |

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
- [ ] Toolbar gets a new "Bridge" tool / hotkey `B`.
- [ ] With ≥ 2 nodes multi-selected (8.3), pressing `B` (or clicking the tool) opens a small dialog: target layer (default = current max+1), kind (`portal` or `ramp`), optional `launchZVelocity`, optional "add side rails" checkbox.
- [ ] On confirm, the wizard: (a) sets every selected node's `layer` to the target, (b) marks the first + last selected nodes as seam nodes with the chosen `kind`/`launchZVelocity` (using the existing `SeamOverride` mechanism), (c) if rails are checked, stamps a row of `cliff_rail` decorations at fixed spacing along the outer edges of the bridge stretch, each with `aboveLayer = target_layer`.
- [ ] The wizard works on disjoint multi-selections (e.g. nodes 11,12,13 AND 3,4,5 on a fig-8 — creates two bridges).
- [ ] Undoable via Cmd+Z (8.6) as a single history entry.
- [ ] Build + typecheck + lint pass, 2+ jest tests covering the relayer + seam-marker generation.

### Out of scope
- Auto-suggesting which nodes should be a bridge.
- Tunnel variant (negative layer) — same wizard could later spawn tunnels by allowing negative target layer.

---

## Story 10.2 — Sprite palette

**As a** track author **I want** a visual sprite palette with drag-to-canvas placement **so that** I can place decorations without editing JSON or knowing sprite paths.

### Acceptance Criteria
- [ ] A scrollable sidebar palette lists every sprite under `src/assets/decor/` as a thumbnail (filename as tooltip). Scanned at editor mount.
- [ ] Drag a thumbnail onto the canvas → places a `TrackDecoration` at the drop position with `aboveLayer = 1` and the sprite's natural scale.
- [ ] After placement, the new decoration is selected. While selected:
  - Drag the decoration body to move.
  - Hold `R` and drag to rotate (cursor → mid-decoration angle defines rotation).
  - Hold `S` and drag to scale uniformly.
  - `[` / `]` decrement / increment `aboveLayer`.
  - Arrow keys nudge by 1 grid unit (shift = 10 units).
- [ ] Decorations now render as the **actual sprite image** in the editor (currently a placeholder green circle at EditorManager.ts:464), with a thin highlight ring when selected.
- [ ] Marquee select (8.3) can select multiple decorations; group ops (move/delete/relayer) work on them.
- [ ] Undoable via Cmd+Z (8.6).
- [ ] Build + typecheck + lint pass, 2+ jest tests for placement + transform handles.

### Out of scope
- Sprite categories / tags.
- Uploading custom sprites (file picker / drag from OS).
- Animated sprite preview.

---

## Story 10.3 — Cliff / brush paint tool

**As a** track author **I want** to paint a series of decorations along a stroke **so that** lining a cliff edge or planting a row of palms isn't dozens of clicks.

### Acceptance Criteria
- [ ] Toolbar gets a "Brush" tool / hotkey `R`.
- [ ] With the brush tool active and a sprite picked from the palette (10.2), click-drag on the canvas → continuously stamps the sprite along the drag path.
- [ ] Brush settings panel (replaces the per-node panel while brush tool is active):
  - Spacing (px between stamps, default = sprite width × 1.0)
  - Scale jitter (± fraction, default 0.0 → 0.2 typical)
  - Rotation jitter (± degrees, default 0 → 15 typical)
  - `aboveLayer` (default 1)
- [ ] Each stamp is a full `TrackDecoration` written to `EditorState.decorations`. All stamps from one drag form ONE undo entry (8.6).
- [ ] Preview: while dragging, ghost-render each prospective stamp at 50% opacity so the author sees the line before committing.
- [ ] Build + typecheck + lint pass, 2+ jest tests for stamp spacing and jitter bounds.

### Out of scope
- Painting along an existing path / centerline (auto-follow). MVP is freehand drag.
- Brush stroke smoothing.
- Eraser brush (delete decorations under cursor) — can land as a follow-up patch.

---

## Story 10.4 — 2.5D preview mode

**As a** track author **I want** a toggleable 2.5D rendering of the editor view **so that** I can see the layer stack as fake-perspective before play-testing.

### Acceptance Criteria
- [ ] `Tab` toggles between flat 2D editing mode and 2.5D preview mode.
- [ ] In 2.5D preview mode: the camera pitches ~25° (configurable), each layer is rendered at a fake Z height (Z = layer × 40 px in screen-space, configurable via a slider in the HUD), decorations cast a simple drop-shadow at Z=0 to anchor them.
- [ ] Editing tools are DISABLED in preview mode (clicks just orbit the camera horizontally instead of editing). `Tab` again returns to flat mode with full editing.
- [ ] A small bottom-bar hint shows the current mode and key to toggle.
- [ ] The Z-mapping is purely visual — no data is modified, no runtime is touched.
- [ ] Build + typecheck + lint pass, 1+ jest test that the projection produces expected screen positions for a known layer + world position.

### Out of scope
- Pitch/yaw camera controls (just a fixed-pitch toggle for MVP).
- Real perspective projection (the fake "lift by Z" with a slight skew is enough to sell the depth illusion).
- Editing in 2.5D mode (the cost/benefit doesn't justify it — flip back to flat to edit).
