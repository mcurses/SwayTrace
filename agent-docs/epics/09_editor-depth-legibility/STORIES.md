# Epic 09: Editor depth legibility

Make the layer dimension first-class in the editor's UI. Today the data model carries `node.layer`, `LayerTransition`, `TrackDecoration.aboveLayer`, `deepBackground` — but the only on-screen signal is a hue shift on the node dot. Authors can't tell at a glance which stretch passes over which, whether a decoration occludes a bridge or vice versa, or what layer their cursor is over.

**Findings reference:** "Editor UX gap analysis + redesign proposal" (chat, 2026-05-21). User ask, verbatim: "as a user i want to be able to keep track of the depth of any point at any time without rocket science".

## Stories at a glance

| # | Story | Visible result | Status |
|---|-------|----------------|--------|
| 9.1 | Layer panel | A Photoshop-style panel listing each layer with vis / lock / opacity controls | Not Started |
| 9.2 | Layer-tinted strokes | Outer + inner ribbon strokes and centerline tinted by layer (not just node dots) | Not Started |
| 9.3 | Cursor depth HUD | Bottom-right HUD reads e.g. "L1 ↑ over L0" based on cursor world position | Not Started |
| 9.4 | Cross-section diagram | Small corner panel showing a vertical stack of layers at the cursor's X | Not Started |

**Ship order rationale:** 9.2 first (one-line render change, immediately makes the whole canvas more legible). 9.1 next (gives the author a control surface for the visibility/lock state the other stories will respect). 9.3 builds on 9.1's per-layer state. 9.4 is the most novel UI and the most optional.

**Prerequisite:** E08 (depends on tooltip patterns and Cmd+Z infrastructure from 8.2 / 8.6, and on 8.5's `chunkByLayer` integration to know which layer each pixel belongs to).

**Out of scope:** anything that creates new layer transitions (E10), sprite picker (E10), bridge wizard (E10), runtime changes.

---

## Story 9.1 — Layer panel

**As a** track author **I want** a per-layer control panel **so that** I can hide/show, lock, and dim individual layers while I work on a specific one.

### Acceptance Criteria
- [ ] A new panel docks to the right side of the editor canvas. Lists every layer in use on the current centerline (derived from `bundle.centerPath[].layer`), ascending.
- [ ] Each row: layer number, colour swatch (matches the centerline tint from 9.2), visibility toggle (eye icon), lock toggle (padlock icon), opacity slider (0–100%).
- [ ] Hidden layers are not drawn in the editor canvas (preview suppressed). Locked layers don't accept mouse interaction — clicks pass through to lower layers.
- [ ] Opacity multiplies the ribbon fill alpha for that layer only (strokes always rendered).
- [ ] "Solo" button per row (S icon) — clicks isolate that layer (hides every other layer). Click again to restore.
- [ ] Panel state (vis/lock/opacity/solo) persists in localStorage keyed by `bundle.id`.
- [ ] Build + typecheck + lint pass, 2+ jest tests for visibility/lock state transitions.

### Out of scope
- Renaming layers (they're integers in the data model; renaming is purely cosmetic and can wait).
- Re-ordering layers.

---

## Story 9.2 — Layer-tinted strokes

**As a** track author **I want** the ribbon strokes and centerline to be coloured by layer **so that** I can see layer membership across the whole track without selecting individual nodes.

### Acceptance Criteria
- [ ] The editor's centerline preview is drawn segment-by-segment, each segment tinted with the source node's layer colour (using the same hue map as the existing node tint at EditorManager.ts:607).
- [ ] The bounds preview (when 8.5 lands, the chunked ribbon preview) strokes each chunk's outer + inner polylines in that chunk's layer colour at 60% opacity, with the layer colour at 100% near the seam transitions to make handovers visible.
- [ ] A single `getLayerColour(layer: number)` helper lives in a new `src/editor/layerPalette.ts` and is the single source of truth — node tint, panel swatch (9.1), HUD (9.3), and diagram (9.4) all import from it.
- [ ] When the layer panel (9.1) is present and a layer is hidden, its strokes don't render.
- [ ] Build + typecheck + lint pass, 1+ jest test that the palette helper returns distinct colours for layers 0–5.

### Out of scope
- Customisable palette.
- Surface-type tint (recorded `surface: 'asphalt' | 'grass' | 'sand'` field — separate concern).

---

## Story 9.3 — Cursor depth HUD

**As a** track author **I want** a readout of the layer beneath my cursor **so that** I can confirm a decoration's `aboveLayer` or a bridge's `layer` without guessing.

### Acceptance Criteria
- [ ] Bottom-right HUD shows, on every mouse-move, the layer(s) beneath the cursor based on `chunkByLayer`'s region membership. Format: primary layer + any layers stacked above (e.g. "L0 (under L1 bridge)" or "L1 ↑ over L0").
- [ ] When the cursor is on no track region: "off-track".
- [ ] When the cursor is over a decoration: append "+ decor L{aboveLayer}".
- [ ] HUD updates at most once per animation frame.
- [ ] Toggleable via the same `?` shortcut as the 8.4 reference car (`?` shows all visual aids; another shortcut, e.g. `H`, toggles just this HUD).
- [ ] Build + typecheck + lint pass, 1+ jest test for the layer-membership lookup.

### Out of scope
- Showing decoration ids / metadata (separate inspector concern).

---

## Story 9.4 — Cross-section diagram

**As a** track author **I want** a small live cross-section diagram **so that** I can see the layer stack at any cursor position as a vertical slice.

### Acceptance Criteria
- [ ] A 200×120 px diagram in a corner panel (toggleable, hidden by default; `X` shortcut to show). Renders a vertical slice at the cursor's X (or a configurable axis).
- [ ] The slice shows each layer present at that X as a horizontal band, stacked low→high, coloured with the layerPalette (9.2). Bands at non-track X positions are empty.
- [ ] A small "you are here" marker on the band matching the cursor's current layer (derived as in 9.3).
- [ ] Decorations whose footprint intersects the slice appear as ticks at their `aboveLayer` band.
- [ ] When the panel is hidden, no CPU is spent computing the slice.
- [ ] Build + typecheck + lint pass, 1+ jest test that a known fig-8 produces the expected band stack at the crossing X.

### Out of scope
- Real Z heights (this is logical-layer stacking, not metric).
- Editing layers via the diagram (drag-to-relayer is a separate feature).
