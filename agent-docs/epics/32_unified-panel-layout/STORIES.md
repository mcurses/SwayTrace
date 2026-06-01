# E32 — Unified Panel Layout

Status: 🔵 In Progress (2026-06-01)

## Why

Panels in both play mode and editor mode were built independently — each
one hard-codes `position: fixed` and a corner offset, with no shared
layout authority. Collisions today:

- Play mode top-right: `HighscorePanel` and `LeaderboardPanel` both sit
  at `top: 16px; right: 16px` and visibly overlap.
- Editor top-right: React `Inspector` and legacy pure-DOM `LayerPanel`
  both claim the right edge near the top.
- Editor bottom-right: `SpritePalette` + debug `DayCycleHUD` share the
  same corner whenever debug overlays are on.
- Five panels (`LayerPanel`, `SpritePalette`, editor `toast`,
  `DayCycleHUD`, bridge wizard) bypass React entirely and inject
  `document.body` children — invisible to any future layout system.

The fix is structural: introduce a slot primitive that owns the eight
edge/corner anchors, migrate every panel into one of those slots, and
delete the per-panel `position: fixed` strings. Adding a future panel
becomes "pick a slot," not "play whack-a-mole with corner offsets."

## Locked design choices

- **Eight slots.** `TL TC TR ML MR BL BC BR` — corners + edge midpoints.
  No `CENTER` slot; modals stay full-screen overlays.
- **`PanelSlot` owns positioning + stacking.** Each slot is a single
  `position: fixed` element; children stack with flex (column for left
  / center / right anchors, row for top/bottom edges where that reads
  better — start with column everywhere, revisit per-slot if a row
  layout obviously fits).
- **`pointer-events: none` on the slot, `auto` per child.** The corner
  area is a layout container, not an input target; only the visible
  panel sub-trees catch events. This preserves the canvas's input
  pickup outside panels.
- **One slot host per mount root.** Play mode has its own slot host
  inside the existing `#ui-root` React tree; editor mode has its own
  inside `#editor-chrome-root`. Debug overlays go into the play-mode
  host. Toast stacks render into a per-mode host too so they don't
  paint over the canvas's input layer.
- **Pure-DOM legacy panels port to React.** `LayerPanel` and
  `SpritePalette` become real React components. Editor `toast`,
  `DayCycleHUD`, and the bridge wizard either port or mount into a
  slot-managed host `<div>`. No more `document.body.appendChild`.
- **No drag/resize/persistence in v1.** Slots are fixed in position;
  users don't reorder them. If we want movable panels later it's a
  separate epic.

## Out of scope

- Drag-to-reorder, panel collapse-to-icon, saved-layout persistence.
- A theme/skin overhaul; we keep the existing Mantine look.
- The track-manager / hotkey-help / bridge-wizard MODAL panels — those
  are full-screen overlays, not slotted panels. They stay as Mantine
  Modals.
- Tab/dock systems (no panel grouping beyond what already exists).

---

## S32.1 — `PanelSlot` primitive + tests

New file `src/ui/PanelSlot.tsx` exports:

```tsx
type Anchor = 'TL' | 'TC' | 'TR' | 'ML' | 'MR' | 'BL' | 'BC' | 'BR';
interface PanelSlotProps { anchor: Anchor; gap?: number; children?: React.ReactNode; }
function PanelSlot(props: PanelSlotProps): JSX.Element;
```

Internally:
- Maps each anchor to `{ position: 'fixed', top/bottom/left/right }`
  offsets (16px from screen edge).
- For centered anchors (`TC` / `BC` / `ML` / `MR`) computes the
  `transform: translate(...)` to center on the relevant axis.
- Renders an outer `div` with `pointerEvents: 'none'` + flex column
  with the gap (default 8).
- Wraps each direct child in a `<div style={{ pointerEvents: 'auto' }}>`
  so children opt back into events without each one re-stating it.

### ACs
- [x] `src/ui/PanelSlot.tsx` exists with the API above.
- [x] Unit tests cover all 8 anchors → asserts the computed `style`
      object has the right `top`/`bottom`/`left`/`right` keys.
- [x] Test asserts outer wrapper has `pointer-events: none` and the
      per-child wrapper has `pointer-events: auto`.
- [x] Test asserts children stack vertically with the supplied gap.
- [x] `npm run typecheck` + `npm run build` clean.

---

## S32.2 — Play-mode top-right + bottom-center collision fix

The visible collision the user reported. Migrate the play-mode panels
that share a region into slots:

- `HighscorePanel` → slot `TR`
- `LeaderboardPanel` → slot `TR` (stacks below HighscorePanel)
- `BestLapDisplay` → slot `BC`
- `MultiplayerToasts` → slot `TC`

Each panel's `position: fixed; top/bottom/left/right` strings are
deleted; the slot owns positioning.

### ACs
- [x] AppUI renders four `<PanelSlot>` instances (TR, BC, TC, BL/TL
      as appropriate) hosting the migrated children.
- [x] HighscorePanel + LeaderboardPanel no longer overlap; the
      Leaderboard sits visibly below the Highscore section in the same
      slot.
