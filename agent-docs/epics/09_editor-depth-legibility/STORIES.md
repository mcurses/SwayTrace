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
- [x] A new panel docks to the top-right of the editor. Lists every layer in use on the current centerline (always includes L0), ascending.
- [x] Each row: layer number, palette swatch, visibility (eye), lock (padlock), opacity slider, solo button.
- [x] Hidden layers suppressed in chunked ribbon, segmented centerline, and node-dot passes.
- [x] Locked layers: clicks on their nodes fall through to marquee selection.
- [x] Opacity multiplies the chunked ribbon fill alpha (strokes always rendered).
- [x] Solo button isolates the layer (others hidden) via pure `effectiveLayerState` semantics.
- [x] Panel state persists in localStorage keyed by bundle id.
- [x] Build + typecheck + lint pass, 5 jest tests cover solo / raw / DEFAULT / lock-opacity-preservation.

### Outcome (2026-05-22)

Shipped. `effectiveLayerState` lives outside the panel class so other
consumers (HUD 9.3, diagram 9.4) can read panel state without DOM
coupling. Solo isolates without losing layer-specific lock/opacity.

---

## Story 9.2 — Layer-tinted strokes

**As a** track author **I want** the ribbon strokes and centerline to be coloured by layer **so that** I can see layer membership across the whole track without selecting individual nodes.

### Acceptance Criteria
- [x] Centerline preview drawn segment-by-segment, tinted with the source node's layer colour (`drawSegmentedCenterline`).
- [x] Chunked ribbon preview already strokes outer + inner per layer (E08.5); palette extraction makes the colour consistent with the rest of the depth UI.
- [x] `layerPalette.ts` (`layerHue`/`layerStroke`/`layerFill`/`layerSwatch`) is the single source of truth — node tint + chunked preview both consume it. Panel swatch (9.1), HUD (9.3), diagram (9.4) will import from here.
- [ ] When the layer panel (9.1) is present and a layer is hidden, its strokes don't render — **deferred to 9.1 (panel introduction)**.
- [x] Build + typecheck + lint pass, 3 jest tests cover palette stability + distinct hues + css shape.

### Outcome (2026-05-22)

Shipped palette + per-segment centerline tint. The visibility/lock
interaction with the layer panel is a 9.1 concern (no panel exists yet
to be hidden); will be wired up in 9.1's AC list directly.

---

## Story 9.3 — Cursor depth HUD

**As a** track author **I want** a readout of the layer beneath my cursor **so that** I can confirm a decoration's `aboveLayer` or a bridge's `layer` without guessing.

### Acceptance Criteria
- [x] HUD shows current layer(s) beneath the cursor via chunked-region membership: "off-track", "L0", "L1 ↑ over L0" when stacked.
- [x] When the cursor is on no track region: "off-track".
- [x] When a decoration footprint overlaps: append "· decor L{aboveLayer}".
- [x] HUD updates inside the render loop (one frame = one read).
- [x] Toggleable with `H`; state persists in localStorage.
- [x] Build + typecheck + lint pass, 8 jest tests for `readDepthAt` + `formatDepthReadout`.

### Outcome (2026-05-22)

Shipped. EditorManager caches `lastChunkedRegions` per frame so the
HUD + the upcoming 9.4 diagram share one chunker call.

---

## Story 9.4 — Cross-section diagram

**As a** track author **I want** a small live cross-section diagram **so that** I can see the layer stack at any cursor position as a vertical slice.

### Acceptance Criteria
- [x] A 200×130 px panel in the bottom-left (toggleable with `X`, hidden by default). Renders the layer stack at the cursor's world X.
- [x] Each used layer gets a horizontal band, stacked low→high (L0 at bottom). Bands fill with the palette colour when a chunk overlaps the cursor X; greyed out otherwise.
- [x] "▶" marker on the band matching the cursor's current top-of-stack layer (re-uses `readDepthAt` from 9.3).
- [x] Decorations within ±10 world units of cursor X show as green ticks on their `aboveLayer` band.
- [x] Render guarded by `if (this.showCrossSection)` — zero work when off.
- [x] Build + typecheck + lint pass, 2 jest tests for `layersPresentAtX` (single + stacked).

### Outcome (2026-05-22)

Shipped. Diagram is intentionally simple — fixed band heights, no
scaling — but conveys "you're standing on layer N with layer M
overhead at this X" at a glance. The bounding-box overlap heuristic
is conservative (slightly over-reports presence) but cheap; precise
per-Y polygon-X tests can land later if false positives become
visible in practice.