- [x] Existing visual ordering (BestLap at bottom, MP toasts at top,
      Highscore/Leaderboard top-right) preserved.
- [x] No new TypeScript errors, no regression in jest baseline.
- [x] Manual: open browser, drive, host a room, race a lap — confirm
      panels stack without overlap.

---

## S32.3 — Remaining play-mode panels into slots

- `SessionPanel` → slot `TL` (already top-left, just remove the
  inline `position: absolute; top: 16px; left: 16px`).
- The bottom-right control row (player inputs + editor button rendered
  inline inside `AppUI.tsx:59-145`) → slot `BR`.

### ACs
- [x] `AppUI.tsx` no longer contains a `position: 'absolute'` style
      string anywhere — all positioning is via `<PanelSlot>`.
- [x] Bottom-right control row visible and clickable.
- [x] Top-left SessionPanel popover still opens correctly.

---

## S32.4 — Editor React panels into slots

Editor-mode panels still in React go into slots inside
`#editor-chrome-root`:

- `ToolPalette` → slot `ML`
- `ActionBar` → slot `TC`
- `Inspector` → slot `TR`

The editor's React mount (`EditorChromeAdapter` /
`src/editor/react/EditorChrome.tsx`) gains its own `<PanelSlot>`s
parallel to play mode's. The `position: fixed` strings inside each
panel come out.

### ACs
- [x] `EditorChrome.tsx` and `Inspector.tsx` contain no `position:
      'fixed'` inline styles.
- [x] All three editor panels render in their corners and stack with
      a defined gap (no shared-corner overlap).
- [x] Inspector's `maxHeight: calc(100vh - 90px); overflowY: auto`
      survives the migration (it's a long scrollable panel).

---

## S32.5 — Pure-DOM editor panels → React + slots

`src/editor/LayerPanel.ts` and `src/editor/SpritePalette.ts` are
currently bare-`document.createElement` modules. Port both to React
components (`src/editor/react/LayerPanelReact.tsx`,
`src/editor/react/SpritePaletteReact.tsx`), wire them into the editor
chrome's slot host, and delete the legacy `*.ts` injection paths.

Layout assignments:
- `LayerPanelReact` → slot `TR` (stacks below Inspector — was the
  collision)
- `SpritePaletteReact` → slot `BR`

Existing unit tests `src/editor/__tests__/LayerPanel.test.ts` and
`src/editor/__tests__/SpritePalette.test.ts` get updated to render
the React component instead.

### ACs
- [x] `src/editor/LayerPanel.ts` deleted; replaced by React
      component mounted via `EditorChrome`.
- [x] `src/editor/SpritePalette.ts` deleted; replaced by React
      component mounted via `EditorChrome`.
- [x] All callers (`EditorManager`, `EditorUI` etc.) updated to use
      the React-mounted versions; no `document.body.appendChild` for
      these panels.
- [x] Existing test files updated to render the React components and
      still pass.
- [x] Inspector and LayerPanel stack visibly without overlap.

---

## S32.6 — Pure-DOM transient overlays → slot-managed mounts

Three remaining `document.body` injections:
- `src/editor/toast.ts` — toast stack
- `src/runtime/ui/DayCycleHUD.ts` — debug HUD
- Bridge wizard modal in `src/mode/EditorManager.ts:797-836`

Strategy per panel:
- Toasts: port to a `<EditorToasts>` React component mounted into slot
  `BC` of the editor chrome (mirroring play-mode toasts).
- DayCycleHUD: keep as pure-DOM today but mount into a slot-managed
  host `<div>` inside slot `BR` of the play-mode chrome. The internals
  stay as `document.createElement`, only the parent host changes.
- Bridge wizard: stays as full-screen overlay (it's modal by intent),
  but rebased to mount under the React tree so it picks up Mantine
  theming. Lower priority — if it's invasive, defer to a follow-up
  patch and document in NOTES.md.

### ACs
- [x] Editor toasts no longer call `document.body.appendChild`.
- [x] DayCycleHUD no longer calls `document.body.appendChild` — it
      mounts into a slot host div.
- [x] Bridge wizard either: (a) ported to React Modal, or (b) marked
      deferred with rationale in NOTES.md.

---

## S32.7 — Cross-mode verification + lint sweep

- Grep `src/` for `position: 'fixed'` and `position:fixed` — only
  `PanelSlot.tsx` should appear.
- Grep `src/` for `document.body.appendChild` — only test fixtures
  and the unmigrated bridge wizard (if S32.6 deferred it) should
  appear.
- Manual smoke: drive a lap in play mode while hosting a room (HUDs
  stack cleanly), open the editor and pick each tool / open the
  inspector / add a layer / pick a sprite (panels stack cleanly).
- Update `agent-docs/EPICS.md` and `agent-docs/PROGRESS.md`.

### ACs
- [x] Two greps return only the expected residual files.
- [x] Both manual smokes pass.
- [x] `npm run typecheck` + `npm run build` + `npm test` (no new
      regressions vs `agent-docs/findings/test-baseline.md`).
